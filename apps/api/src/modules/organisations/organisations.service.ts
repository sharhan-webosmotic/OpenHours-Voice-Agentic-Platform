import {
  WEEKDAYS,
  clinicReadiness,
  voiceAgentStatus,
  type AdminNeed,
  type AgentProfileInput,
  type BookingPolicyInput,
  type ClinicFaqsInput,
  type ClinicHoursInput,
  type ClinicReadiness,
  type CreateOrganisationInput,
  type DoctorInput,
  type OrganisationStatus,
  type SarvamMappingInput,
  type ServiceInput,
  type TelephonyInput,
  type UpdateClinicProfileInput,
  type UpdateDoctorInput,
  type UpdateOrganisationInput,
  type VoiceAgentStatus,
  type Weekday,
} from '@clinicai/shared';
import { ConflictError, NotFoundError, ValidationError } from '../../common/errors.js';
import { uuidV7 } from '../../common/uuid.js';
import { generateOpaqueToken, hashToken } from '../../common/tokens.js';
import {
  holdsSection,
  requirePermission,
  requireSection,
  type Principal,
} from '../../common/permissions.js';
import { lockDoctorTimeline } from '../../db/advisory-lock.js';
import { withClinicScope, withPrincipalScope } from '../../db/principal-scope.js';
import type { TenantDb } from '../../db/tenant-client.js';
import { logger } from '../../common/logger.js';
import { record } from '../audit/audit.service.js';
import { DEFAULT_PROMPT_VERSION, findPromptVersion } from '../../voice/prompts/registry.js';
import { renderClinicPrompt } from '../../voice/prompts/render.js';
import * as repository from './organisations.repository.js';

/**
 * Clinic configuration: the business rules, the permission checks, the transactions and the
 * audit trail.
 *
 * ─── WHICH MATRIX CELL GOVERNS WHICH SECTION ────────────────────────────────────
 *
 * Four cells, not one, because the sections are genuinely different kinds of thing:
 *
 *   organisations           clinic creation and platform edits to name, timezone and status
 *   clinic_settings         profile (including name), hours, booking policy, agent behaviour, FAQs, consent
 *   doctors_services_hours  services and doctors
 *   phone_voice_mapping     the Sarvam mapping
 *
 * EVERY CHECK ALSO NAMES A SECTION, `hours:update` for one, which an INTERNAL_ADMIN must have
 * been given by a super admin (D-050). The matrix is the most that role can ever reach, and the
 * sections are what one person was given of it. Nobody else is asked for a section.
 *
 * ─── HOW TENANCY IS ENFORCED, ONCE, FOR EVERY ENTRY POINT ───────────────────────
 *
 * Every function below resolves the organisation FIRST, through `reachableOrganisation`,
 * and a clinic role asking about another clinic gets a 404 there (root CLAUDE.md rule 7).
 * That is not only the rule: it is also what makes every subsequent query safe, because by
 * then the organisation id either belongs to the caller or the caller is a platform role.
 * Without it, passing a foreign id down to a section update would raise
 * `CrossTenantWriteError` from the client extension, which is a 500 and a disclosure.
 *
 * ─── AUDIT ──────────────────────────────────────────────────────────────────────
 *
 * Every write records one row, inside the same transaction, naming the section and the
 * FIELD NAMES that changed, never their values. None of this is patient data, but it is a
 * clinic's operating configuration and its provider mapping, and rule 5 covers sensitive
 * writes. The Sarvam secret's audit row records that a secret was issued and never what it
 * was.
 */

/** Hard maximum page size (apps/api/CLAUDE.md). */
export const MAX_PAGE_SIZE = 100;

export type ClinicDetail = repository.ClinicConfiguration & {
  readonly readiness: ClinicReadiness;
  readonly voiceAgent: VoiceAgentStatus;
  /** The AI hours that forward calls to the agent; the dashboard decides Live or Offline. */
  readonly aiHours: readonly repository.AnsweringAiHours[];
};

/** The one place the agent's state is worked out; every screen reads the result. */
const agentStatusOf = (setup: repository.ClinicSetup): VoiceAgentStatus => {
  const mapping = setup.sarvamMapping;

  return voiceAgentStatus(
    mapping === null
      ? null
      : {
          active: mapping.agentActive,
          sarvamAppId: mapping.sarvamAppId,
          sarvamDeploymentId: mapping.sarvamDeploymentId,
          agentPhone: mapping.agentPhone,
          toolSecretSet: mapping.toolSecretSet,
          webhookSecretSet: mapping.webhookSecretSet,
        },
  );
};

/**
 * Loads an organisation the principal may reach, or throws NotFound.
 *
 * The 404 covers three different situations on purpose: the id does not exist, the id
 * belongs to another clinic, or the id is not a clinic this platform role can see. A caller
 * cannot tell them apart, which is the point.
 */
const reachableOrganisation = async (
  db: TenantDb,
  organisationId: string,
): Promise<repository.OrganisationRow> => {
  const organisation = await repository.findOrganisationById(db, organisationId);

  if (organisation === null) {
    throw new NotFoundError(
      `organisation ${organisationId} is not reachable by this principal`,
      'That clinic was not found.',
    );
  }

  return organisation;
};

/** A clinic name is unique platform-wide, case-insensitively (prisma/sql 003). */
const duplicateClinicName = (target: string): ConflictError =>
  new ConflictError(
    `organisation name violated a unique constraint: ${target}`,
    'A clinic with that name already exists. Search for it in the clinic list, or choose a different name.',
  );

