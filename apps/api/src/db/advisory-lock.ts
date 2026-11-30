import type { TenantDb } from './tenant-client.js';

/**
 * Holds one doctor's timeline for the rest of the transaction (D-026).
 *
 * Two bookings for one doctor arriving together would both count the same free places before
 * either wrote. A transaction-scoped advisory lock keyed on the clinic and the doctor makes the
 * second wait until the first commits or rolls back, so each counts what the other wrote. It is
 * released with the transaction, never held across one, and taking it again in the same
 * transaction does not block. Other doctors, and other clinics, are not held up.
 *
 * RAW SQL, AND WHY IT IS ALLOWED HERE. The statement reads and writes no table, so no tenant
 * row is reachable through it, which is the condition the raw-SQL guard in
 * `tests/platform-scope-isolation.test.ts` allows a file on. Prisma has no API for an advisory
 * lock. The key is hashed to the 64-bit integer the lock takes.
 */
export const lockDoctorTimeline = async (
  db: TenantDb,
  organisationId: string,
  doctorId: string,
): Promise<void> => {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`appointments:${organisationId}:${doctorId}`}, 0))`;
};
