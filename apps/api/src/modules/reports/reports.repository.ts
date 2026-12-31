import type { ReportBookedBy } from '@clinicai/shared';
import type { TenantDb } from '../../db/tenant-client.js';

/**
 * Reports (D-029): the only place their rows are read. Every query is bounded by the range,
 * the organisation and `take`, and selects only the columns a report prints.
 *
 * `take` is one more than the caller's limit, so the service can tell a full report from one
 * that was cut short without a second, counting query.
 */

export type Window = { readonly start: Date; readonly end: Date; readonly take: number };

export const clinicName = async (db: TenantDb, organisationId: string): Promise<string> =>
  (
    await db.organisation.findUnique({
      where: { id: organisationId },
      select: { name: true },
    })
  )?.name ?? '';

// ─── Patients ───────────────────────────────────────────────────────────────────

/** Patients REGISTERED in the window, newest first, as every history in the app reads. */
export const patientsRegistered = async (db: TenantDb, organisationId: string, window: Window) =>
  db.patient.findMany({
    where: {
      organisationId,
      deletedAt: null,
      createdAt: { gte: window.start, lt: window.end },
    },
    select: {
      id: true,
      fullName: true,
      phone: true,
      contactPhone: true,
      email: true,
      sex: true,
      dateOfBirth: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: window.take,
  });

/**
 * Per patient, across their whole history rather than the window: how many bookings were not
 * cancelled, how many were attended, and the first and last of those. A patient registered
 * this month may have visited before the register existed, and a report that only looked
 * inside the window would call that patient new.
 */
export const visitHistory = async (
  db: TenantDb,
  organisationId: string,
  patientIds: readonly string[],
) => {
  if (patientIds.length === 0) {
    return { booked: [], attended: [] };
  }

  const [booked, attended] = await Promise.all([
    db.appointment.groupBy({
      by: ['patientId'],
      where: { organisationId, patientId: { in: [...patientIds] }, status: { not: 'CANCELLED' } },
      _count: { _all: true },
      _min: { startAt: true },
    }),
    db.appointment.groupBy({
      by: ['patientId'],
      where: { organisationId, patientId: { in: [...patientIds] }, status: 'COMPLETED' },
      _count: { _all: true },
      _max: { startAt: true },
    }),
  ]);

  return { booked, attended };
};

// ─── Appointments ───────────────────────────────────────────────────────────────

/**
 * Appointments whose START is in the window, latest first (2026-12-07): the clinic reads a
 * report from the newest row down, as it does every other history in the app. A report cut
 * at its row limit therefore keeps the newest rows and drops the oldest.
 */
export const appointmentsInWindow = async (
  db: TenantDb,
  organisationId: string,
  window: Window,
  bookedBy?: ReportBookedBy,
) =>
  db.appointment.findMany({
    where: {
      organisationId,
      startAt: { gte: window.start, lt: window.end },
      ...(bookedBy === undefined ? {} : { source: bookedBy }),
    },
    select: {
      id: true,
      patientId: true,
      doctorId: true,
      startAt: true,
      endAt: true,
      status: true,
      source: true,
      createdAt: true,
      cancellationReason: true,
      rescheduledFromId: true,
      patient: { select: { fullName: true, phone: true } },
      doctor: { select: { fullName: true } },
      service: { select: { name: true } },
      // The visit's bill (D-031): its lines' amounts and how it was paid. The owner, who alone
      // reads reports, reads charges too.
      paymentMode: true,
      visitCharges: { select: { amountMinor: true }, take: 30 },
    },
    orderBy: [{ startAt: 'desc' }, { id: 'desc' }],
    take: window.take,
  });

/**
 * Each patient's FIRST VISIT: their earliest appointment that was not cancelled, at any time,
 * not only in the window (D-029). The id breaks a tie between two at the same minute, so the
 * answer is one appointment and never two.
 */
export const firstVisits = async (
  db: TenantDb,
  organisationId: string,
  patientIds: readonly string[],
): Promise<ReadonlyMap<string, { readonly id: string; readonly startAt: Date }>> => {
  if (patientIds.length === 0) {
    return new Map();
  }

  const rows = await db.appointment.findMany({
    where: { organisationId, patientId: { in: [...patientIds] }, status: { not: 'CANCELLED' } },
    select: { id: true, patientId: true, startAt: true },
    orderBy: [{ patientId: 'asc' }, { startAt: 'asc' }, { id: 'asc' }],
    distinct: ['patientId'],
  });

  return new Map(rows.map((row) => [row.patientId, { id: row.id, startAt: row.startAt }]));
};

// ─── Calls ──────────────────────────────────────────────────────────────────────

/**
 * Calls in the window, by when they STARTED, or when they arrived for one that never did (a
 * call missed before it rang through has no start). Newest first, as the other sections.
 */
export const callsInWindow = async (db: TenantDb, organisationId: string, window: Window) =>
  db.call.findMany({
    where: {
      organisationId,
      OR: [
        { startedAt: { gte: window.start, lt: window.end } },
        { startedAt: null, createdAt: { gte: window.start, lt: window.end } },
      ],
    },
    select: {
      id: true,
      direction: true,
      status: true,
      outcome: true,
      fromE164: true,
      toE164: true,
      startedAt: true,
      endedAt: true,
      durationSeconds: true,
      hasRecording: true,
      createdAt: true,
      appointmentId: true,
      // The name the caller gave on the call, for a caller with no patient record (2026-12-01).
      callerName: true,
      patient: { select: { fullName: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: window.take,
  });
