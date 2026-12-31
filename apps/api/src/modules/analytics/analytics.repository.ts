import type { TenantDb } from '../../db/tenant-client.js';
import { UNANSWERED_CALL_STATUSES } from '../calls/calls.repository.js';

/**
 * The only place in the analytics module that touches Prisma (apps/api/CLAUDE.md).
 *
 * ─── ROWS, AGGREGATED IN THE SERVICE, BOUNDED HERE ──────────────────────────────
 *
 * Every figure on the overview is bucketed by the CLINIC's day, which is a time-zone
 * question PostgreSQL can answer only through raw SQL, and raw SQL on a tenant table is
 * something the isolation suite enumerates and refuses by default. So the narrowest possible
 * rows are read with the ordinary client, under the ordinary tenant scope, and summed in the
 * service.
 *
 * The cap is what keeps that honest. 20,000 rows is far more than a clinic produces in the
 * widest range the screen offers (a month), and a clinic that ever exceeded it would see a
 * figure that undercounts rather than a query that takes the database down.
 */
const ROW_CAP = 20_000;

/** Sum current bill lines in the database so even the all-time figure is complete. */
const sumVisitCharges = async (
  db: TenantDb,
  organisationId: string,
  source: 'VOICE_AGENT' | undefined,
  doctorId: string | undefined,
  visitDates: { readonly gte: Date; readonly lt: Date } | undefined,
): Promise<number> => {
  const result = await db.visitCharge.aggregate({
    where: {
      organisationId,
      appointment: {
        organisationId,
        ...(source === undefined ? {} : { source }),
        status: 'COMPLETED',
        paymentMode: { not: null },
        ...(doctorId === undefined ? {} : { doctorId }),
        ...(visitDates === undefined ? {} : { startAt: visitDates }),
      },
    },
    _sum: { amountMinor: true },
  });
  return result._sum.amountMinor ?? 0;
};

type VisitDates = { readonly gte: Date; readonly lt: Date };

/** What the visits the agent booked were billed (D-023). */
export const sumAiVisitCharges = (
  db: TenantDb,
  organisationId: string,
  doctorId: string | undefined,
  visitDates?: VisitDates,
): Promise<number> => sumVisitCharges(db, organisationId, 'VOICE_AGENT', doctorId, visitDates);

/** The same sum over every visit, whoever booked it, so the agent's is always a part of it. */
export const sumAllVisitCharges = (
  db: TenantDb,
  organisationId: string,
  visitDates: VisitDates,
): Promise<number> => sumVisitCharges(db, organisationId, undefined, undefined, visitDates);

export type AppointmentFact = {
  readonly createdAt: Date;
  readonly source: string;
  readonly status: string;
  /** Set when this row is the new half of a reschedule, which is not a new booking. */
  readonly rescheduledFromId: string | null;
};

/** Appointments CREATED in `[from, to)`: a booking is counted when it was made. */
export const appointmentsCreated = async (
  db: TenantDb,
  organisationId: string,
  from: Date,
  to: Date,
  doctorId: string | undefined,
): Promise<readonly AppointmentFact[]> => {
  const rows = await db.appointment.findMany({
    where: {
      organisationId,
      createdAt: { gte: from, lt: to },
      ...(doctorId === undefined ? {} : { doctorId }),
    },
    select: {
      createdAt: true,
      source: true,
      status: true,
      rescheduledFromId: true,
    },
    take: ROW_CAP,
  });

  return rows.map((row) => ({
    createdAt: row.createdAt,
    source: row.source,
    status: row.status,
    rescheduledFromId: row.rescheduledFromId,
  }));
};

/**
 * Appointments whose VISIT is in the dates, whatever their status and whenever they were booked:
 * the same rows the Reports page counts, so the weekly report and that page agree.
 */
export const countAppointmentsVisiting = async (
  db: TenantDb,
  organisationId: string,
  visitDates: VisitDates,
): Promise<{ readonly byAgent: number; readonly total: number }> => {
  const where = { organisationId, startAt: visitDates };
  const [byAgent, total] = await Promise.all([
    db.appointment.count({ where: { ...where, source: 'VOICE_AGENT' } }),
    db.appointment.count({ where }),
  ]);
  return { byAgent, total };
};