const duplicateServiceName = (): ConflictError =>
  new ConflictError(
    'service name already exists in this organisation',
    'A service with that name already exists at this clinic.',
  );

/**
 * Which uniqueness a service write broke: its name, or the one live service per visit rule
 * (client requirements, 2026-12-10). The rule is guarded by a partial index written in SQL,
 * so its violation is recognised by the index name in the target.
 */
const serviceConflict = (target: string): ConflictError =>
  target.includes('visit_rule')
    ? new ConflictError(
        'another active service already has this visit rule',
        'Another active service already has this visit rule. Change or deactivate that one first.',
      )
    : duplicateServiceName();

/**
 * The agent number and the clinic's own line must be two different numbers.
 *
 * Patients dial the agent number to reach the AI receptionist, and the clinic line is the
 * number the agent gives a caller who needs a person. One number cannot be both, and storing it
 * as both used to re-label the existing row, which silently deleted whichever number was saved
 * first.
 */
const sameNumberForAgentAndClinic = (): ConflictError =>
  new ConflictError(
    'agent number equals the clinic line',
    "The agent number and the clinic's own phone number must be different. Patients dial the agent number to reach the AI receptionist, and the clinic number is the one the agent gives callers who need a person.",
  );

export const readinessFor = (configuration: repository.ClinicSetup): ClinicReadiness =>
  clinicReadiness({
    name: configuration.organisation.name,
    timezone: configuration.organisation.timezone,
    clinicPhone: configuration.clinicPhone,
    addressLine1: configuration.profile?.addressLine1 ?? null,
    city: configuration.profile?.city ?? null,
    hoursCollected: configuration.organisation.openingHoursCollectedAt !== null,
    openWeekdays: [...new Set(configuration.hours.map((row) => row.weekday))],
    activeServiceCount: configuration.services.filter((service) => service.active).length,
    activeDoctorCount: configuration.doctors.filter((doctor) => doctor.active).length,
    slotGranularityMinutes: configuration.bookingPolicy?.slotGranularityMinutes ?? null,
    maximumAdvanceDays: configuration.bookingPolicy?.maximumAdvanceDays ?? null,
    greeting: configuration.agentProfile?.greeting ?? null,
    languageCount: configuration.agentProfile?.languages.length ?? 0,
    fullyBookedResponse: configuration.agentProfile?.fullyBookedResponse ?? null,
    escalationRules: configuration.agentProfile?.escalationRules ?? null,
    recordingConsentMode: configuration.telephony?.recordingConsentMode ?? null,
    consentConfirmed:
      configuration.telephony?.consentConfirmedAt !== null &&
      configuration.telephony?.consentConfirmedAt !== undefined,
    sarvamAppId: configuration.sarvamMapping?.sarvamAppId ?? null,
    sarvamDeploymentId: configuration.sarvamMapping?.sarvamDeploymentId ?? null,
    agentPhone: configuration.sarvamMapping?.agentPhone ?? null,
    toolSecretSet: configuration.sarvamMapping?.toolSecretSet ?? false,
    promptVersion: configuration.sarvamMapping?.promptVersion ?? null,
  });

export type OrganisationListItem = {
  readonly organisation: repository.OrganisationRow;
  readonly clinicPhone: string | null;
  readonly readiness: ClinicReadiness;
  readonly voiceAgent: VoiceAgentStatus;
};

export type OrganisationPage = {
  readonly items: readonly OrganisationListItem[];
  readonly nextCursor: string | null;
};

export const listOrganisations = async (
  principal: Principal,
  filters: {
    readonly search?: string;
    readonly status?: OrganisationStatus;
    readonly cursor?: string;
    readonly limit?: number;
  },
): Promise<OrganisationPage> => {
  requirePermission('organisations', 'read', principal, 'clinics:read');

  const limit = Math.min(filters.limit ?? 25, MAX_PAGE_SIZE);

  return withPrincipalScope(principal, 'organisations.list', async (db) => {
    // One extra row tells us whether another page exists without a second count query.
    const rows = await repository.listOrganisations(db, {
      ...(filters.search === undefined ? {} : { search: filters.search }),
      ...(filters.status === undefined ? {} : { status: filters.status }),
      ...(filters.cursor === undefined ? {} : { cursor: filters.cursor }),
      take: limit + 1,
    });

    const items = rows.slice(0, limit).map(({ organisation, clinicPhone, setup }) => ({
      organisation,
      clinicPhone,
      readiness: readinessFor(setup),
      voiceAgent: agentStatusOf(setup),
    }));

    return {
      items,
      nextCursor: rows.length > limit ? (items.at(-1)?.organisation.id ?? null) : null,
    };
  });
};

/**
 * The clinic without the sections an internal admin was not given (D-050).
 *
 * LEFT OUT HERE AND NOT ONLY ON SCREEN, because hiding a section in the console is never the
 * control. What stays is the clinic's own row, the go-live checklist and the agent's state: they
 * say that something is missing, and never what is recorded.
 *
 * DOCTORS AND SERVICES GO TOGETHER. Each form offers the other's list and saves the choice, so a
 * person who edits one with the other left out would save an empty choice over the real one.
 */
