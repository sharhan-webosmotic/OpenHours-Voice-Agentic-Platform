import type { AdminGrants, NewTeamMemberInput, TeamMemberChangeInput } from '@clinicai/shared';
import { ConflictError, NotFoundError, UnauthorizedError } from '../../common/errors.js';
import { logger } from '../../common/logger.js';
import { hashPassword } from '../../common/passwords.js';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { config } from '../../config.js';
import { lockPlatformTeam } from '../../db/advisory-lock.js';
import { asSystem, type TenantDb } from '../../db/tenant-client.js';
import type { Mailer, OutgoingEmail } from '../../email/mailer.js';
import { record } from '../audit/audit.service.js';
import { revokeAllTokensForUser } from '../auth/auth.repository.js';
import { temporaryPassword } from '../clinic-users/temporary-password.js';
import { uniqueViolationTarget } from '../organisations/organisations.repository.js';
import { confirmationEmail, signInEmail, type PasswordReason } from './sign-in.email.js';
import * as repository from './team.repository.js';

/**
 * The ClinicAI team: who signs in to the admin console, and what each person may do (D-050).
 *
 * A SUPER ADMIN ONLY, for every function here. The matrix grants `platform_users` to nobody else,
 * and it is not a section that can be given to an internal admin.
 *
 * NOBODY CHANGES THEIR OWN ACCESS. With the lock below, that is also what keeps at least one super
 * admin in place: whoever is making the change is one, and is not the person being changed.
 */

export const listTeam = async (principal: Principal): Promise<readonly repository.TeamMember[]> => {
  requirePermission('platform_users', 'read', principal);

  return asSystem('team.list', async (db) => {
    const members = await repository.listTeam(db);

    // Audited, because it is a list of people and of what each one can reach.
    await record(db, {
      action: 'platform_user.listed',
      entityType: 'user',
      metadata: { returned: members.length },
    });

    return members;
  });
};

/** A person's sections as the audit row keeps them: `doctors:read`, `doctors:update`. */
const sectionsOf = (grants: AdminGrants): string[] =>
  Object.entries(grants).flatMap(([area, actions]) => actions.map((action) => `${area}:${action}`));

type Login = { readonly userId: string; readonly fullName: string; readonly email: string };

/** A login that was saved, and the super admin who did it. */
type Saved = { readonly login: Login; readonly by: repository.TeamMember | null };

export type HandedOver = Login & {
  /** Whether they were emailed their sign-in details, and why not. */
  readonly delivery: 'EMAILED' | 'NOT_CONFIGURED' | 'FAILED';
  /**
   * Null once it has been emailed: then only the person themselves has it. Otherwise returned to
   * the caller exactly once. Stored only as an argon2 hash, never logged.
   */
  readonly temporaryPassword: string | null;
};

/** One email, and whether it went. Never an error: what it is about has already been saved. */
const sent = async (
  mailer: Mailer,
  email: OutgoingEmail,
  about: { readonly memberId: string; readonly email: 'sign-in' | 'confirmation' },
): Promise<boolean> => {
  try {
    await mailer.send({ ...email, fromName: config.TEAM_EMAIL_FROM_NAME });
    logger.info(about, 'team email sent');
    return true;
  } catch (error) {
    logger.warn({ ...about, err: error }, 'team email not sent');
    return false;
  }
};

/**
 * Emails a person their temporary password, or gives it back to be handed over when that fails.
 * Then tells the super admin what was done from their account, whichever way it went: an address
 * that refuses the first email must not be a way to add somebody without them hearing of it.
 *
 * AFTER THE TRANSACTION, never inside it: a slow mail server would hold the team's lock, and an
 * email cannot be rolled back.
 */
const handOver = async (
  mailer: Mailer,
  { login, by }: Saved,
  password: string,
  reason: PasswordReason,
): Promise<HandedOver> => {
  const memberId = login.userId;

  if (!mailer.configured) {
    logger.warn({ memberId }, 'team email not sent: no mailbox is configured');
    return { ...login, delivery: 'NOT_CONFIGURED', temporaryPassword: password };
  }

  const emailed = await sent(
    mailer,
    signInEmail({ person: login, password, reason, signInUrl: config.ADMIN_WEB_URL }),
    { memberId, email: 'sign-in' },
  );
  if (by !== null) {
    await sent(mailer, confirmationEmail({ superAdmin: by, person: login, reason, emailed }), {
      memberId,
      email: 'confirmation',
    });
  }

  return emailed
    ? { ...login, delivery: 'EMAILED', temporaryPassword: null }
    : { ...login, delivery: 'FAILED', temporaryPassword: password };
};

/** Adds a person and emails them a temporary password, which the first sign-in replaces (D-003). */
export const addTeamMember = async (
  principal: Principal,
  input: NewTeamMemberInput,
  mailer: Mailer,
): Promise<HandedOver> => {
  requirePermission('platform_users', 'write', principal);

  const password = temporaryPassword();
  // Hashed before the transaction opens: argon2 at the pinned cost would otherwise hold it.
  const passwordHash = await hashPassword(password);

  const saved = await asSystem('team.add', async (db): Promise<Saved> => {
    let userId: string;
    try {
      userId = await repository.createMember(db, { ...input, passwordHash });
    } catch (error) {
      if (uniqueViolationTarget(error) !== undefined) {
        throw new ConflictError(
          'team member email already in use',
          'An account with that email address already exists.',
        );
      }
      throw error;
    }

    await record(db, {
      action: 'platform_user.created',
      entityType: 'user',
      entityId: userId,
      // What they were given. Never the password, its hash, the name or the email.
      metadata: {
        role: input.role,
        ...(input.role === 'INTERNAL_ADMIN' ? { sections: sectionsOf(input.grants) } : {}),
      },
    });
    logger.info({ memberId: userId, memberRole: input.role }, 'platform user created');

    return {
      login: { userId, fullName: input.fullName, email: input.email },
      by: await repository.findMember(db, principal.userId),
    };
  });

  return handOver(mailer, saved, password, 'added');
};