/** Patients registered in `[from, to)`. For a doctor, only those with an appointment with them. */
export const countNewPatients = async (
  db: TenantDb,
  organisationId: string,
  from: Date,
  to: Date,
  doctorId: string | undefined,
): Promise<number> =>
  db.patient.count({
    where: {
      organisationId,
      deletedAt: null,
      createdAt: { gte: from, lt: to },
      ...(doctorId === undefined ? {} : { appointments: { some: { doctorId } } }),
    },
  });

export type CallFact = {
  readonly at: Date;
  readonly status: string;
  readonly direction: string;
  readonly outcome: string;
  /** The agent's flag (D-037): a call it could not handle. */
  readonly needsAttention: boolean;
  /** How long the call ran. Null when the provider did not say. */
  readonly durationSeconds: number | null;
};

/**
 * Calls that began in `[from, to)`.
 *
 * `startedAt` is null for an event that arrived without one, so `createdAt` stands in, and
 * the window is applied to whichever the row has. A DOCTOR sees the calls attached to their
 * own appointments, which is what `own` means for `call_history` too.
 */
export const callsBetween = async (
  db: TenantDb,
  organisationId: string,
  from: Date,
  to: Date,
  doctorId: string | undefined,
): Promise<readonly CallFact[]> => {
  const rows = await db.call.findMany({
    where: {
      organisationId,
      OR: [
        { startedAt: { gte: from, lt: to } },
        { startedAt: null, createdAt: { gte: from, lt: to } },
      ],
      ...(doctorId === undefined ? {} : { appointment: { doctorId } }),
    },
    select: {
      startedAt: true,
      createdAt: true,
      status: true,
      direction: true,
      outcome: true,
      needsAttention: true,
      durationSeconds: true,
    },
    take: ROW_CAP,
  });

  return rows.map((row) => ({
    at: row.startedAt ?? row.createdAt,
    status: row.status,
    direction: row.direction,
    outcome: row.outcome,
    needsAttention: row.needsAttention,
    durationSeconds: row.durationSeconds,
  }));
};

/**
 * Every appointment still awaiting confirmation, on any date, with when each request arrived.
 * The card is a count of what is in that state now (2026-12-18), not of a period.
 */
export const pendingRequests = async (
  db: TenantDb,
  organisationId: string,
  doctorId: string | undefined,
): Promise<readonly { readonly createdAt: Date }[]> =>
  db.appointment.findMany({
    where: {
      organisationId,
      status: 'SCHEDULED',
      ...(doctorId === undefined ? {} : { doctorId }),
    },
    select: { createdAt: true },
    take: ROW_CAP,
  });

/**
 * How many calls need attention now, on any date (2026-12-18): the agent flagged them, or they
 * ended unanswered. The same set as the Calls page's "Needs attention" filter (D-037). With
 * `within`, only those that began in `[from, to)`, which is how "+N today" is counted.
 */
export const countCallsNeedingAttention = async (
  db: TenantDb,
  organisationId: string,
  doctorId: string | undefined,
  within?: { readonly from: Date; readonly to: Date },
): Promise<number> =>
  db.call.count({
    where: {
      organisationId,
      AND: [
        { OR: [{ needsAttention: true }, { status: { in: [...UNANSWERED_CALL_STATUSES] } }] },
        ...(within === undefined
          ? []
          : [
              {
                OR: [
                  { startedAt: { gte: within.from, lt: within.to } },
                  { startedAt: null, createdAt: { gte: within.from, lt: within.to } },
                ],
              },
            ]),
      ],
      ...(doctorId === undefined ? {} : { appointment: { doctorId } }),
    },
  });

/**
 * When the clinic last took a call. The agent's STATE is not here: it is worked out once, from
 * every part it needs, on the clinic itself (`voiceAgentStatus`), and this endpoint returning
 * the bare row status beside it is how a screen came to show an unconfigured agent as live.
 */
export const agentSnapshot = async (
  db: TenantDb,
  organisationId: string,
): Promise<{ readonly lastCallAt: Date | null }> => {
  const last = await db.call.findFirst({
    where: { organisationId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { startedAt: true, createdAt: true },
  });

  return { lastCallAt: last === null ? null : (last.startedAt ?? last.createdAt) };
};

/** The doctor row behind a DOCTOR user, for the `own` scope. */
export const doctorIdForUser = async (
  db: TenantDb,
  organisationId: string,
  userId: string,
): Promise<string | null> => {
  const doctor = await db.doctor.findFirst({
    where: { organisationId, userId, deletedAt: null },
    select: { id: true },
  });

  return doctor?.id ?? null;
};
