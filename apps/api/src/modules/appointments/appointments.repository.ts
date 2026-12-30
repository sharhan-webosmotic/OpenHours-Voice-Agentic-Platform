import type { AppointmentSource, AppointmentStatus, PaymentMode, Weekday } from '@clinicai/shared';
import type { TenantDb } from '../../db/tenant-client.js';
import { uuidV7 } from '../../common/uuid.js';

/**
 * The only place in this module that touches Prisma (apps/api/CLAUDE.md).
 *
 * The slot engine is a pure function that needs five different tables loaded for one day,
 * so a lot of this file is about loading them in as few round trips as the voice tool
 * endpoints' 400 ms budget allows, and about selecting columns rather than rows.
 *
 * EVERY FUNCTION TAKES `organisationId` AND FILTERS ON IT EXPLICITLY. These endpoints are
 * reachable by a platform role reading masked data, and a platform principal runs inside
 * `asSystem`, where the client extension injects nothing and row-level security does not
 * confine the query. Relying on the scope would hand an internal admin every clinic's
 * appointment book. Under a clinic scope the filter is verified rather than trusted.
 */

export type AppointmentRow = {
  readonly id: string;
  readonly patientId: string;
  readonly doctorId: string;
  readonly serviceId: string | null;
  readonly startAt: Date;
  readonly endAt: Date;
  readonly status: AppointmentStatus;
  readonly source: AppointmentSource;
  readonly cancelledAt: Date | null;
  readonly cancellationReason: string | null;
  readonly rescheduledFromId: string | null;
  /** PHI. See the column's note in the schema. */
  readonly notes: string | null;
  /** PHI: what the patient was asked when booking (2026-12-10). Null is not asked. */
  readonly bloodReport: boolean | null;
  readonly otherReports: string | null;
  readonly angiography: boolean | null;
  /** PHI: the caller's answer to "is the patient under 18?" (2026-12-15). Null is not asked. */
  readonly minorStated: boolean | null;
  /** The listed price when booked, which the visit charges for the booked service (D-031). */
  readonly priceMinor: number | null;
  /** The start it had when confirmed, which bounds a confirmed move (D-036). Null until then. */
  readonly confirmedStartAt: Date | null;
  readonly correctedAt: Date | null;
  readonly correctionReason: string | null;
  /** How the visit was paid for (D-031). Null until it is billed. */
  readonly paymentMode: PaymentMode | null;
  readonly createdAt: Date;
};

const APPOINTMENT_SELECT = {
  id: true,
  patientId: true,
  doctorId: true,
  serviceId: true,
  startAt: true,
  endAt: true,
  status: true,
  source: true,
  cancelledAt: true,
  cancellationReason: true,
  rescheduledFromId: true,
  notes: true,
  bloodReport: true,
  otherReports: true,
  angiography: true,
  minorStated: true,
  priceMinor: true,
  confirmedStartAt: true,
  correctedAt: true,
  correctionReason: true,
  paymentMode: true,
  createdAt: true,
} as const;

/** The joined columns a list row shows, which is three names and no more. */
const LIST_SELECT = {
  ...APPOINTMENT_SELECT,
  patient: {
    select: {
      id: true,
      fullName: true,
      phone: true,
      // Whether the patient is a minor, and whether their guardian consented (2026-12-15).
      dateOfBirth: true,
      guardianName: true,
      guardianRelationship: true,
      guardianConsentAt: true,
    },
  },
  doctor: { select: { id: true, fullName: true } },
  service: { select: { id: true, name: true, durationMinutes: true } },
  /** The visit's issued prescription and its open follow-up, at most one of each (D-024). */
  prescriptions: {
    where: { status: 'ISSUED' },
    select: { id: true, issuedAt: true, fileContentType: true },
    orderBy: { issuedAt: 'desc' },
    take: 1,
  },
  followUps: {
    where: { status: 'PENDING' },
    select: { id: true, dueAt: true, notes: true },
    orderBy: { dueAt: 'asc' },
    take: 1,
  },
  /** What the visit was charged (D-031). A handful of lines, bounded as the API bounds them. */
  visitCharges: {
    select: { id: true, serviceId: true, name: true, amountMinor: true },
    // The id is a v7 uuid, so its order is the order the lines were added.
    orderBy: { id: 'asc' },
    take: 30,
  },
} as const;

