import type { AdminGrants, Role } from '@clinicai/shared';
import { UnauthorizedError } from '../../common/errors.js';
import { asAuthenticator } from '../../db/tenant-client.js';
import { findMember } from './team.repository.js';

/**
 * What a platform person may do at this moment, for the request they have just made (D-050).
 *
 * Refuses a session whose person has lost their access or changed role since the token was
 * issued. The answer is the one an expired token gets, so the console tries to refresh, is
 * refused there as well, and shows the sign-in page.
 *
 * NOT AUDITED, which is why it uses `asAuthenticator`: it is one read by primary key on every
 * request the console makes, and what the request then does writes its own row.
 */
export const currentAdminGrants = async (
  userId: string,
  tokenRole: Role,
): Promise<AdminGrants | undefined> => {
  const member = await asAuthenticator('platform-access.check', (db) => findMember(db, userId));

  if (member === null || !member.active || member.role !== tokenRole) {
    throw new UnauthorizedError(
      `platform access of ${userId} was removed or changed`,
      'Please sign in again.',
    );
  }

  return member.role === 'INTERNAL_ADMIN' ? member.grants : undefined;
};
