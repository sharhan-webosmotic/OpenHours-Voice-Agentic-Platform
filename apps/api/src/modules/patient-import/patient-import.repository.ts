import type { TenantDb } from '../../db/tenant-client.js';

/**
 * The patients already registered on any of these numbers, for telling an import's duplicates
 * apart (D-030). The number and the name only: that pair is what a duplicate is.
 */
export const registeredOnPhones = async (
  db: TenantDb,
  organisationId: string,
  phones: readonly string[],
): Promise<readonly { readonly phone: string; readonly fullName: string }[]> =>
  phones.length === 0
    ? []
    : db.patient.findMany({
        where: { organisationId, deletedAt: null, phone: { in: [...phones] } },
        select: { phone: true, fullName: true },
      });