export type AppointmentListRow = AppointmentRow & {
  readonly patient: {
    readonly id: string;
    readonly fullName: string;
    readonly phone: string;
    readonly dateOfBirth: Date | null;
    readonly guardianName: string | null;
    readonly guardianRelationship: string | null;
    readonly guardianConsentAt: Date | null;
  };
  readonly doctor: { readonly id: string; readonly fullName: string };
  readonly service: {
    readonly id: string;
    readonly name: string;
    readonly durationMinutes: number;
  } | null;
  readonly prescriptions: readonly {
    readonly id: string;
    readonly issuedAt: Date | null;
    readonly fileContentType: string | null;
  }[];
  readonly followUps: readonly {
    readonly id: string;
    readonly dueAt: Date;
    readonly notes: string | null;
  }[];
  readonly visitCharges: readonly VisitChargeRow[];
};

export type VisitChargeRow = {
  readonly id: string;
  readonly serviceId: string;
  readonly name: string;
  readonly amountMinor: number;
};

/**
 * THERE IS NO `notes` COLUMN ON `appointments`, which is why nothing here reads or writes
 * one. The prototype's booking form and detail drawer both show a notes field, so this is a
 * gap rather than a decision: adding the column is an additive migration awaiting sign-off,
 * recorded in `docs/features/clinic-dashboard.md`. Nothing fakes it in the meantime.
 */
export const findById = async (
  db: TenantDb,
  organisationId: string,
  id: string,
): Promise<AppointmentListRow | null> =>
  db.appointment.findFirst({
    where: { id, organisationId },
    select: LIST_SELECT,
  });

export type ListFilters = {
  readonly organisationId: string;
  /**
   * Free text, matched against the PATIENT the appointment names, not the appointment.
   *
   * An appointment has nothing of its own to search: its identifying details are the
   * patient's name and number, which is what a receptionist types while somebody is on the
   * telephone. The service name is deliberately not matched, because "follow-up" would then
   * return every follow-up in the clinic and bury the person being looked for.
   */
  readonly search?: string;
  readonly from?: Date;
  readonly to?: Date;
  readonly status?: readonly AppointmentStatus[];
  readonly doctorId?: string;
  readonly patientId?: string;
  /** Only the bookings the voice agent made: its source, and not a reschedule's new row. */
  readonly bookedByAi?: boolean;
  readonly source?: 'VOICE_AGENT' | 'DASHBOARD';
  /** Visit time either way, or the newest booking first. Visit time ascending by default. */
  readonly sort?: 'start_asc' | 'start_desc' | 'created_desc';
  /** When the booking was made: `createdAt` in [createdFrom, createdTo). */
  readonly createdFrom?: Date;
  readonly createdTo?: Date;
  /** Every patient on one telephone line, for the voice agent. Not combined with `patientId`. */
  readonly patientIds?: readonly string[];
  readonly cursor?: string;
  readonly take: number;
};

/**
 * A page of appointments, soonest first within the range.
 *
 * ASCENDING, unlike every other list in this application, because this one is a schedule:
 * "the next appointments" is what a clinic reads, and newest-first would put next week
 * above this afternoon. The id tiebreaker keeps the order total for the cursor.
 */