const onlySectionsHeld = (principal: Principal, clinic: ClinicDetail): ClinicDetail => {
  const sees = (need: AdminNeed): boolean => holdsSection(principal, need);
  const seesBookable = sees('doctors:read') || sees('services:read');

  return {
    ...clinic,
    organisation: sees('hours:read')
      ? clinic.organisation
      : { ...clinic.organisation, openingHoursCollectedAt: null },
    profile: sees('profile:read') ? clinic.profile : null,
    hours: sees('hours:read') ? clinic.hours : [],
    bookingPolicy: sees('booking:read') ? clinic.bookingPolicy : null,
    agentProfile: sees('greeting:read') ? clinic.agentProfile : null,
    telephony: sees('recording:read') ? clinic.telephony : null,
    faqs: sees('answers:read') ? clinic.faqs : [],
    services: seesBookable ? clinic.services : [],
    doctors: seesBookable ? clinic.doctors : [],
    sarvamMapping: sees('agent:read') ? clinic.sarvamMapping : null,
    aiHours: sees('ai_hours:read') ? clinic.aiHours : [],
  };
};

export const getClinic = async (
  principal: Principal,
  organisationId: string,
): Promise<ClinicDetail> => {
  requirePermission('organisations', 'read', principal, 'clinics:read');

  return withClinicScope(principal, organisationId, 'organisations.read', async (db) => {
    const configuration = await repository.findClinicConfiguration(db, organisationId);

    if (configuration === null) {
      throw new NotFoundError(
        `organisation ${organisationId} is not reachable by this principal`,
        'That clinic was not found.',
      );
    }

    const aiHours = await repository.findAnsweringAiHours(db, organisationId);

    /**
     * Audited because the page shows the state of the clinic's Sarvam secrets (whether each
     * exists and when it was set) beside its whole configuration. Ids only: which clinic was
     * opened, never what it holds.
     */
    await record(db, {
      organisationId,
      action: 'organisation.viewed',
      entityType: 'organisation',
      entityId: organisationId,
      metadata: {},
    });

    return onlySectionsHeld(principal, {
      ...configuration,
      readiness: readinessFor(configuration),
      voiceAgent: agentStatusOf(configuration),
      aiHours,
    });
  });
};

export type PromptPreview = {
  /** The master prompt version this text was rendered from. */
  readonly version: string;
  /** Whether that wording is approved for real callers. False for the placeholder. */
  readonly approved: boolean;
  /**
   * Whether the clinic has a version recorded as pasted into Sarvam. When it has not, the
   * preview is rendered from the default version, and the page says so.
   */
  readonly versionRecorded: boolean;
  readonly text: string;
  readonly readiness: ClinicReadiness;
};

/**
 * The clinic's master prompt as `pnpm prompt:render` would print it, for the page to show.
 *
 * The same renderer and the same version rule as the command: the version the clinic is
 * marked with, or the default when none is recorded. Read-only: it changes nothing, not even
 * the recorded version, which only an operator saving the Sarvam mapping may set (D-014).
 *
 * Audited, because a rendered prompt is the clinic's whole configuration in one block of
 * text. The row names the version, never the text.
 */
export const previewPrompt = async (
  principal: Principal,
  organisationId: string,
): Promise<PromptPreview> => {
  requirePermission('organisations', 'read', principal, 'agent:read');

  return withClinicScope(principal, organisationId, 'organisations.prompt_preview', async (db) => {
    const configuration = await repository.findClinicConfiguration(db, organisationId);

    if (configuration === null) {
      throw new NotFoundError(
        `organisation ${organisationId} is not reachable by this principal`,
        'That clinic was not found.',
      );
    }

    const readiness = readinessFor(configuration);
    const rendered = renderClinicPrompt(configuration, readiness, DEFAULT_PROMPT_VERSION);

    await record(db, {
      organisationId,
      action: 'organisation.prompt_previewed',
      entityType: 'organisation',
      entityId: organisationId,
      metadata: { version: rendered.version, approved: rendered.approved },
    });

    return {
      version: rendered.version,
      approved: rendered.approved,
      versionRecorded: configuration.sarvamMapping?.promptVersion != null,
      text: rendered.text,
      readiness,
    };
  });
};

export type CreatedOrganisation = {
  readonly organisationId: string;
  readonly name: string;
};

/**
 * Creates a clinic, its configuration shell and its Sarvam agent row, in one transaction.
 *
 * NO `Idempotency-Key`. Root CLAUDE.md rule 8 requires one on every create the voice agent
 * can reach, and this is not one: it is an internal console action taken by a named human.
 * What protects it against a double submit is the unique index on the clinic's name,
 * case-insensitively (prisma/sql 003), which turns the second request into a 409 rather than
 * a second half-configured clinic. The console disabling its button while the request is in
 * flight is a courtesy on top of that, not the control.
 *
 * NO PROMPT VERSION IS RECORDED HERE. The stored version is the record of what an operator
 * pasted into Sarvam (D-014), and at create nothing has been pasted. Stamping the default
 * made the readiness item "which master prompt version is loaded in Sarvam" true before
 * anybody had opened Sarvam. The renderer still renders the default for a clinic with none.
 */
export const createOrganisation = async (
  principal: Principal,
  input: CreateOrganisationInput,
): Promise<CreatedOrganisation> => {
  requirePermission('organisations', 'write', principal, 'clinics:write');

  const organisationId = uuidV7();

  return withPrincipalScope(principal, 'organisations.create', async (db) => {
    try {
      await repository.createOrganisationWithShell(db, {
        organisationId,
        name: input.name,
        timezone: input.timezone,
        clinicPhone: input.clinicPhone,
      });
    } catch (error) {
      const target = repository.uniqueViolationTarget(error);

      if (target !== undefined) {
        // The clinic name, which is the double-submit guard doing its job.
        throw duplicateClinicName(target);
      }

      throw error;
    }

    await record(db, {
      organisationId,
      action: 'organisation.created',
      entityType: 'organisation',
      entityId: organisationId,
      // Field names and the prompt version, never the clinic's phone number: an audit row
      // carries ids and the names of what changed.
      metadata: { fields: ['name', 'timezone', 'clinicPhone'] },
    });

    logger.info({ organisationId }, 'clinic created');

    return { organisationId, name: input.name };
  });
};

