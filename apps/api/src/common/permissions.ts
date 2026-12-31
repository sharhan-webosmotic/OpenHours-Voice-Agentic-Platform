import {
  ADMIN_ACTIONS,
  ADMIN_AREA_KEYS,
  allowsAdmin,
  isUserRole,
  permissionScope,
  type Action,
  type AdminGrants,
  type AdminNeed,
  type Resource,
  type Role,
  type Scope,
} from '@clinicai/shared';
import { ForbiddenError, UnauthorizedError } from './errors.js';
import { getContext } from './request-context.js';

/**
 * Permission enforcement, for the SERVICE layer.
 *
 * Hiding a control in the UI is never the control (root CLAUDE.md rule 3), and a check
 * in a controller is too late to protect anything a service does on another path.
 *
 * The role comes from the request context, which is populated only from a verified
 * token, so nothing a client sends can influence the decision.
 */

export type Principal = {
  readonly userId: string;
  readonly role: Role;
  readonly organisationId: string | undefined;
  /** An INTERNAL_ADMIN's sections (D-050). Without them that role may do nothing. */
  readonly adminGrants?: AdminGrants | undefined;
};

export const currentPrincipal = (): Principal => {
  const context = getContext();

  if (context?.userId === undefined || context.role === undefined) {
    throw new UnauthorizedError('no authenticated principal', 'Authentication is required.');
  }

  /**
   * Checked, not cast. The context holds `role` as a string because it comes from a token
   * claim, and an `as Role` here asserted something nothing had verified. The verifier
   * already refuses an unrecognised claim, so reaching this is a bug rather than an
   * attack, and it fails closed as a 401 instead of a TypeError deeper in the matrix.
   *
   * `isUserRole`, so this is also the second refusal of a `VOICE_AGENT` session: the
   * verifier is the first. A principal built from a request context is by definition a
   * person's session, and the voice agent's principal is built from its secret instead.
   */
  if (!isUserRole(context.role)) {
    throw new UnauthorizedError(
      `unrecognised role on principal: ${context.role}`,
      'Authentication is required.',
    );
  }

  return {
    userId: context.userId,
    role: context.role,
    organisationId: context.organisationId,
    adminGrants: context.adminGrants,
  };
};

/**
 * Whether this principal holds one action in one section of the admin console.
 *
 * True for every role but INTERNAL_ADMIN, whose access is decided per person (D-050). The matrix
 * speaks for the others, so this is never asked instead of `requirePermission`, only as well.
 */
export const holdsSection = (principal: Principal, need: AdminNeed): boolean => {
  if (principal.role !== 'INTERNAL_ADMIN') {
    return true;
  }
  const area = ADMIN_AREA_KEYS.find((key) => need.startsWith(`${key}:`));
  const action = ADMIN_ACTIONS.find((name) => need.endsWith(`:${name}`));

  return (
    area !== undefined &&
    action !== undefined &&
    allowsAdmin(principal.role, principal.adminGrants ?? {}, area, action)
  );
};

/** For a change that needs more than the action its `requirePermission` named. */
export const requireSection = (principal: Principal, need: AdminNeed): void => {
  if (!holdsSection(principal, need)) {
    throw new ForbiddenError(
      `this internal admin has not been given ${need}`,
      'You do not have permission to do that. A super admin can change what you may do.',
    );
  }
};

/**
 * Asserts the permission and RETURNS ITS SCOPE.
 *
 * Returning the scope is the point: a caller that ignores it and treats the call as a
 * boolean gate would give a doctor every patient in the clinic rather than their own.
 * The scope has to be applied to the query, and handing it back makes forgetting
 * visible at the call site.
 *
 * `need` IS THE SECTION AN INTERNAL ADMIN MUST HAVE BEEN GIVEN (D-050), and a check that names
 * none refuses that role. So a service that is new, or that forgot, is closed to internal admins
 * rather than open to all of them. Every other role is decided by the matrix alone.
 */
export const requirePermission = (
  resource: Resource,
  action: Action,
  principal: Principal = currentPrincipal(),
  need?: AdminNeed,
): Scope => {
  const scope = permissionScope(principal.role, resource, action);

  if (scope === false) {
    // Not NotFound: the resource is not tenant-addressed here, so there is nothing to
    // conceal by pretending it is absent. Cross-tenant ids are the case that returns
    // NotFound, and that is handled by the tenant client.
    throw new ForbiddenError(
      `${principal.role} may not ${action} ${resource}`,
      'You do not have permission to do that.',
    );
  }

  if (principal.role === 'INTERNAL_ADMIN') {
    if (need === undefined) {
      throw new ForbiddenError(
        `no admin section covers ${action} ${resource}`,
        'You do not have permission to do that.',
      );
    }
    requireSection(principal, need);
  }

  return scope;
};