export const list = async (
  db: TenantDb,
  filters: ListFilters,
): Promise<readonly AppointmentListRow[]> => {
  const term = filters.search?.trim() ?? '';
  const digits = term.replace(/[^\d]/g, '');

  return db.appointment.findMany({
    where: {
      organisationId: filters.organisationId,
      /**
       * THE DIGITS CLAUSE IS ONLY INCLUDED WHEN THERE ARE DIGITS, and that is not tidiness.
       *
       * The first version stripped non-digits unconditionally, so a search for a NAME produced
       * `phone: { contains: '' }`, which every phone number contains: the OR then matched every
       * appointment in the clinic, and the screen showed a search that appeared to work and
       * filtered nothing. The test "returns nothing for a term that matches no patient" is what
       * caught it.
       *
       * Two digits is the shortest fragment worth matching. One would bring the whole book back
       * in a subtler way.
       */
      ...(term === ''
        ? {}
        : {
            patient: {
              OR: [
                { fullName: { contains: term, mode: 'insensitive' as const } },
                ...(digits.length >= 2 ? [{ phone: { contains: digits } }] : []),
              ],
            },
          }),
      ...(filters.from === undefined && filters.to === undefined
        ? {}
        : {
            startAt: {
              ...(filters.from === undefined ? {} : { gte: filters.from }),
              ...(filters.to === undefined ? {} : { lt: filters.to }),
            },
          }),
      ...(filters.status === undefined ? {} : { status: { in: [...filters.status] } }),
      ...(filters.bookedByAi === true
        ? { source: 'VOICE_AGENT' as const, rescheduledFromId: null }
        : {}),
      ...(filters.createdFrom === undefined && filters.createdTo === undefined
        ? {}
        : {
            createdAt: {
              ...(filters.createdFrom === undefined ? {} : { gte: filters.createdFrom }),
              ...(filters.createdTo === undefined ? {} : { lt: filters.createdTo }),
            },
          }),
      ...(filters.source === undefined ? {} : { source: filters.source }),
      ...(filters.doctorId === undefined ? {} : { doctorId: filters.doctorId }),
      ...(filters.patientId === undefined ? {} : { patientId: filters.patientId }),
      ...(filters.patientIds === undefined ? {} : { patientId: { in: [...filters.patientIds] } }),
    },
    select: LIST_SELECT,
    // The id breaks ties in the same direction, which keeps the cursor total in every order.
    orderBy:
      filters.sort === 'created_desc'
        ? [{ createdAt: 'desc' }, { id: 'desc' }]
        : filters.sort === 'start_desc'
          ? [{ startAt: 'desc' }, { id: 'desc' }]
          : [{ startAt: 'asc' }, { id: 'asc' }],
    take: filters.take,
    ...(filters.cursor === undefined ? {} : { cursor: { id: filters.cursor }, skip: 1 }),
  });
};

/**
 * Status counts for a range, in one grouped query rather than one query per status.
 *
 * The agenda shows the counts beside the days, and five separate counts would be five
 * round trips for a number the database can produce in one pass.
 */
export const statusCounts = async (
  db: TenantDb,
  range: {
    readonly organisationId: string;
    readonly from: Date;
    readonly to: Date;
    readonly doctorId?: string;
  },
): Promise<Readonly<Record<AppointmentStatus, number>>> => {
  const rows = await db.appointment.groupBy({
    by: ['status'],
    where: {
      organisationId: range.organisationId,
      startAt: { gte: range.from, lt: range.to },
      ...(range.doctorId === undefined ? {} : { doctorId: range.doctorId }),
    },
    _count: { _all: true },
  });

  const counts: Record<AppointmentStatus, number> = {
    SCHEDULED: 0,
    CONFIRMED: 0,
    COMPLETED: 0,
    CANCELLED: 0,
    NO_SHOW: 0,
  };

  for (const row of rows) {
    counts[row.status] = row._count._all;
  }

  return counts;
};