export const updateOrganisation = async (
  principal: Principal,
  organisationId: string,
  input: UpdateOrganisationInput,
): Promise<void> => {
  const { status, ...details } = input;
  const changesDetails = Object.values(details).some((value) => value !== undefined);

  requirePermission(
    'organisations',
    'write',
    principal,
    changesDetails ? 'clinics:update' : 'clinics:delete',
  );
  // Suspending or closing a clinic, or opening it again, is the section's `delete`.
  if (status !== undefined) {
    requireSection(principal, 'clinics:delete');
  }

  await withClinicScope(principal, organisationId, 'organisations.update', async (db) => {
    await reachableOrganisation(db, organisationId);

    try {
      await repository.updateOrganisation(db, organisationId, {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
        ...(input.status === undefined ? {} : { status: input.status }),
      });
    } catch (error) {
      const target = repository.uniqueViolationTarget(error);
      if (target !== undefined) {
        throw duplicateClinicName(target);
      }
      throw error;
    }

    await record(db, {
      organisationId,
      action: 'organisation.updated',
      entityType: 'organisation',
      entityId: organisationId,
      metadata: { fields: Object.keys(input).sort() },
    });
  });
};

/**
 * One shape for every section write.
 *
 * The six sections differ only in which cell they check, what they write and what the audit
 * row is called. Writing them out six times produced six places to forget the organisation
 * resolution or the audit row, so the shared parts live here once and each section supplies
 * its three differences. The permission check still happens per section, before any query.
 */
const writeSection = async <T>(
  principal: Principal,
  organisationId: string,
  section: {
    readonly resource: Parameters<typeof requirePermission>[0];
    /** What an internal admin must have been given to do it (D-050). */
    readonly need: AdminNeed;
    readonly auditAction: string;
    readonly changedFields: readonly string[];
    readonly apply: (db: TenantDb) => Promise<T>;
  },
): Promise<T> => {
  requirePermission(section.resource, 'write', principal, section.need);

  return withClinicScope(principal, organisationId, section.auditAction, async (db) => {
    await reachableOrganisation(db, organisationId);

    const result = await section.apply(db);

    await record(db, {
      organisationId,
      action: section.auditAction,
      entityType: 'organisation',
      entityId: organisationId,
      metadata: { fields: [...section.changedFields].sort() },
    });

    return result;
  });
};

export const updateClinicProfile = async (
  principal: Principal,
  organisationId: string,
  input: UpdateClinicProfileInput,
): Promise<void> => {
  const { name, ...profile } = input;

  await writeSection(principal, organisationId, {
    resource: 'clinic_settings',
    need: 'profile:update',
    auditAction: 'clinic_settings.profile.updated',
    changedFields: Object.keys(input),
    apply: async (db) => {
      if (name !== undefined) {
        try {
          await repository.updateOrganisation(db, organisationId, { name });
        } catch (error) {
          const target = repository.uniqueViolationTarget(error);
          if (target !== undefined) {
            throw duplicateClinicName(target);
          }
          throw error;
        }
      }

      await repository.updateClinicProfile(db, organisationId, profile);

      /**
       * The contact number is also the clinic's public line.
       *
       * Kept in step deliberately: the number a patient is told to ring and the number
       * stored as the clinic's line being different values is the kind of divergence
       * nobody notices until a call is forwarded to the wrong place.
       */
      if (profile.contactPhone !== null) {
        const agentPhone = await repository.findAgentNumber(db, organisationId);
        if (agentPhone === profile.contactPhone) {
          throw sameNumberForAgentAndClinic();
        }
        await repository.setClinicLine(db, organisationId, profile.contactPhone);
      }
    },
  });
};

export const updateBookingPolicy = async (
  principal: Principal,
  organisationId: string,
  input: BookingPolicyInput,
): Promise<void> => {
  await writeSection(principal, organisationId, {
    resource: 'clinic_settings',
    need: 'booking:update',
    auditAction: 'clinic_settings.booking_policy.updated',
    changedFields: Object.keys(input),
    apply: (db) => repository.updateBookingPolicy(db, organisationId, input),
  });
};

export const updateAgentProfile = async (
  principal: Principal,
  organisationId: string,
  input: AgentProfileInput,
): Promise<void> => {
  await writeSection(principal, organisationId, {
    resource: 'clinic_settings',
    need: 'greeting:update',
    auditAction: 'clinic_settings.agent_profile.updated',
    changedFields: Object.keys(input),
    apply: (db) =>
      repository.updateAgentProfile(db, organisationId, {
        greeting: input.greeting,
        languages: input.languages,
        tone: input.tone,
        fullyBookedResponse: input.fullyBookedResponse,
        escalationRules: input.escalationRules,
        neverPromise: input.neverPromise,
      }),
  });
};