/**
 * A doctor id that matches no row, for an account whose scope is `own` and which has no
 * doctor behind it.
 *
 * Such an account must see NOTHING, never the clinic: dropping the filter would turn the
 * narrowest scope in the matrix into the widest. So a filter is still applied, with an id
 * nothing can hold.
 *
 * THE NIL UUID, AND ONE COPY OF IT. Four services used to carry their own sentinel, and two
 * of them were words (`'no-doctor-profile'`, `'no-such-doctor'`) that PostgreSQL refuses as
 * input to a uuid column, so the fail-closed path was a 500 rather than an empty list. Every
 * id here is a v7 uuid generated by the application, so the nil uuid matches no row.
 */
export const MATCHES_NO_DOCTOR = '00000000-0000-0000-0000-000000000000';

/** Patient-identifying fields, nulled for a platform role with no support session. */
export const MASKED_PATIENT_FIELDS = [
  'fullName',
  'phone',
  'contactPhone',
  'dateOfBirth',
  'sex',
  'email',
  'notes',
  'transcript',
  // Where the patient lives, and what they were asked when booking (2026-12-10).
  'area',
  'city',
  'otherReports',
  'bloodReport',
  'angiography',
  // A minor's guardian, and whether the patient is one (2026-12-15).
  'minor',
  'minorStated',
  'guardianName',
  'guardianRelationship',
  'guardianConsentRecordedBy',
] as const;

export type MaskablePatient = Record<string, unknown>;

/**
 * Nulls patient-identifying fields.
 *
 * Applied when the scope is `masked` and no support session is active. The row is still
 * returned, because a platform admin legitimately needs to see that an appointment
 * exists in order to diagnose a booking problem; what they do not need is who it is for.
 */
export const maskPatientFields = <T extends MaskablePatient>(row: T): T => {
  const masked: MaskablePatient = { ...row };
  for (const field of MASKED_PATIENT_FIELDS) {
    if (field in masked) {
      masked[field] = null;
    }
  }
  return masked as T;
};

/**
 * Resolves what a `masked` scope means for this request.
 *
 * A support session unmasks ONE organisation, never all of them, so the organisation
 * being read has to be passed in.
 */
export const shouldMask = (scope: Scope, hasActiveSupportSession: boolean): boolean =>
  scope === 'masked' && !hasActiveSupportSession;

/**
 * The extra `where` a scope implies, as a filter the repository merges in.
 *
 * `own` and `assigned` are not advisory: without these clauses a doctor would read the
 * whole clinic. Returning a filter rather than a boolean keeps the obligation in the
 * type.
 */
export type ScopeFilter =
  | { readonly kind: 'none' }
  | { readonly kind: 'own-doctor'; readonly doctorUserId: string }
  | { readonly kind: 'assigned-user'; readonly userId: string }
  | { readonly kind: 'denied-without-opt-in' };

export const scopeFilter = (scope: Scope, principal: Principal): ScopeFilter => {
  switch (scope) {
    case 'own':
      return { kind: 'own-doctor', doctorUserId: principal.userId };
    case 'assigned':
      return { kind: 'assigned-user', userId: principal.userId };
    case 'clinic_opt_in':
      // The caller must check the clinic setting; until then this is a denial, so
      // forgetting the check fails closed.
      return { kind: 'denied-without-opt-in' };
    default:
      return { kind: 'none' };
  }
};

/**
 * The organisation for the current request, FROM THE VERIFIED TOKEN ONLY.
 *
 * Never from a body, a query or a header (root CLAUDE.md rule 2). It lives beside
 * `currentPrincipal` rather than in each module's routes because every tenant-scoped route
 * needs it to name the organisation on a create, and three copies of the same two-line
 * read is three places for one of them to start trusting a parameter.
 *
 * `requireOrganisation` has already refused a principal without one, so the throw is for
 * the compiler and for the case where a middleware chain is reordered.
 */
export const currentOrganisationId = (): string => {
  const context = getContext();

  if (context?.organisationId === undefined) {
    throw new UnauthorizedError('no organisation on the principal', 'Authentication is required.');
  }

  return context.organisationId;
};