export type CreateInput = {
  readonly patientId: string;
  readonly doctorId: string;
  readonly serviceId: string;
  readonly startAt: Date;
  readonly endAt: Date;
  readonly status: AppointmentStatus;
  readonly source: AppointmentSource;
  readonly idempotencyKey?: string;
  readonly rescheduledFromId?: string;
  readonly notes?: string | null;
  readonly bloodReport?: boolean | null;
  readonly otherReports?: string | null;
  readonly angiography?: boolean | null;
  readonly minorStated?: boolean | null;
  /** Required, so no path can book without deciding what price the booking was made at. */
  readonly priceMinor: number | null;
  /** Set when the row is created confirmed, or carried from the row a reschedule replaces. */
  readonly confirmedStartAt?: Date | null;
};

export const create = async (
  db: TenantDb,
  organisationId: string,
  input: CreateInput,
): Promise<string> => {
  const created = await db.appointment.create({
    data: {
      id: uuidV7(),
      organisationId,
      patientId: input.patientId,
      doctorId: input.doctorId,
      serviceId: input.serviceId,
      startAt: input.startAt,
      endAt: input.endAt,
      status: input.status,
      source: input.source,
      ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey }),
      ...(input.rescheduledFromId === undefined
        ? {}
        : { rescheduledFromId: input.rescheduledFromId }),
      ...(input.notes === undefined ? {} : { notes: input.notes }),
      ...(input.bloodReport === undefined ? {} : { bloodReport: input.bloodReport }),
      ...(input.otherReports === undefined ? {} : { otherReports: input.otherReports }),
      ...(input.angiography === undefined ? {} : { angiography: input.angiography }),
      ...(input.minorStated === undefined ? {} : { minorStated: input.minorStated }),
      priceMinor: input.priceMinor,
      ...(input.confirmedStartAt === undefined ? {} : { confirmedStartAt: input.confirmedStartAt }),
    },
    select: { id: true },
  });

  return created.id;
};

/** An earlier result for the same `Idempotency-Key`, if this clinic has seen it. */
export const findByIdempotencyKey = async (
  db: TenantDb,
  organisationId: string,
  idempotencyKey: string,
): Promise<AppointmentRow | null> =>
  db.appointment.findFirst({
    where: { organisationId, idempotencyKey },
    select: APPOINTMENT_SELECT,
  });

/**
 * The booking this patient already holds with this doctor at exactly this start, if any.
 *
 * Used by the voice agent to recognise a repeated request that carried no idempotency key:
 * one patient cannot hold the same doctor at the same minute twice, so a match is always
 * the earlier copy of this booking, never a second appointment someone meant to make.
 */
export const findHeldSlot = async (
  db: TenantDb,
  organisationId: string,
  slot: { readonly patientId: string; readonly doctorId: string; readonly startAt: Date },
): Promise<AppointmentRow | null> =>
  db.appointment.findFirst({
    where: {
      organisationId,
      patientId: slot.patientId,
      doctorId: slot.doctorId,
      startAt: slot.startAt,
      status: { in: ['SCHEDULED', 'CONFIRMED'] },
    },
    select: APPOINTMENT_SELECT,
  });

/**
 * Moves an appointment to a new status, ONLY IF it is still in the status that was read.
 *
 * `where` carries the expected current status, which makes this a compare-and-set rather
 * than a write: two people pressing "cancel" and "mark completed" at the same moment both
 * read SCHEDULED, and without the guard the second write would silently overwrite the
 * first. The service turns a zero count into a 409 that says the appointment moved on.
 */
export const changeStatus = async (
  db: TenantDb,
  organisationId: string,
  id: string,
  from: AppointmentStatus,
  to: AppointmentStatus,
  cancellation?: { readonly cancelledAt: Date; readonly reason: string | null },
  /** Recorded when the change confirms the appointment (D-036). */
  confirmedStartAt?: Date,
): Promise<number> =>
  (
    await db.appointment.updateMany({
      where: { id, organisationId, status: from },
      data: {
        status: to,
        ...(cancellation === undefined
          ? {}
          : { cancelledAt: cancellation.cancelledAt, cancellationReason: cancellation.reason }),
        ...(confirmedStartAt === undefined ? {} : { confirmedStartAt }),
      },
    })
  ).count;