export const updateTelephony = async (
  principal: Principal,
  organisationId: string,
  input: TelephonyInput,
): Promise<void> => {
  await writeSection(principal, organisationId, {
    resource: 'clinic_settings',
    need: 'recording:update',
    auditAction: 'clinic_settings.telephony.updated',
    changedFields: Object.keys(input),
    apply: (db) =>
      repository.updateTelephony(db, organisationId, {
        recordingConsentMode: input.recordingConsentMode,
        consentAnnouncement: input.consentAnnouncement,
        /**
         * The boolean the client sends becomes a timestamp, because WHEN consent was
         * confirmed is the part that is evidence. Un-confirming clears both, which the
         * CHECK constraint in prisma/sql requires to happen together.
         */
        consentConfirmedAt: input.consentConfirmed ? new Date() : null,
        consentConfirmedByName: input.consentConfirmed ? input.consentConfirmedByName : null,
      }),
  });
};

export const replaceClinicHours = async (
  principal: Principal,
  organisationId: string,
  input: ClinicHoursInput,
): Promise<void> => {
  const segments = input.days.flatMap((day) =>
    day.segments.map((segment) => ({
      weekday: day.weekday,
      opensAtMinute: segment.opensAtMinute,
      closesAtMinute: segment.closesAtMinute,
    })),
  );

  await writeSection(principal, organisationId, {
    resource: 'clinic_settings',
    need: 'hours:update',
    auditAction: 'clinic_settings.hours.replaced',
    // Counts rather than the schedule: the audit row records that hours changed and how
    // many segments resulted, which is enough to investigate without copying the data.
    changedFields: [`segments:${String(segments.length)}`],
    apply: (db) => repository.replaceClinicHours(db, organisationId, segments, new Date()),
  });
};

export const replaceFaqs = async (
  principal: Principal,
  organisationId: string,
  input: ClinicFaqsInput,
): Promise<void> => {
  await writeSection(principal, organisationId, {
    resource: 'clinic_settings',
    need: 'answers:update',
    auditAction: 'clinic_settings.faqs.replaced',
    changedFields: [`faqs:${String(input.faqs.length)}`],
    apply: (db) => repository.replaceFaqs(db, organisationId, input.faqs),
  });
};

/**
 * Sets which doctors offer one service, from the service's side (2026-12-04), in the caller's
 * transaction so the service and its doctors are saved together or not at all.
 *
 * ─── "EVERY SERVICE" IS NO ROWS, SO LEAVING SUCH A DOCTOR OUT WRITES A LIST ───────
 *
 * A doctor with no assignment rows offers every bookable service. Listing them changes
 * nothing. Leaving them out cannot delete a row that does not exist, so their "every service"
 * becomes a fixed list of every bookable service but this one. The reverse holds too: a
 * doctor's LAST assigned service cannot be taken away here, because no rows would read as
 * every service, the opposite of what was asked. Both refuse rather than guess.
 *
 * Each doctor whose assignments change is locked as the doctor-side save locks it, in id
 * order, so a booking checking that doctor's services cannot interleave with the change.
 *
 * AN INACTIVE DOCTOR IS LEFT ALONE (2026-12-04). Naming one is refused, and one left out keeps
 * the list they had, so activating them again brings back exactly what they offered.
 */
const applyServiceDoctors = async (
  db: TenantDb,
  organisationId: string,
  serviceId: string,
  doctorIds: readonly string[],
): Promise<void> => {
  if (!(await repository.isOfferableService(db, organisationId, serviceId))) {
    throw new ValidationError(
      `doctors assigned to service ${serviceId} that is not active and bookable`,
      'Only an active, bookable service can be assigned to doctors.',
      [{ field: 'body.doctorIds', message: 'the service must be active and bookable' }],
    );
  }

  const doctors = await repository.doctorAssignments(db, organisationId);
  const known = new Set(doctors.map(({ id }) => id));
  if (doctorIds.some((id) => !known.has(id))) {
    // Unknown and another clinic's doctor are the same answer, by rule 7.
    throw new NotFoundError(
      `one or more doctors not found in organisation ${organisationId}`,
      'One or more selected doctors were not found.',
    );
  }
  const inactive = new Set(doctors.filter(({ active }) => !active).map(({ id }) => id));
  if (doctorIds.some((id) => inactive.has(id))) {
    throw inactiveDoctorRefusal('body.doctorIds');
  }

  const wanted = new Set(doctorIds);
  const offerable = await repository.offerableServiceIds(db, organisationId);

  for (const doctor of doctors.filter(({ active }) => active)) {
    const offersAll = doctor.serviceIds.length === 0;
    const assigned = doctor.serviceIds.includes(serviceId);
    const keep = wanted.has(doctor.id);

    if (offersAll && !keep) {
      const rest = offerable.filter((id) => id !== serviceId);
      if (rest.length === 0) {
        throw lastServiceRefusal(doctor.id);
      }
      await lockDoctorTimeline(db, organisationId, doctor.id);
      await repository.replaceDoctorServices(db, organisationId, doctor.id, rest);
    } else if (!offersAll && keep && !assigned) {
      await lockDoctorTimeline(db, organisationId, doctor.id);
      await repository.addDoctorService(db, organisationId, doctor.id, serviceId);
    } else if (!offersAll && !keep && assigned) {
      if (doctor.serviceIds.length === 1) {
        throw lastServiceRefusal(doctor.id);
      }
      await lockDoctorTimeline(db, organisationId, doctor.id);
      await repository.removeDoctorService(db, organisationId, doctor.id, serviceId);
    }
  }
};

const lastServiceRefusal = (doctorId: string): ValidationError =>
  new ValidationError(
    `doctor ${doctorId} would be left with no service`,
    'Every doctor needs at least one service. Give the doctor another service first, then remove this one.',
    [{ field: 'body.doctorIds', message: 'a doctor would be left with no service' }],
  );

