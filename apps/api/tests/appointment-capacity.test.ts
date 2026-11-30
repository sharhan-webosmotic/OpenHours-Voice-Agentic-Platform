import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appUserClient,
  asOrganisation,
  asPlatform,
  disconnectAll,
  ownerClient,
} from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { uuidV7 } from '../src/common/uuid.js';
import { lockDoctorTimeline } from '../src/db/advisory-lock.js';
import type { TenantDb } from '../src/db/tenant-client.js';

/**
 * D-026: patients per slot is enforced by the server, not by an exclusion constraint.
 *
 * The constraint `appointments_no_overlap` allowed one live appointment per doctor at a time,
 * which could not express "four per slot" or a walk-in squeezed in by the desk. It is dropped
 * (prisma/sql/005), and a per-doctor transaction lock makes concurrent bookings for one doctor
 * take turns, so each counts what the one before it wrote. These tests prove both halves at
 * the database: the constraint is gone, and the lock really does make the second wait. The
 * counting itself, and that the voice agent stays within the slot, are proved through the
 * services in clinic-dashboard and voice-tools.
 */

let org: OrganisationGraph;

beforeAll(async () => {
  await asPlatform(ownerClient(), async (tx) => {
    org = await createOrganisationGraph(tx, 'Capacity');
  });
}, 120_000);

afterAll(async () => {
  await disconnectAll();
});

/** The fixture's doctor, whose id the graph always creates. */
const doctorId = (): string => org.ids.doctors ?? '';

type Tx = Parameters<Parameters<ReturnType<typeof appUserClient>['$transaction']>[0]>[0];

const insertAppointment = (tx: Tx, startAt: string, endAt: string): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO appointments
       (id, organisation_id, patient_id, doctor_id, start_at, end_at, status, source, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz, 'SCHEDULED', 'DASHBOARD', now(), now())`,
    uuidV7(),
    org.organisationId,
    org.ids.patients,
    org.ids.doctors,
    startAt,
    endAt,
  );

/** Whether another transaction could take this doctor's lock right now, without waiting. */
const lockIsFree = (doctorId: string): Promise<boolean> =>
  asOrganisation(appUserClient(), org.organisationId, async (tx) => {
    const rows = await tx.$queryRawUnsafe<{ taken: boolean }[]>(
      `SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS taken`,
      `appointments:${org.organisationId}:${doctorId}`,
    );
    return rows[0]?.taken === true;
  });

describe('patients per slot at the database (D-026)', () => {
  it('no longer refuses overlapping live appointments for one doctor', async () => {
    await asOrganisation(appUserClient(), org.organisationId, (tx) =>
      insertAppointment(tx, '2026-12-01T04:00:00.000Z', '2026-12-01T04:30:00.000Z'),
    );

    const second = await asOrganisation(appUserClient(), org.organisationId, (tx) =>
      insertAppointment(tx, '2026-12-01T04:15:00.000Z', '2026-12-01T04:45:00.000Z'),
    ).then(
      () => 'accepted' as const,
      () => 'rejected' as const,
    );

    expect(second).toBe('accepted');
  });

  it('makes a second booking for the doctor wait while the first holds the lock', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked: () => void = () => undefined;
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });

    const first = asOrganisation(appUserClient(), org.organisationId, async (tx) => {
      await lockDoctorTimeline(tx as unknown as TenantDb, org.organisationId, doctorId());
      locked();
      await held;
    });

    await isLocked;
    expect(await lockIsFree(doctorId())).toBe(false);

    release();
    await first;

    // Released with the transaction: nothing outlives it.
    expect(await lockIsFree(doctorId())).toBe(true);
  });

  it('does not hold up another doctor', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked: () => void = () => undefined;
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });

    const first = asOrganisation(appUserClient(), org.organisationId, async (tx) => {
      await lockDoctorTimeline(tx as unknown as TenantDb, org.organisationId, doctorId());
      locked();
      await held;
    });

    await isLocked;
    expect(await lockIsFree(uuidV7())).toBe(true);

    release();
    await first;
  });
});