/** The parts of an appointment an edit changes in place (D-046). Undefined leaves a field. */
export type BookingDetails = {
  readonly notes?: string | null | undefined;
  readonly bloodReport?: boolean | null | undefined;
  readonly otherReports?: string | null | undefined;
  readonly angiography?: boolean | null | undefined;
};

/**
 * Changes an appointment's note and booking answers, guarded on its current status like
 * `changeStatus`, so an edit cannot land on an appointment someone cancelled a moment ago.
 * Returns the number of rows changed: zero means it moved on.
 */
export const updateDetails = async (
  db: TenantDb,
  organisationId: string,
  id: string,
  status: AppointmentStatus,
  details: BookingDetails,
): Promise<number> =>
  (
    await db.appointment.updateMany({
      where: { id, organisationId, status },
      data: {
        ...(details.notes === undefined ? {} : { notes: details.notes }),
        ...(details.bloodReport === undefined ? {} : { bloodReport: details.bloodReport }),
        ...(details.otherReports === undefined ? {} : { otherReports: details.otherReports }),
        ...(details.angiography === undefined ? {} : { angiography: details.angiography }),
      },
    })
  ).count;

/**
 * What a correction names, checked in this clinic (D-046, amended). LOOSER THAN BOOKING on
 * purpose: a past visit may be corrected to a doctor who has since left, or a service no longer
 * booked, because that is who and what it was. A deleted row, or another clinic's, is never found.
 */
export const correctionTargets = async (
  db: TenantDb,
  organisationId: string,
  ids: {
    readonly patientId?: string | undefined;
    readonly doctorId?: string | undefined;
    readonly serviceId?: string | undefined;
  },
): Promise<{
  readonly patientExists: boolean;
  readonly doctorExists: boolean;
  readonly service: { readonly durationMinutes: number } | null;
}> => {
  const [patient, doctor, service] = await Promise.all([
    ids.patientId === undefined
      ? null
      : db.patient.findFirst({
          where: { id: ids.patientId, organisationId, deletedAt: null },
          select: { id: true },
        }),
    ids.doctorId === undefined
      ? null
      : db.doctor.findFirst({
          where: { id: ids.doctorId, organisationId, deletedAt: null },
          select: { id: true },
        }),
    ids.serviceId === undefined
      ? null
      : db.service.findFirst({
          where: { id: ids.serviceId, organisationId, deletedAt: null },
          select: { durationMinutes: true },
        }),
  ]);

  return { patientExists: patient !== null, doctorExists: doctor !== null, service };
};

export type CorrectionData = BookingDetails & {
  readonly startAt?: Date | undefined;
  readonly endAt?: Date | undefined;
  readonly doctorId?: string | undefined;
  readonly serviceId?: string | undefined;
  readonly patientId?: string | undefined;
  readonly correctedAt: Date;
  readonly correctionReason: string | null;
};

/**
 * Writes a correction in place, guarded on the status the service read, like `changeStatus`.
 *
 * A NEW PATIENT TAKES THE VISIT'S RECORDS WITH IT: the prescription and the follow-ups written
 * for this appointment move to the same patient in the same transaction, so a visit's records
 * are never split across two people. The bill belongs to the appointment and needs no move.
 * Returns the number of appointment rows changed: zero means it moved on.
 */