/** A deactivated doctor is kept for the record and is not bookable, so it gets no services. */
const inactiveDoctorRefusal = (field: string): ValidationError =>
  new ValidationError(
    'services assigned to an inactive doctor',
    'An inactive doctor cannot be given services. Activate the doctor first.',
    [{ field, message: 'the doctor is inactive' }],
  );

/**
 * Whether a change does nothing but take a doctor or service out of use.
 *
 * That is the section's `delete` (D-050). The edit form sends `active` along with everything else,
 * unchanged, so a change that also edits needs `update`, and `delete` as well only where the row
 * was active until now.
 */
const changesOnlyToInactive = (change: Partial<ServiceInput> | UpdateDoctorInput): boolean =>
  change.active === false &&
  Object.entries(change).every(([key, value]) => key === 'active' || value === undefined);

export const createService = async (
  principal: Principal,
  organisationId: string,
  input: ServiceInput,
): Promise<{ readonly serviceId: string }> => {
  const { doctorIds, ...fields } = input;

  const serviceId = await writeSection(principal, organisationId, {
    resource: 'doctors_services_hours',
    need: 'services:write',
    auditAction: 'service.created',
    changedFields: Object.keys(input),
    apply: async (db) => {
      let id: string;
      try {
        id = await repository.createService(db, organisationId, fields);
      } catch (error) {
        const target = repository.uniqueViolationTarget(error);
        if (target !== undefined) {
          throw serviceConflict(target);
        }
        throw error;
      }
      if (doctorIds !== undefined) {
        await applyServiceDoctors(db, organisationId, id, doctorIds);
      }
      return id;
    },
  });

  return { serviceId };
};

/**
 * A fixed price and a price decided at the visit are two answers to one question (D-031), so
 * an update that gives one settles the other: switching to "at the visit" clears the fixed
 * price, and setting a fixed price switches it off. Without this, a partial update would trip
 * the database's check against the half the request did not mention.
 */
export const normalisedPricing = (input: Partial<ServiceInput>): Partial<ServiceInput> => {
  if (input.priceAtVisit === true) {
    if (input.priceMinor !== undefined && input.priceMinor !== null) {
      throw new ValidationError(
        'service update with both a fixed price and a price at the visit',
        'A service priced at the visit has no fixed price.',
        [
          {
            field: 'body.priceMinor',
            message: 'must be empty when the price is decided at the visit',
          },
        ],
      );
    }
    return { ...input, priceMinor: null };
  }
  if (
    input.priceMinor !== undefined &&
    input.priceMinor !== null &&
    input.priceAtVisit === undefined
  ) {
    return { ...input, priceAtVisit: false };
  }
  return input;
};

/**
 * A gap belongs to a follow-up only, so an update that gives the service any other rule clears
 * the gap it had. Without this, changing a follow-up into a first visit would trip the
 * database's check against the stored gap the request did not mention.
 */
export const normalisedVisitRule = (input: Partial<ServiceInput>): Partial<ServiceInput> =>
  input.visitRule !== undefined && input.visitRule !== 'FOLLOW_UP'
    ? { ...input, followUpWithinMonths: null }
    : input;

export const updateService = async (
  principal: Principal,
  organisationId: string,
  serviceId: string,
  input: Partial<ServiceInput>,
): Promise<void> => {
  const changes = normalisedVisitRule(normalisedPricing(input));
  const { doctorIds, ...fields } = changes;

  await writeSection(principal, organisationId, {
    resource: 'doctors_services_hours',
    need: changesOnlyToInactive(changes) ? 'services:delete' : 'services:update',
    auditAction: 'service.updated',
    changedFields: Object.keys(changes),
    apply: async (db) => {
      if (
        changes.active === false &&
        !holdsSection(principal, 'services:delete') &&
        (await repository.isActiveService(db, organisationId, serviceId))
      ) {
        requireSection(principal, 'services:delete');
      }

      let updated: boolean;
      try {
        updated = await repository.updateService(db, organisationId, serviceId, fields);
      } catch (error) {
        const target = repository.uniqueViolationTarget(error);
        if (target !== undefined) {
          throw serviceConflict(target);
        }
        throw error;
      }

      if (!updated) {
        // Unknown id and another clinic's id are the same answer, by rule 7.
        throw new NotFoundError(
          `service ${serviceId} not found in organisation ${organisationId}`,
          'That service was not found.',
        );
      }
      // After the update, so a request that makes the service bookable can also give it doctors.
      if (doctorIds !== undefined) {
        await applyServiceDoctors(db, organisationId, serviceId, doctorIds);
      }
    },
  });
};

export const createDoctor = async (
  principal: Principal,
  organisationId: string,
  input: DoctorInput,
): Promise<{ readonly doctorId: string }> => {
  const { serviceIds, fullName, specialty, bufferMinutes, active } = input;

  const doctorId = await writeSection(principal, organisationId, {
    resource: 'doctors_services_hours',
    need: 'doctors:write',
    auditAction: 'doctor.created',
    changedFields: Object.keys(input),
    /*
     * The doctor and their services in one transaction (2026-12-04), so a refused service
     * leaves no doctor behind. No timeline lock: a doctor created here has no bookings yet.
     */
    apply: async (db) => {
      const id = await repository.createDoctor(db, organisationId, {
        fullName,
        specialty,
        bufferMinutes,
        active,
      });
      if (serviceIds === undefined || serviceIds === null) {
        return id;
      }
      if (!active) {
        throw inactiveDoctorRefusal('body.serviceIds');
      }
      if (!(await repository.replaceDoctorServices(db, organisationId, id, serviceIds))) {
        throw new NotFoundError(
          `one or more selected services are not bookable in organisation ${organisationId}`,
          'One or more selected services are unavailable. Choose from the clinic’s bookable services.',
        );
      }
      return id;
    },
  });

  return { doctorId };
};

