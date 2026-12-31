import type { AdminGrants, NewTeamMemberInput, TeamMemberChangeInput } from '@clinicai/shared';
import { ConflictError, NotFoundError, UnauthorizedError } from '../../common/errors.js';
import { logger } from '../../common/logger.js';
import { hashPassword } from '../../common/passwords.js';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { lockPlatformTeam } from '../../db/advisory-lock.js';
import { asSystem, type TenantDb } from '../../db/tenant-client.js';
import { record } from '../audit/audit.service.js';
import { revokeAllTokensForUser } from '../auth/auth.repository.js';
import { temporaryPassword } from '../clinic-users/temporary-password.js';
import { uniqueViolationTarget } from '../organisations/organisations.repository.js';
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

export type TemporaryPassword = {
  readonly userId: string;
  readonly fullName: string;
  readonly email: string;
  /** Returned to the caller exactly once. Stored only as an argon2 hash, never logged. */
  readonly temporaryPassword: string;
};

/** Adds a person with a temporary password shown once, which the first sign-in replaces (D-003). */
export const addTeamMember = async (
  principal: Principal,
  input: NewTeamMemberInput,
): Promise<TemporaryPassword> => {
  requirePermission('platform_users', 'write', principal);

  const password = temporaryPassword();
  // Hashed before the transaction opens: argon2 at the pinned cost would otherwise hold it.
  const passwordHash = await hashPassword(password);

  return asSystem('team.add', async (db) => {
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

    return { userId, fullName: input.fullName, email: input.email, temporaryPassword: password };
  });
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
 * Gives an internal admin a new temporary password, shown once, and ends their sessions.
 *
 * NOT FOR ANOTHER SUPER ADMIN. Whoever sees the password could sign in as that person, with an
 * access equal to their own, and the trail would name the wrong one. That stays with
 * `pnpm reset-password`, which needs the database's own credentials.
 */
export const resetMemberPassword = async (
  principal: Principal,
  userId: string,
): Promise<TemporaryPassword> => {
  requirePermission('platform_users', 'write', principal);
  refuseSelf(principal, userId);

  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);

  return asSystem('team.reset-password', async (db) => {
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
      userId,
      fullName: member.fullName,
      email: member.email,
      temporaryPassword: password,
    };
  });
};