export const applyCorrection = async (
  db: TenantDb,
  organisationId: string,
  id: string,
  status: AppointmentStatus,
  data: CorrectionData,
): Promise<number> =>
  db.$transaction(async (tx) => {
    const changed = await tx.appointment.updateMany({
      where: { id, organisationId, status },
      data: {
        ...(data.startAt === undefined ? {} : { startAt: data.startAt }),
        ...(data.endAt === undefined ? {} : { endAt: data.endAt }),
        ...(data.doctorId === undefined ? {} : { doctorId: data.doctorId }),
        ...(data.serviceId === undefined ? {} : { serviceId: data.serviceId }),
        ...(data.patientId === undefined ? {} : { patientId: data.patientId }),
        ...(data.notes === undefined ? {} : { notes: data.notes }),
        ...(data.bloodReport === undefined ? {} : { bloodReport: data.bloodReport }),
        ...(data.otherReports === undefined ? {} : { otherReports: data.otherReports }),
        ...(data.angiography === undefined ? {} : { angiography: data.angiography }),
        correctedAt: data.correctedAt,
        correctionReason: data.correctionReason,
      },
    });

    if (changed.count > 0 && data.patientId !== undefined) {
      await tx.prescription.updateMany({
        where: { organisationId, appointmentId: id },
        data: { patientId: data.patientId },
      });
      await tx.followUp.updateMany({
        where: { organisationId, appointmentId: id },
        data: { patientId: data.patientId },
      });
    }

    return changed.count;
  });

// ─── What the slot engine needs loaded ──────────────────────────────────────────

export type SlotInputs = {
  readonly organisation: { readonly timezone: string; readonly hoursCollected: boolean };
  readonly service: {
    readonly id: string;
    readonly durationMinutes: number;
    readonly priceMinor: number | null;
  } | null;
  readonly doctor: {
    readonly id: string;
    readonly bufferMinutes: number;
    readonly offersService: boolean;
  } | null;
  readonly policy: {
    readonly slotGranularityMinutes: number | null;
    readonly minimumNoticeMinutes: number | null;
    readonly maximumAdvanceDays: number | null;
    readonly defaultBufferMinutes: number | null;
    readonly maxPerSlot: number | null;
  } | null;
  readonly clinicHours: readonly {
    readonly weekday: Weekday;
    readonly opensAtMinute: number;
    readonly closesAtMinute: number;
  }[];
  readonly doctorWorkingHours: readonly {
    readonly weekday: Weekday;
    readonly startAtMinute: number;
    readonly endAtMinute: number;
  }[];
};

/**
 * Everything the slot engine needs except the day's appointments and time off.
 *
 * SIX READS IN ONE ROUND TRIP, through `$transaction` with an array, because the voice tool
 * endpoints have a 400 ms budget at the 95th percentile and six sequential awaits over a
 * network is six times the latency of one. They are all reads, so the transaction is only
 * doing the batching.
 */
export const slotInputs = async (
  db: TenantDb,
  organisationId: string,
  doctorId: string,
  serviceId: string,
): Promise<SlotInputs> => {
  const [organisation, service, doctor, policy, clinicHours, doctorWorkingHours] =
    await db.$transaction([
      db.organisation.findUnique({
        where: { id: organisationId },
        select: { timezone: true, openingHoursCollectedAt: true },
      }),
      db.service.findFirst({
        // Bookable only (D-031): a charge such as medicines is added at the visit, never booked.
        where: { id: serviceId, organisationId, active: true, bookable: true, deletedAt: null },
        select: { id: true, durationMinutes: true, priceMinor: true },
      }),
      db.doctor.findFirst({
        where: { id: doctorId, organisationId, active: true, deletedAt: null },
        select: {
          id: true,
          bufferMinutes: true,
          services: { where: { organisationId, serviceId }, select: { id: true }, take: 1 },
          _count: { select: { services: { where: { organisationId } } } },
        },
      }),
      db.clinicBookingPolicy.findUnique({
        where: { organisationId },
        select: {
          slotGranularityMinutes: true,
          minimumNoticeMinutes: true,
          maximumAdvanceDays: true,
          defaultBufferMinutes: true,
          maxPerSlot: true,
        },
      }),
      db.clinicHours.findMany({
        where: { organisationId },
        select: { weekday: true, opensAtMinute: true, closesAtMinute: true },
      }),
      db.doctorWorkingHours.findMany({
        where: { organisationId, doctorId },
        select: { weekday: true, startAtMinute: true, endAtMinute: true },
      }),
    ]);

  return {
    organisation: {
      timezone: organisation?.timezone ?? 'UTC',
      hoursCollected: organisation?.openingHoursCollectedAt !== null,
    },
    service,
    doctor:
      doctor === null
        ? null
        : {
            id: doctor.id,
            bufferMinutes: doctor.bufferMinutes,
            offersService: doctor._count.services === 0 || doctor.services.length > 0,
          },
    policy,
    clinicHours,
    doctorWorkingHours,
  };
};