export const updateDoctor = async (
  principal: Principal,
  organisationId: string,
  doctorId: string,
  input: UpdateDoctorInput,
): Promise<void> => {
  const { serviceIds, fullName, specialty, bufferMinutes, active } = input;

  await writeSection(principal, organisationId, {
    resource: 'doctors_services_hours',
    need: changesOnlyToInactive(input) ? 'doctors:delete' : 'doctors:update',
    auditAction: 'doctor.updated',
    changedFields: Object.keys(input),
    apply: async (db) => {
      if (
        active === false &&
        !holdsSection(principal, 'doctors:delete') &&
        (await repository.isActiveDoctor(db, organisationId, doctorId))
      ) {
        requireSection(principal, 'doctors:delete');
      }
      if (serviceIds !== undefined) {
        await lockDoctorTimeline(db, organisationId, doctorId);
      }
      const updated = await repository.updateDoctor(db, organisationId, doctorId, {
        ...(fullName === undefined ? {} : { fullName }),
        ...(specialty === undefined ? {} : { specialty }),
        ...(bufferMinutes === undefined ? {} : { bufferMinutes }),
        ...(active === undefined ? {} : { active }),
      });

      if (!updated) {
        throw doctorNotFound(doctorId, organisationId);
      }
      // Checked after the update, so one request may activate the doctor and set their services.
      if (
        serviceIds !== undefined &&
        !(await repository.isActiveDoctor(db, organisationId, doctorId))
      ) {
        throw inactiveDoctorRefusal('body.serviceIds');
      }
      if (
        serviceIds !== undefined &&
        !(await repository.replaceDoctorServices(db, organisationId, doctorId, serviceIds ?? []))
      ) {
        throw new NotFoundError(
          `one or more selected services are not bookable in organisation ${organisationId}`,
          'One or more selected services are unavailable. Choose from the clinic’s bookable services.',
        );
      }
    },
  });
};

export type WeekView = {
  readonly days: readonly {
    readonly weekday: Weekday;
    readonly segments: readonly {
      readonly opensAtMinute: number;
      readonly closesAtMinute: number;
    }[];
  }[];
};

/** All seven weekdays, a day with no segments being a day off, as the clinic's hours read. */
const toWeek = (rows: readonly repository.HoursRow[]): WeekView => ({
  days: WEEKDAYS.map((weekday) => ({
    weekday,
    segments: rows
      .filter((row) => row.weekday === weekday)
      .map((row) => ({ opensAtMinute: row.opensAtMinute, closesAtMinute: row.closesAtMinute })),
  })),
});

const doctorNotFound = (doctorId: string, organisationId: string): NotFoundError =>
  new NotFoundError(
    `doctor ${doctorId} not found in organisation ${organisationId}`,
    'That doctor was not found.',
  );

/**
 * One doctor's working week, inside which the slot engine offers that doctor's times.
 *
 * Read under `doctors_services_hours`, the resource the doctors themselves are read under.
 * Not audited: a schedule names nobody, as the clinic's own hours do not.
 */
export const getDoctorHours = async (
  principal: Principal,
  organisationId: string,
  doctorId: string,
): Promise<WeekView> => {
  requirePermission('doctors_services_hours', 'read', principal, 'doctors:read');

  return withClinicScope(principal, organisationId, 'doctors_services_hours.read', async (db) => {
    await reachableOrganisation(db, organisationId);
    const rows = await repository.findDoctorHours(db, organisationId, doctorId);

    if (rows === null) {
      throw doctorNotFound(doctorId, organisationId);
    }

    return toWeek(rows);
  });
};

export const replaceDoctorHours = async (
  principal: Principal,
  organisationId: string,
  doctorId: string,
  input: ClinicHoursInput,
): Promise<void> => {
  const segments = input.days.flatMap((day) =>
    day.segments.map((segment) => ({
      weekday: day.weekday,
      opensAtMinute: segment.opensAtMinute,
      closesAtMinute: segment.closesAtMinute,
    })),
  );

  await writeSection(principal, organisationId, {
    resource: 'doctors_services_hours',
    need: 'doctors:update',
    auditAction: 'doctor.hours.replaced',
    // The doctor and a count, as the clinic's hours record a count: never the schedule.
    changedFields: [`doctor:${doctorId}`, `segments:${String(segments.length)}`],
    apply: async (db) => {
      await lockDoctorTimeline(db, organisationId, doctorId);
      if (!(await repository.replaceDoctorHours(db, organisationId, doctorId, segments))) {
        throw doctorNotFound(doctorId, organisationId);
      }
    },
  });
};

export type SarvamMappingSaved = {
  /** The webhook URL's path secret, shown exactly once, like the tool secret. */
  readonly webhookSecret?: string;
  /**
   * The newly minted tool secret, returned EXACTLY ONCE and only when one was generated.
   *
   * `undefined` on every later save. Only the hash is stored, so a lost secret cannot be
   * recovered and a new one has to be generated, which also means re-pasting it into
   * Sarvam. That is the same trade as a temporary password (D-003) and for the same reason.
   */
  readonly toolSecret?: string;
};