/**
 * The person being changed, with the team held for the rest of the transaction.
 *
 * The caller is read again under the lock, because another super admin may have removed them
 * between this request being accepted and the lock being won.
 */
const memberToChange = async (
  db: TenantDb,
  principal: Principal,
  userId: string,
): Promise<repository.TeamMember> => {
  await lockPlatformTeam(db);

  const caller = await repository.findMember(db, principal.userId);
  if (caller === null || !caller.active || caller.role !== 'SUPER_ADMIN') {
    throw new UnauthorizedError('caller is no longer a super admin', 'Please sign in again.');
  }

  const member = await repository.findMember(db, userId);
  if (member === null) {
    // A clinic's login, and an id that names nobody, are the same answer.
    throw new NotFoundError(`no team member ${userId}`, 'That person was not found.');
  }
  return member;
};

const refuseSelf = (principal: Principal, userId: string): void => {
  if (principal.userId === userId) {
    throw new ConflictError(
      'a super admin tried to change their own access',
      'You cannot change your own access. Another super admin has to do it.',
    );
  }
};

/**
 * Changes a person's role or sections, or removes and gives back their access.
 *
 * Their sections apply from their next request. A new role or no access also ends every session,
 * so what they have on screen is not left standing for a role they no longer hold.
 */
export const changeTeamMember = async (
  principal: Principal,
  userId: string,
  change: TeamMemberChangeInput,
): Promise<void> => {
  requirePermission('platform_users', 'write', principal);
  refuseSelf(principal, userId);

  await asSystem('team.change', async (db) => {
    const member = await memberToChange(db, principal, userId);
    const next = {
      role: change.role ?? member.role,
      grants: change.grants ?? member.grants,
      active: change.active ?? member.active,
    };
    await repository.saveAccess(db, userId, next);

    const signedOut = next.role !== member.role || !next.active;
    const sessionsEnded = signedOut ? await revokeAllTokensForUser(db, userId) : 0;

    await record(db, {
      action: 'platform_user.updated',
      entityType: 'user',
      entityId: userId,
      metadata: {
        fields: Object.keys(change).sort(),
        role: next.role,
        active: next.active,
        ...(next.role === 'INTERNAL_ADMIN' ? { sections: sectionsOf(next.grants) } : {}),
        sessionsEnded,
      },
    });
    logger.info({ memberId: userId, sessionsEnded }, 'platform user changed');
  });
};

/**
 * Emails an internal admin a new temporary password, and ends their sessions.
 *
 * NOT FOR ANOTHER SUPER ADMIN. When the email cannot be sent the caller sees the password, and could
 * sign in as an equal, so the trail would name the wrong one. That stays with
 * `pnpm reset-password`, which needs the database's own credentials.
 */
export const resetMemberPassword = async (
  principal: Principal,
  userId: string,
  mailer: Mailer,
): Promise<HandedOver> => {
  requirePermission('platform_users', 'write', principal);
  refuseSelf(principal, userId);

  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);

  const saved = await asSystem('team.reset-password', async (db): Promise<Saved> => {
    const member = await memberToChange(db, principal, userId);

    if (member.role === 'SUPER_ADMIN') {
      throw new ConflictError(
        'password reset of a super admin through the console',
        'A super admin’s password cannot be reset here. It is reset on the server.',
      );
    }
    if (!member.active) {
      throw new ConflictError(
        'password reset of a person with no access',
        'Give this person their access back first.',
      );
    }

    await repository.saveTemporaryPassword(db, userId, passwordHash);
    const sessionsEnded = await revokeAllTokensForUser(db, userId);

    await record(db, {
      action: 'platform_user.password_reset',
      entityType: 'user',
      entityId: userId,
      metadata: { mustChangePassword: true, sessionsEnded },
    });
    logger.info({ memberId: userId, sessionsEnded }, 'platform user password reset');

    return {
      login: { userId, fullName: member.fullName, email: member.email },
      by: await repository.findMember(db, principal.userId),
    };
  });

  return handOver(mailer, saved, password, 'reset');
};

/**
 * Deletes a person who no longer has access, for good, so that their email can be used again.
 *
 * ONLY AFTER THEIR ACCESS WAS REMOVED, so that one wrong click cannot do both. What they did stays
 * in the audit trail under their id, which no longer leads to a name. Somebody named in a record
 * that has to be kept is not deleted, because that record has to say who it was.
 */
export const deleteTeamMember = async (principal: Principal, userId: string): Promise<void> => {
  requirePermission('platform_users', 'write', principal);
  refuseSelf(principal, userId);

  await asSystem('team.delete', async (db) => {
    const member = await memberToChange(db, principal, userId);

    if (member.active) {
      throw new ConflictError(
        'delete of a person who still has access',
        'Remove this person’s access first.',
      );
    }
    if (await repository.isNamedInKeptRecords(db, userId)) {
      throw new ConflictError(
        'delete of a person named in records that are kept',
        'This person cannot be deleted, because records that must be kept name them. They have no access.',
      );
    }

    await repository.deleteMember(db, userId);
    await record(db, {
      action: 'platform_user.deleted',
      entityType: 'user',
      entityId: userId,
      metadata: { role: member.role },
    });
    logger.info({ memberId: userId }, 'platform user deleted');
  });
};