/**
 * The slot-holding appointments and the time off that overlap a window.
 *
 * The window is a day widened by the buffer on both sides, so an appointment that ends just
 * before midnight still blocks the first slot of the next morning.
 */
export const dayOccupancy = async (
  db: TenantDb,
  organisationId: string,
  doctorId: string,
  from: Date,
  to: Date,
  excludeAppointmentId?: string,
): Promise<{
  readonly appointments: readonly { readonly startAt: Date; readonly endAt: Date }[];
  readonly timeOff: readonly { readonly startAt: Date; readonly endAt: Date }[];
}> => {
  const [appointments, timeOff] = await db.$transaction([
    db.appointment.findMany({
      where: {
        organisationId,
        doctorId,
        status: { in: ['SCHEDULED', 'CONFIRMED'] },
        startAt: { lt: to },
        endAt: { gt: from },
        ...(excludeAppointmentId === undefined ? {} : { id: { not: excludeAppointmentId } }),
      },
      select: { startAt: true, endAt: true },
      orderBy: { startAt: 'asc' },
    }),
    db.doctorTimeOff.findMany({
      where: { organisationId, doctorId, startAt: { lt: to }, endAt: { gt: from } },
      select: { startAt: true, endAt: true },
      orderBy: { startAt: 'asc' },
    }),
  ]);

  return { appointments, timeOff };
};

/** The patient, doctor and service a booking names, checked in one round trip. */
export const bookingTargets = async (
  db: TenantDb,
  organisationId: string,
  patientId: string,
  doctorId: string,
  serviceId: string,
): Promise<{
  readonly patientExists: boolean;
  readonly doctorExists: boolean;
  readonly service: { readonly durationMinutes: number } | null;
}> => {
  const [patient, doctor, service] = await db.$transaction([
    db.patient.findFirst({
      where: { id: patientId, organisationId, deletedAt: null },
      select: { id: true },
    }),
    db.doctor.findFirst({
      where: { id: doctorId, organisationId, active: true, deletedAt: null },
      select: { id: true },
    }),
    db.service.findFirst({
      where: { id: serviceId, organisationId, active: true, bookable: true, deletedAt: null },
      select: { durationMinutes: true },
    }),
  ]);

  return {
    patientExists: patient !== null,
    doctorExists: doctor !== null,
    service,
  };
};

/** The clinic's time zone, which every date on every screen is rendered in. */
export const organisationTimeZone = async (
  db: TenantDb,
  organisationId: string,
): Promise<string> => {
  const organisation = await db.organisation.findUnique({
    where: { id: organisationId },
    select: { timezone: true },
  });

  if (organisation === null) {
    // Unreachable through a tenant-scoped route, where the organisation is the caller's
    // own. Throwing rather than defaulting, because a wrong zone silently shifts every
    // time on the screen and a missing clinic is a bug, not a state to render.
    throw new Error(`organisation ${organisationId} not found while reading its time zone`);
  }

  return organisation.timezone;
};

/** A booking the agent made that reception has not confirmed, and whose tier may now be known. */
export type PendingAgentFollowUp = {
  readonly id: string;
  readonly doctorId: string;
  readonly startAt: Date;
  readonly serviceId: string;
  readonly angiography: boolean | null;
  readonly durationMinutes: number;
};

/**
 * This patient's agent bookings still awaiting reception, after `after`, booked as a follow-up
 * whose fee depends on the gap since the last visit (client feedback, 2026-12-11). A booking
 * reception confirmed, or one the desk made, is never touched: a person settled those.
 */