/**
 * Saves the hand-entered Sarvam mapping, minting each per-clinic secret the first time.
 *
 * THE SECRETS ARE OURS TO GENERATE, not the operator's to supply. A secret typed in by a
 * person arrives by whatever channel they chose and is as strong as they felt like making it,
 * and these are the entire authentication for the tool endpoints and the webhook (D-004,
 * D-006). So each is generated from the CSPRNG, shown once, stored as a hash, and never
 * returned again by any endpoint.
 *
 * TWO SECRETS, EACH ON ITS OWN CONDITION. They travel differently: the tool secret is a bearer
 * header on the tool endpoints, and the webhook secret is a path segment in the webhook URL,
 * where proxies and access logs can see it. They also break different things when replaced. A
 * new tool secret stops the agent's tool calls (checking availability, booking). A new webhook
 * secret stops call events arriving, so calls vanish from the history. Each is minted when it
 * does not exist yet or when its own regenerate flag is set, and never because the other one
 * was. Minting them together used to mean that regenerating the tool secret silently replaced
 * the webhook secret as well, and that a clinic mapped before the webhook secret existed could
 * only get one by taking its live agent off the air.
 *
 * REGENERATION IS EXPLICIT. An ordinary save, such as re-saving the app id, never replaces a
 * secret that exists.
 */
export const saveSarvamMapping = async (
  principal: Principal,
  organisationId: string,
  input: SarvamMappingInput,
  options: {
    readonly regenerateToolSecret?: boolean;
    readonly regenerateWebhookSecret?: boolean;
  } = {},
): Promise<SarvamMappingSaved> => {
  requirePermission('phone_voice_mapping', 'write', principal, 'agent:read');

  if (input.promptVersion !== null && findPromptVersion(input.promptVersion) === undefined) {
    throw new ConflictError(
      `unknown prompt version ${input.promptVersion}`,
      'There is no master prompt version with that name. Copy the name shown on the Master prompt page.',
    );
  }

  return withClinicScope(principal, organisationId, 'phone_voice_mapping.update', async (db) => {
    await reachableOrganisation(db, organisationId);

    const existing = await repository.findSecretState(db, organisationId);
    // The first save mints the tool secret, so a clinic without one has no agent connected yet.
    requireSection(principal, existing.toolSecretSet ? 'agent:update' : 'agent:write');
    const toolSecret =
      options.regenerateToolSecret === true || !existing.toolSecretSet
        ? generateOpaqueToken()
        : undefined;
    const webhookSecret =
      options.regenerateWebhookSecret === true || !existing.webhookSecretSet
        ? generateOpaqueToken()
        : undefined;

    // The numbers as they will be after this save, whichever of them it changes.
    const agentNumber = input.agentPhone ?? (await repository.findAgentNumber(db, organisationId));
    const clinicLine = input.clinicPhone ?? (await repository.findClinicLine(db, organisationId));
    if (agentNumber !== null && agentNumber === clinicLine) {
      throw sameNumberForAgentAndClinic();
    }

    try {
      await repository.updateSarvamMapping(db, organisationId, {
        sarvamAppId: input.sarvamAppId,
        sarvamAppVersion: input.sarvamAppVersion,
        sarvamDeploymentId: input.sarvamDeploymentId,
        sarvamConnectionId: input.sarvamConnectionId,
        promptVersion: input.promptVersion,
        ...(toolSecret === undefined
          ? {}
          : { toolSecretHash: hashToken(toolSecret), toolSecretSetAt: new Date() }),
        ...(webhookSecret === undefined
          ? {}
          : { webhookSecretHash: hashToken(webhookSecret), webhookSecretSetAt: new Date() }),
      });

      if (input.agentPhone !== null) {
        await repository.setAgentNumber(db, organisationId, input.agentPhone);
      }

      if (input.clinicPhone !== null) {
        await repository.setClinicLine(db, organisationId, input.clinicPhone);
      }
    } catch (error) {
      const target = repository.uniqueViolationTarget(error);

      if (target !== undefined) {
        /**
         * An agent number already belongs to another clinic, or a Sarvam app id does. Both
         * are platform-unique on purpose: an inbound call is resolved to an organisation by
         * the number dialled, so two clinics claiming one number would make that resolution
         * ambiguous, and ambiguous means wrong.
         */
        throw new ConflictError(
          `sarvam mapping violated a unique constraint: ${target}`,
          'That phone number or Sarvam app id is already mapped to another clinic.',
        );
      }

      throw error;
    }

    await record(db, {
      organisationId,
      action: 'phone_voice_mapping.updated',
      entityType: 'voice_agent',
      entityId: organisationId,
      /**
       * Records THAT a secret was issued, never the secret, and never the app or deployment
       * ids: those are provider credentials of a sort, and the trail only needs to say which
       * fields moved.
       */
      metadata: {
        fields: Object.keys(input)
          .filter((key) => input[key as keyof SarvamMappingInput] !== null)
          .sort(),
        toolSecretIssued: toolSecret !== undefined,
        toolSecretRegenerated: options.regenerateToolSecret === true && existing.toolSecretSet,
        webhookSecretIssued: webhookSecret !== undefined,
        webhookSecretRegenerated:
          options.regenerateWebhookSecret === true && existing.webhookSecretSet,
      },
    });

    logger.info(
      {
        organisationId,
        toolSecretIssued: toolSecret !== undefined,
        webhookSecretIssued: webhookSecret !== undefined,
      },
      'sarvam mapping saved',
    );

    return {
      ...(toolSecret === undefined ? {} : { toolSecret }),
      ...(webhookSecret === undefined ? {} : { webhookSecret }),
    };
  });
};
