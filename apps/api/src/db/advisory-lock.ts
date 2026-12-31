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

/**
 * Holds one visit's bill for the rest of the transaction (D-033).
 *
 * A correction reads the bill as it stands, to record it as the "before" of the history, and
 * then replaces it. Two corrections arriving together would both read the same bill, and the
 * second's "before" would not be what it replaced. Holding this makes the second wait and read
 * what the first wrote. Same rules and the same reason for raw SQL as `lockDoctorTimeline`.
 */
export const lockVisitCharges = async (
  db: TenantDb,
  organisationId: string,
  appointmentId: string,
): Promise<void> => {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`visit_charges:${organisationId}:${appointmentId}`}, 0))`;
};

/**
 * Holds one phone's sign-in for the rest of the transaction (D-034).
 *
 * Signing in finds the clinic's device by the phone's install id and either reuses it or
 * creates it. Two sign-ins from one phone arriving together would both find nothing and both
 * create, and the second would fail on the unique key. Holding this makes the second wait and
 * find the first's row. Same rules and the same reason for raw SQL as `lockDoctorTimeline`.
 */
export const lockDeviceInstall = async (
  db: TenantDb,
  organisationId: string,
  installId: string,
): Promise<void> => {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`device_install:${organisationId}:${installId}`}, 0))`;
};

/**
 * Holds the clinic's AI hours for the rest of the transaction (D-042).
 *
 * Two enabled windows that overlap must never both be saved, and the check reads the other
 * windows before writing. Two owners saving together would each read before the other wrote.
 * Holding this makes the second wait and read what the first wrote. Same rules and the same
 * reason for raw SQL as `lockDoctorTimeline`.
 */
export const lockClinicAiHours = async (db: TenantDb, organisationId: string): Promise<void> => {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`clinic_ai_hours:${organisationId}`}, 0))`;
};

/**
 * Holds the ClinicAI team for the rest of the transaction (D-050).
 *
 * Two super admins removing each other at the same moment would each see the other still in place,
 * and leave nobody who can sign in to give access back. Holding this makes the second wait, and
 * find that it is no longer a super admin. Same rules and the same reason for raw SQL as
 * `lockDoctorTimeline`.
 */
export const lockPlatformTeam = async (db: TenantDb): Promise<void> => {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('platform_team', 0))`;
};