export const pendingAgentFollowUps = async (
  db: TenantDb,
  organisationId: string,
  patientId: string,
  after: Date,
): Promise<readonly PendingAgentFollowUp[]> => {
  const rows = await db.appointment.findMany({
    where: {
      organisationId,
      patientId,
      status: 'SCHEDULED',
      source: 'VOICE_AGENT',
      startAt: { gt: after },
      service: { visitRule: 'FOLLOW_UP' },
    },
    select: {
      id: true,
      doctorId: true,
      startAt: true,
      serviceId: true,
      angiography: true,
      service: { select: { durationMinutes: true } },
    },
    orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    take: 20,
  });

  return rows.flatMap(({ service, serviceId, ...row }) =>
    service === null || serviceId === null
      ? []
      : [{ ...row, serviceId, durationMinutes: service.durationMinutes }],
  );
};

/** The clinic's live consultation services, which a follow-up's tier is chosen from. */
export const consultationServices = async (db: TenantDb, organisationId: string) =>
  db.service.findMany({
    where: {
      organisationId,
      active: true,
      bookable: true,
      deletedAt: null,
      visitRule: { not: null },
    },
    select: {
      id: true,
      name: true,
      priceMinor: true,
      priceAtVisit: true,
      advanceMinor: true,
      visitRule: true,
      followUpWithinMonths: true,
      durationMinutes: true,
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: 50,
  });

/** When this patient's latest COMPLETED visit started, or null. */
export const latestCompletedVisit = async (
  db: TenantDb,
  organisationId: string,
  patientId: string,
): Promise<Date | null> => {
  const row = await db.appointment.findFirst({
    where: { organisationId, patientId, status: 'COMPLETED' },
    select: { startAt: true },
    orderBy: [{ startAt: 'desc' }, { id: 'desc' }],
  });

  return row?.startAt ?? null;
};

/**
 * Moves a pending booking onto another service in place, guarded on it still pending: a
 * booking reception confirmed in the meantime is left as they confirmed it. 1 or 0 rows.
 */
export const retierPending = async (
  db: TenantDb,
  organisationId: string,
  appointmentId: string,
  change: { readonly serviceId: string; readonly endAt: Date; readonly priceMinor: number | null },
): Promise<number> => {
  const result = await db.appointment.updateMany({
    where: { id: appointmentId, organisationId, status: 'SCHEDULED', source: 'VOICE_AGENT' },
    data: change,
  });

  return result.count;
};

/**
 * Every patient, in every clinic, with an agent follow-up still awaiting reception. For the
 * one-off catch-up only, run under the platform scope. Ids only.
 */
export const patientsWithPendingAgentFollowUps = async (
  db: TenantDb,
): Promise<readonly { readonly organisationId: string; readonly patientId: string }[]> =>
  db.appointment.findMany({
    where: {
      status: 'SCHEDULED',
      source: 'VOICE_AGENT',
      service: { visitRule: 'FOLLOW_UP' },
    },
    select: { organisationId: true, patientId: true },
    distinct: ['organisationId', 'patientId'],
    take: 10_000,
  });

/**
 * Which of these appointments belong to a caller: a patient on their line, or the patient the
 * call is already linked to, whose number the clinic may have changed since. Ids only.
 */
export const idsOfCaller = async (
  db: TenantDb,
  organisationId: string,
  ids: readonly string[],
  caller: { readonly lines: readonly string[]; readonly patientId: string | null },
): Promise<ReadonlySet<string>> => {
  const rows = await db.appointment.findMany({
    where: {
      organisationId,
      id: { in: [...ids] },
      OR: [
        { patient: { phone: { in: [...caller.lines] } } },
        ...(caller.patientId === null ? [] : [{ patientId: caller.patientId }]),
      ],
    },
    select: { id: true },
  });

  return new Set(rows.map((row) => row.id));
};
