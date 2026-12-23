import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type TenantDb } from '../src/db/tenant-client.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';

/**
 * A transaction's time limit, against a real database, through the real `withTenant`.
 *
 * The patient import once ran 5,002 ms against Prisma's 5-second default and was rolled back
 * whole (D-030). The import now passes a longer limit. These prove the limit reaches Prisma,
 * and that leaving it out still means the default: a transaction that waits 5.5 seconds
 * fails without a limit and completes with one.
 */

const LONGER_THAN_THE_DEFAULT_S = 5.5;

let clinic: OrganisationGraph;

beforeAll(async () => {
  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'Transaction Limits Clinic');
  });
}, 180_000);

afterAll(async () => {
  await disconnectAll();
});

const waitInside =
  (seconds: number) =>
  async (db: TenantDb): Promise<string> => {
    await db.$executeRawUnsafe('SELECT pg_sleep($1)', seconds);
    return 'finished';
  };

describe('transaction time limits', () => {
  it('keeps the 5-second default when no limit is given', async () => {
    await expect(
      withTenant({ organisationId: clinic.organisationId }, waitInside(LONGER_THAN_THE_DEFAULT_S)),
    ).rejects.toMatchObject({ code: 'P2028' });
  }, 30_000);

  it('lets a transaction run past the default when a longer limit is given', async () => {
    await expect(
      withTenant({ organisationId: clinic.organisationId }, waitInside(LONGER_THAN_THE_DEFAULT_S), {
        timeoutMs: 15_000,
      }),
    ).resolves.toBe('finished');
  }, 30_000);
});
