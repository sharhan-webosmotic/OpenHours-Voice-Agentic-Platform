import {
  addDays,
  canTransition,
  clinicDayOf,
  confirmedMoveWindow,
  holdsSlot,
  needsGuardian,
  permissionScope,
  startOfClinicDay,
  weekdayOf,
  withinConfirmedMoveWindow,
  type AgendaRange,
  type AppointmentSource,
  type AppointmentStatus,
  type CancelAppointmentInput,
  type CorrectAppointmentInput,
  type CreateAppointmentInput,
  type EditAppointmentInput,
  type PaymentMode,
  type RescheduleAppointmentInput,
} from '@clinicai/shared';
import {
  ConflictError,
  NotFoundError,
  OutsideConfirmedWindowError,
  SlotUnavailableError,
  ValidationError,
} from '../../common/errors.js';
import { organisationInScope } from '../../common/organisation-scope.js';
import {
  MATCHES_NO_DOCTOR,
  maskPatientFields,
  requirePermission,
  scopeFilter,
  shouldMask,
  type Principal,
} from '../../common/permissions.js';
import { lockDoctorTimeline } from '../../db/advisory-lock.js';
import { withOrganisationScope } from '../../db/principal-scope.js';
import { asSystem, withTenant, type TenantDb } from '../../db/tenant-client.js';
import { record, recordRead } from '../audit/audit.service.js';
import {
  bookableSlots,
  MAXIMUM_ADVANCE_DAYS_CEILING,
  type Slot,
} from '../availability/availability.engine.js';
import { findDoctorIdForUser } from '../patients/patients.repository.js';
import * as callsRepository from '../calls/calls.repository.js';
import * as repository from './appointments.repository.js';
import { consultationFor } from '../../voice/consultation.js';

/**
 * Appointments: booking, rescheduling, cancelling, and the status machine.
 *
 * ─── A LOCK AND A COUNT DECIDE A PLACE, AND WHO IS BOOKING DECIDES THE RULES ─────
 *
 * D-026 (2026-11-30). A doctor may see up to "patients per slot" at once, and the desk may book
 * any time. Two bookings for one doctor arriving together would both count the same free
 * places before either wrote, so every booking and reschedule first takes the doctor's
 * transaction lock (`lockDoctorTimeline`): the second waits for the first, then counts what it
 * wrote. That lock replaced the `appointments_no_overlap` exclusion constraint, which could
 * only ever say "one at a time".
 *
 *   the voice agent  only a time the slot engine offers: on the grid, in the future, inside
 *                    the notice and advance limits, and with a place left in the slot
 *   the desk         any minute, any date past or future, a full slot included: a walk-in
 *                    seen now, or a patient already seen in an emergency
 *
 * ─── WHY THE STATUS CHANGE IS A COMPARE-AND-SET ─────────────────────────────────
 *
 * `changeStatus` names the status it expects to find. Two users acting at once, one
 * cancelling and one completing, both read SCHEDULED; the second write would otherwise
 * overwrite the first and the clinic would have no record that anything was contested. A
 * zero row count becomes a 409 telling the user to look again.
 *
 * ─── SCOPES ─────────────────────────────────────────────────────────────────────
 *
 *   all      CLINIC_OWNER, CLINIC_MANAGER, STAFF
 *   own      DOCTOR: read and write their OWN appointments, enforced as a query filter
 *   masked   platform roles, unreachable today for the reason given in patients.service.ts
 */

/** Hard maximum page size (apps/api/CLAUDE.md). */
export const MAX_PAGE_SIZE = 100;

/** How far either side of a day occupancy is loaded, so a buffer cannot reach past it. */
const OCCUPANCY_MARGIN_MINUTES = 240;

export type AppointmentView = {
  readonly id: string;
  readonly startAt: string;
  readonly endAt: string;
  readonly status: AppointmentStatus;
  readonly source: AppointmentSource;
  readonly patient: {
    readonly id: string;
    readonly fullName: string | null;
    readonly phone: string | null;
  };
  readonly doctor: { readonly id: string; readonly fullName: string };
  readonly service: {
    readonly id: string;
    readonly name: string;
    readonly durationMinutes: number;
  } | null;
  readonly cancelledAt: string | null;
  readonly cancellationReason: string | null;
  readonly rescheduledFromId: string | null;
  /** PHI. Null for a platform role's masked read, as the patient's name is. */
  readonly notes: string | null;
  /**
   * PHI: what the patient was asked when booking (client requirements, 2026-12-10). Whether
   * they will bring a blood report, the names of their other reports, and whether they have
   * had an angiography. Null is not asked, and all three are null when masked.
   */
  readonly bloodReport: boolean | null;
  readonly otherReports: string | null;
  readonly angiography: boolean | null;
  /** PHI: the caller's answer to "is the patient under 18?" (2026-12-15). Null is not asked. */
  readonly minorStated: boolean | null;
  /**
   * A minor's guardian (2026-12-15). `needed` is whether the patient is a minor: by their date
   * of birth on the clinic's own day, or by the caller's answer when there is none. An agent
   * booking for a minor is confirmed only once `consentAt` is set. Null when masked.
   */
  readonly guardian: {
    readonly needed: boolean;
    readonly name: string | null;
    readonly relationship: string | null;
    readonly consentAt: string | null;
  } | null;
  /** The prescription the visit was closed with (D-024). Null until then, and when masked. */
  readonly prescription: {
    readonly id: string;
    readonly issuedAt: string | null;
    readonly contentType: string | null;
  } | null;
  /** The visit's open follow-up. Its note is PHI, so the whole of it is null when masked. */
  readonly followUp: {
    readonly id: string;
    readonly dueAt: string;
    readonly notes: string | null;
  } | null;
  readonly createdAt: string;
  /**
   * The call an AI booking was made on (2026-11-30). Resolved by the list and the detail only,
   * and null for a role that may not read the whole clinic's call history.
   */
  readonly bookingCall?: { readonly id: string; readonly hasRecording: boolean } | null;
  /**
   * What the visit was charged and how it was paid (D-031). Null before it is billed, and for a
   * role that may not read charges.
   */
  readonly billing: AppointmentBilling | null;
  /**
   * The service's price when this was booked, which is what the visit charges for it (D-031).
   * Null when no price was set, or for a booking made before prices were kept.
   */
  readonly bookedPriceMinor: number | null;
  /** ISO UTC. The start it had when confirmed, which bounds a confirmed move (D-036). */
  readonly confirmedStartAt: string | null;
  /** The owner's last correction after the fact (D-046, amended): when, and the reason given. */
  readonly correction: { readonly at: string; readonly reason: string | null } | null;
};

export type AppointmentBilling = {
  readonly totalMinor: number;
  readonly paymentMode: PaymentMode | null;
  readonly charges: readonly {
    readonly id: string;
    readonly serviceId: string;
    readonly name: string;
    readonly amountMinor: number;
  }[];
};

/** The bill, summed here from its lines so the total can never disagree with them. */
const billingOf = (row: repository.AppointmentListRow): AppointmentBilling | null =>
  row.visitCharges.length === 0 && row.paymentMode === null
    ? null
    : {
        totalMinor: row.visitCharges.reduce((sum, charge) => sum + charge.amountMinor, 0),
        paymentMode: row.paymentMode,
        charges: row.visitCharges.map((charge) => ({ ...charge })),
      };

/**
 * Charges are shown only to a role the matrix lets read them (D-031). A doctor's list and
 * detail are already their own patients', which is the scope their row grants.
 */
const billingVisibleTo = (principal: Principal): boolean =>
  permissionScope(principal.role, 'visit_charges', 'read') !== false;

/** The patient's date of birth as a clinic day, which it is stored as. */
const birthDay = (value: Date | null): string | null => value?.toISOString().slice(0, 10) ?? null;

/** Whether this appointment's patient needs a guardian's consent, on the clinic's `today`. */
const guardianNeeded = (row: repository.AppointmentListRow, today: string): boolean =>
  needsGuardian(birthDay(row.patient.dateOfBirth), row.minorStated, today);

const toView = (row: repository.AppointmentListRow, today: string): AppointmentView => ({
  id: row.id,
  startAt: row.startAt.toISOString(),
  endAt: row.endAt.toISOString(),
  status: row.status,
  source: row.source,
  patient: { id: row.patient.id, fullName: row.patient.fullName, phone: row.patient.phone },
  doctor: { id: row.doctor.id, fullName: row.doctor.fullName },
  service: row.service,
  minorStated: row.minorStated,
  guardian: {
    needed: guardianNeeded(row, today),
    name: row.patient.guardianName,
    relationship: row.patient.guardianRelationship,
    consentAt: row.patient.guardianConsentAt?.toISOString() ?? null,
  },
  cancelledAt: row.cancelledAt?.toISOString() ?? null,
  cancellationReason: row.cancellationReason,
  rescheduledFromId: row.rescheduledFromId,
  notes: row.notes,
  bloodReport: row.bloodReport,
  otherReports: row.otherReports,
  angiography: row.angiography,
  prescription:
    row.prescriptions[0] === undefined
      ? null
      : {
          id: row.prescriptions[0].id,
          issuedAt: row.prescriptions[0].issuedAt?.toISOString() ?? null,
          contentType: row.prescriptions[0].fileContentType,
        },
  followUp:
    row.followUps[0] === undefined
      ? null
      : {
          id: row.followUps[0].id,
          dueAt: row.followUps[0].dueAt.toISOString(),
          notes: row.followUps[0].notes,
        },
  createdAt: row.createdAt.toISOString(),
  billing: billingOf(row),
  bookedPriceMinor: row.priceMinor,
  confirmedStartAt: row.confirmedStartAt?.toISOString() ?? null,
  correction:
    row.correctedAt === null
      ? null
      : { at: row.correctedAt.toISOString(), reason: row.correctionReason },
});

/**
 * Masks the patient's identifying fields inside an appointment view.
 *
 * `maskPatientFields` works on a flat record, and the patient is nested here, so the nested
 * object is masked and put back rather than the whole view being passed in: calling it on
 * the outer object would silently mask nothing, which is the quiet kind of failure.
 */
const maskView = (view: AppointmentView): AppointmentView => ({
  ...view,
  patient: maskPatientFields(view.patient),
  /**
   * The note too. It is free text a receptionist typed about a patient, which is as
   * identifying as their name and often more so, and the masked read exists so that support
   * can see the shape of a clinic's day without seeing who is in it.
   */
  notes: null,
  // Health facts about the patient, as identifying as the note (2026-12-10).
  bloodReport: null,
  otherReports: null,
  angiography: null,
  // Whether the patient is a minor, and who their guardian is (2026-12-15).
  minorStated: null,
  guardian: null,
  // Clinical records: a platform role has no grant to prescriptions or follow-ups at all.
  prescription: null,
  followUp: null,
  billing: null,
  // When stays, so support sees a visit was corrected. Why is free text about it: masked.
  correction: view.correction === null ? null : { at: view.correction.at, reason: null },
});

/** How long after a call's end a booking still counts as made on it: the webhook can lag. */
const BOOKING_CALL_GRACE_MS = 5 * 60_000;
/** A call with no end recorded is taken to have run at most this long. */
const OPEN_CALL_MS = 60 * 60_000;

/**
 * Each AI booking's call, matched by the caller's line and the moment it was booked
 * (2026-11-30): the incoming call from the patient's number that was running when the booking
 * was written. The call log holds no appointment id for these, because the agent's tools are
 * not told which call they are on.
 *
 * Only for a role that reads the whole clinic's call history; anyone else gets null, so a
 * doctor or a support role learns nothing about calls from an appointment. Hearing the
 * recording is a separate permission, checked when its link is minted.
 */
const withBookingCalls = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  views: readonly AppointmentView[],
): Promise<AppointmentView[]> => {
  const none = views.map((view) => ({ ...view, bookingCall: null }));

  if (permissionScope(principal.role, 'call_history', 'read') !== 'all') {
    return none;
  }

  const candidates = views.filter(
    (view) => view.source === 'VOICE_AGENT' && view.patient.phone !== null,
  );

  if (candidates.length === 0) {
    return none;
  }

  const bookedAt = candidates.map((view) => Date.parse(view.createdAt));
  const calls = await callsRepository.callsFromLinesBetween(
    db,
    organisationId,
    [...new Set(candidates.map((view) => view.patient.phone ?? ''))],
    new Date(Math.min(...bookedAt) - OPEN_CALL_MS),
    new Date(Math.max(...bookedAt)),
  );

  return views.map((view) => {
    if (view.source !== 'VOICE_AGENT' || view.patient.phone === null) {
      return { ...view, bookingCall: null };
    }

    const at = Date.parse(view.createdAt);
    const match = calls
      .filter((call) => {
        if (call.fromE164 !== view.patient.phone || call.startedAt === null) {
          return false;
        }
        const start = call.startedAt.getTime();
        const end = (call.endedAt?.getTime() ?? start + OPEN_CALL_MS) + BOOKING_CALL_GRACE_MS;
        return start <= at && at <= end;
      })
      .at(-1);

    return {
      ...view,
      bookingCall: match === undefined ? null : { id: match.id, hasRecording: match.hasRecording },
    };
  });
};

export const doctorScope = async (
  db: TenantDb,
  organisationId: string,
  principal: Principal,
  scope: ReturnType<typeof requirePermission>,
): Promise<string | undefined> => {
  const filter = scopeFilter(scope, principal);

  if (filter.kind !== 'own-doctor') {
    return undefined;
  }

  // Fail closed: a DOCTOR login with no linked doctor row sees nothing. An impossible id
  // is used rather than dropping the filter, because dropping it would widen the narrowest
  // scope in the matrix to the whole clinic.
  return (await findDoctorIdForUser(db, organisationId, filter.doctorUserId)) ?? MATCHES_NO_DOCTOR;
};

/**
 * `| undefined` is spelled out on every optional member because the project compiles with
 * `exactOptionalPropertyTypes`, and this is a PARSED QUERY STRING: zod hands back an absent
 * optional field as a present key holding `undefined`.
 */
export type ListQuery = {
  /** Free text over the patient's name or number. See the repository for why not the service. */
  readonly q?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly status?: readonly AppointmentStatus[] | undefined;
  readonly doctorId?: string | undefined;
  readonly patientId?: string | undefined;
  readonly bookedBy?: 'AI' | undefined;
  readonly createdFrom?: string | undefined;
  readonly createdTo?: string | undefined;
  readonly source?: 'VOICE_AGENT' | 'DASHBOARD' | undefined;
  readonly sort?: 'start_asc' | 'start_desc' | 'created_desc' | undefined;
  readonly cursor?: string | undefined;
  readonly limit: number;
};

const listWithin = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  query: ListQuery,
): Promise<{ readonly items: readonly AppointmentView[]; readonly nextCursor: string | null }> => {
  const scope = requirePermission('appointments', 'read', principal, 'appointments:read');
  const ownDoctorId = await doctorScope(db, organisationId, principal, scope);

  if (ownDoctorId !== undefined && query.doctorId !== undefined && query.doctorId !== ownDoctorId) {
    // A doctor asking for another doctor's list gets an empty page rather than a 403: the
    // refusal would confirm that the other doctor exists.
    return { items: [], nextCursor: null };
  }

  const rows = await repository.list(db, {
    organisationId,
    ...(query.q === undefined ? {} : { search: query.q }),
    ...(query.from === undefined ? {} : { from: new Date(query.from) }),
    ...(query.to === undefined ? {} : { to: new Date(query.to) }),
    ...(query.status === undefined ? {} : { status: query.status }),
    ...((ownDoctorId ?? query.doctorId)
      ? { doctorId: ownDoctorId ?? (query.doctorId as string) }
      : {}),
    ...(query.patientId === undefined ? {} : { patientId: query.patientId }),
    ...(query.bookedBy === 'AI' ? { bookedByAi: true } : {}),
    ...(query.createdFrom === undefined ? {} : { createdFrom: new Date(query.createdFrom) }),
    ...(query.createdTo === undefined ? {} : { createdTo: new Date(query.createdTo) }),
    ...(query.source === undefined ? {} : { source: query.source }),
    ...(query.sort === undefined ? {} : { sort: query.sort }),
    ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    take: query.limit + 1,
  });

  const page = rows.slice(0, query.limit);
  const masked = shouldMask(scope, false);
  const today = clinicDayOf(new Date(), await repository.organisationTimeZone(db, organisationId));

  await recordRead(db, 'appointment', undefined, {
    count: page.length,
    // WHETHER a search ran, never what was typed: a search term is a patient's name.
    searched: query.q !== undefined,
  });

  return {
    items: await withBookingCalls(
      db,
      principal,
      organisationId,
      page.map((row) => {
        const view = masked ? maskView(toView(row, today)) : toView(row, today);
        return billingVisibleTo(principal) ? view : { ...view, billing: null };
      }),
    ),
    nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
  };
};

const getWithin = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  appointmentId: string,
): Promise<AppointmentView> => {
  const scope = requirePermission('appointments', 'read', principal, 'appointments:read');
  const ownDoctorId = await doctorScope(db, organisationId, principal, scope);

  const row = await repository.findById(db, organisationId, appointmentId);

  if (row === null || (ownDoctorId !== undefined && row.doctorId !== ownDoctorId)) {
    throw new NotFoundError(
      `appointment ${appointmentId} not reachable`,
      'That appointment was not found.',
    );
  }

  await recordRead(db, 'appointment', appointmentId);

  const today = clinicDayOf(new Date(), await repository.organisationTimeZone(db, organisationId));
  const full = toView(row, today);
  const view = billingVisibleTo(principal) ? full : { ...full, billing: null };
  const [withCall] = await withBookingCalls(db, principal, organisationId, [
    shouldMask(scope, false) ? maskView(view) : view,
  ]);

  return withCall ?? view;
};

/** Checks the doctor and service before offering a slot or placing a booking. */
const loadBookingInputs = async (
  db: TenantDb,
  organisationId: string,
  { doctorId, serviceId }: { readonly doctorId: string; readonly serviceId: string },
) => {
  const inputs = await repository.slotInputs(db, organisationId, doctorId, serviceId);
  const { doctor, service } = inputs;
  if (service === null) {
    throw new NotFoundError(`service ${serviceId} not reachable`, 'That service was not found.');
  }
  if (doctor === null) {
    throw new NotFoundError(`doctor ${doctorId} not reachable`, 'That doctor was not found.');
  }
  if (!doctor.offersService) {
    throw new SlotUnavailableError(
      `doctor ${doctorId} does not offer service ${serviceId}`,
      'This doctor does not offer that service. Choose another doctor or service.',
    );
  }
  return { ...inputs, doctor, service };
};

/**
 * Checks a proposed time against the engine, and says why not when it is refused.
 *
 * Shared by booking and rescheduling so the two cannot diverge: a reschedule that skipped
 * this would be a booking with none of the rules applied.
 */
const assertSlotIsOfferable = async (
  db: TenantDb,
  organisationId: string,
  input: {
    readonly doctorId: string;
    readonly serviceId: string;
    readonly startAt: Date;
    readonly excludeAppointmentId?: string;
    readonly now: Date;
  },
): Promise<{
  readonly endAt: Date;
  readonly timeZone: string;
  readonly priceMinor: number | null;
}> => {
  const inputs = await loadBookingInputs(db, organisationId, input);

  const timeZone = inputs.organisation.timezone;
  const day = clinicDayOf(input.startAt, timeZone);
  const dayStart = startOfClinicDay(day, timeZone);

  const occupancy = await repository.dayOccupancy(
    db,
    organisationId,
    input.doctorId,
    new Date(dayStart.getTime() - OCCUPANCY_MARGIN_MINUTES * 60_000),
    new Date(
      startOfClinicDay(addDays(day, 1), timeZone).getTime() + OCCUPANCY_MARGIN_MINUTES * 60_000,
    ),
    input.excludeAppointmentId,
  );

  const result = bookableSlots({
    day,
    timeZone,
    now: input.now,
    serviceDurationMinutes: inputs.service.durationMinutes,
    policy: inputs.policy ?? {
      slotGranularityMinutes: null,
      minimumNoticeMinutes: null,
      maximumAdvanceDays: null,
      defaultBufferMinutes: null,
      maxPerSlot: null,
    },
    doctorBufferMinutes: inputs.doctor.bufferMinutes,
    hoursCollected: inputs.organisation.hoursCollected,
    clinicHours: inputs.clinicHours.map((row) => ({
      weekday: row.weekday,
      startAtMinute: row.opensAtMinute,
      endAtMinute: row.closesAtMinute,
    })),
    doctorWorkingHours: inputs.doctorWorkingHours,
    timeOff: occupancy.timeOff,
    appointments: occupancy.appointments,
  });

  const offered = result.slots.find((slot) => slot.startAt.getTime() === input.startAt.getTime());

  if (offered === undefined) {
    /**
     * The refusal names the RULE, not the data.
     *
     * The voice agent reads this to a caller, so "that time is outside the clinic's opening
     * hours" is useful and "validation failed" is not. None of these messages contains
     * anything about a patient, which is what lets them be spoken and logged.
     */
    throw new SlotUnavailableError(
      `slot ${input.startAt.toISOString()} is not offerable for doctor ${input.doctorId}`,
      SLOT_REFUSALS[result.reason ?? 'FULLY_BOOKED'],
    );
  }

  // The price is read in the same round trip as the duration, so the one booked is the one
  // the slot was offered at.
  return { endAt: offered.endAt, timeZone, priceMinor: inputs.service.priceMinor };
};

/**
 * Where the desk places an appointment (D-026): any minute, past or future, over a full slot.
 * The doctor and the service must still be the clinic's, and the date must not be further ahead
 * than anything may be booked.
 */
const placeByDesk = async (
  db: TenantDb,
  organisationId: string,
  input: {
    readonly doctorId: string;
    readonly serviceId: string;
    readonly startAt: Date;
    readonly now: Date;
  },
): Promise<{ readonly endAt: Date; readonly priceMinor: number | null }> => {
  const inputs = await loadBookingInputs(db, organisationId, input);

  const latest = input.now.getTime() + MAXIMUM_ADVANCE_DAYS_CEILING * 24 * 60 * 60_000;

  if (input.startAt.getTime() > latest) {
    throw new SlotUnavailableError(
      `desk booking at ${input.startAt.toISOString()} is beyond the ceiling`,
      SLOT_REFUSALS.BEYOND_MAXIMUM_ADVANCE ?? 'That date is too far ahead.',
    );
  }

  return {
    endAt: new Date(input.startAt.getTime() + inputs.service.durationMinutes * 60_000),
    priceMinor: inputs.service.priceMinor,
  };
};

/**
 * Locks the doctor, then places the appointment by the rules of whoever is booking (D-026).
 *
 * The lock comes FIRST, before anything is read, so the count the slot engine makes is of
 * every booking already committed for this doctor and of none still in flight.
 */
const placeAppointment = async (
  db: TenantDb,
  organisationId: string,
  input: {
    readonly by: 'DESK' | 'AGENT';
    readonly doctorId: string;
    readonly serviceId: string;
    readonly startAt: Date;
    readonly excludeAppointmentId?: string;
    readonly now: Date;
  },
): Promise<{ readonly endAt: Date; readonly priceMinor: number | null }> => {
  await lockDoctorTimeline(db, organisationId, input.doctorId);

  return input.by === 'DESK'
    ? placeByDesk(db, organisationId, input)
    : assertSlotIsOfferable(db, organisationId, input);
};

const SLOT_REFUSALS: Readonly<Record<string, string>> = {
  HOURS_NOT_COLLECTED: "This clinic's opening hours have not been recorded yet.",
  DAY_IN_THE_PAST: 'That date has already passed.',
  BEYOND_MAXIMUM_ADVANCE: 'That date is further ahead than this clinic takes bookings.',
  CLINIC_CLOSED: 'The clinic is closed that day.',
  DOCTOR_NOT_WORKING: 'The doctor is not available that day.',
  FULLY_BOOKED: 'That time is no longer available.',
};

export type BookingResult = {
  readonly appointmentId: string;
  readonly startAt: string;
  readonly endAt: string;
  /** True when an `Idempotency-Key` replay returned the original booking. */
  readonly replayed: boolean;
};

/**
 * Books inside a transaction the caller already holds.
 *
 * Exported for the voice agent's booking of a NEW caller, whose patient record must be created
 * in the same transaction so that a refused booking takes the record with it (Feature 3
 * review, I4). A refused time throws, which aborts the whole transaction, so nothing written
 * before it in that transaction survives.
 */
export const bookWithin = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  input: CreateAppointmentInput,
  options: {
    readonly source: AppointmentSource;
    readonly idempotencyKey?: string | undefined;
    readonly now?: Date | undefined;
    /**
     * The caller's answer to "is the patient under 18?" (2026-12-15). Only the voice agent asks
     * it: the desk enters a date of birth, so it is an option here and not in the API body.
     */
    readonly minorStated?: boolean | undefined;
  },
): Promise<BookingResult> => {
  requirePermission('appointments', 'write', principal);

  const now = options.now ?? new Date();

  /**
   * A replay returns the original result rather than booking again (root CLAUDE.md rule 8).
   *
   * Checked before anything else, because the whole point is that a retried request costs
   * nothing and changes nothing. The unique index on `(organisation_id, idempotency_key)` is
   * what makes it safe when two retries arrive together: this read can miss, and the insert
   * then collides, which is handled below.
   */
  if (options.idempotencyKey !== undefined) {
    const existing = await repository.findByIdempotencyKey(
      db,
      organisationId,
      options.idempotencyKey,
    );

    if (existing !== null) {
      return {
        appointmentId: existing.id,
        startAt: existing.startAt.toISOString(),
        endAt: existing.endAt.toISOString(),
        replayed: true,
      };
    }
  }

  const startAt = new Date(input.startAt);
  const targets = await repository.bookingTargets(
    db,
    organisationId,
    input.patientId,
    input.doctorId,
    input.serviceId,
  );

  if (!targets.patientExists) {
    throw new NotFoundError(
      `patient ${input.patientId} not reachable`,
      'That patient was not found.',
    );
  }

  const { endAt, priceMinor } = await placeAppointment(db, organisationId, {
    by: options.source === 'DASHBOARD' ? 'DESK' : 'AGENT',
    doctorId: input.doctorId,
    serviceId: input.serviceId,
    startAt,
    now,
  });

  const appointmentId = await repository.create(db, organisationId, {
    patientId: input.patientId,
    doctorId: input.doctorId,
    serviceId: input.serviceId,
    startAt,
    endAt,
    /**
     * THE DESK'S BOOKINGS ARE CONFIRMED AS THEY ARE MADE (D-027, 2026-11-30). Staff book with
     * the patient on the phone or at the counter, so the booking is agreed already. Only the
     * voice agent's bookings wait for the desk to confirm them, which is what "Awaiting
     * confirmation" on the overview counts.
     */
    status: options.source === 'DASHBOARD' ? 'CONFIRMED' : 'SCHEDULED',
    // Confirmed as it is made, so this is the time a later move is bounded by (D-036).
    confirmedStartAt: options.source === 'DASHBOARD' ? startAt : null,
    source: options.source,
    ...(options.idempotencyKey === undefined ? {} : { idempotencyKey: options.idempotencyKey }),
    notes: input.notes ?? null,
    bloodReport: input.bloodReport ?? null,
    otherReports: input.otherReports ?? null,
    angiography: input.angiography ?? null,
    minorStated: options.minorStated ?? null,
    priceMinor,
  });

  await record(db, {
    action: 'appointment.created',
    entityType: 'appointment',
    entityId: appointmentId,
    // WHETHER a note was written, never the note: it is patient data (rule 5).
    metadata: {
      source: options.source,
      doctorId: input.doctorId,
      hasNotes: (input.notes ?? null) !== null,
      // Whether the booking questions were answered, never the answers (rule 5).
      hasBookingAnswers:
        (input.bloodReport ?? null) !== null ||
        (input.otherReports ?? null) !== null ||
        (input.angiography ?? null) !== null ||
        (options.minorStated ?? null) !== null,
    },
  });

  return {
    appointmentId,
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    replayed: false,
  };
};

const MOVE_DAY = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

/**
 * A CONFIRMED appointment moves to any day from today up to the seventh day after the day it
 * was confirmed for (client requirements, 2026-12-10, widened 2026-12-11, D-036). The desk and
 * the agent alike: the clinic holds the confirmed slot for the patient, and the window is how
 * long it holds it.
 *
 * A booking still awaiting confirmation has no window, so the agent's own bookings move freely
 * until reception confirms them. The refusal names the last day, so the desk sees it and the
 * agent can say it.
 */
const refuseOutsideConfirmedWindow = async (
  db: TenantDb,
  organisationId: string,
  existing: repository.AppointmentRow,
  startAt: Date,
  now: Date,
): Promise<void> => {
  if (existing.status !== 'CONFIRMED') {
    return;
  }

  const timeZone = await repository.organisationTimeZone(db, organisationId);
  const window = confirmedMoveWindow(existing.confirmedStartAt ?? existing.startAt, timeZone, now);

  if (!withinConfirmedMoveWindow(window, startAt, timeZone)) {
    const lastDay = MOVE_DAY.format(new Date(`${window.lastDay}T00:00:00.000Z`));
    throw new OutsideConfirmedWindowError(
      `appointment ${existing.id} moved outside its confirmed window`,
      `A confirmed appointment can be moved to any day from today up to ${lastDay}.`,
      [{ field: 'body.startAt', message: `choose a day from today up to ${lastDay}` }],
      lastDay,
    );
  }
};

const rescheduleWithin = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  appointmentId: string,
  input: RescheduleAppointmentInput,
  now: Date = new Date(),
  actorSource?: AppointmentSource,
  /** An edit's new note and booking answers, written on the new row (D-046). */
  details: repository.BookingDetails = {},
): Promise<BookingResult> => {
  const scope = requirePermission('appointments', 'write', principal);
  const ownDoctorId = await doctorScope(db, organisationId, principal, scope);

  const existing = await repository.findById(db, organisationId, appointmentId);

  if (existing === null || (ownDoctorId !== undefined && existing.doctorId !== ownDoctorId)) {
    throw new NotFoundError(
      `appointment ${appointmentId} not reachable`,
      'That appointment was not found.',
    );
  }

  if (!holdsSlot(existing.status)) {
    throw new ConflictError(
      `appointment ${appointmentId} is ${existing.status} and cannot be rescheduled`,
      'That appointment is no longer active, so it cannot be moved.',
    );
  }

  const doctorId = input.doctorId ?? existing.doctorId;
  const serviceId = input.serviceId ?? existing.serviceId;

  if (serviceId === null) {
    throw new ValidationError(
      `appointment ${appointmentId} has no service and none was supplied`,
      'Choose a service for this appointment.',
    );
  }

  const startAt = new Date(input.startAt);

  await refuseOutsideConfirmedWindow(db, organisationId, existing, startAt, now);

  const offerable = await placeAppointment(db, organisationId, {
    // The voice agent names itself; every other mover is the desk (D-026).
    by: actorSource === 'VOICE_AGENT' ? 'AGENT' : 'DESK',
    doctorId,
    serviceId,
    startAt,
    // The appointment being moved must not block its own new time, which it would if the
    // new time overlaps the old one: moving 09:00 to 09:15 is a legitimate reschedule.
    excludeAppointmentId: appointmentId,
    now,
  });

  /**
   * A RESCHEDULE IS A NEW ROW, NOT AN UPDATE, and `rescheduledFromId` links them.
   *
   * The clinic's history has to show that an appointment moved and where it moved from: a
   * patient who says "but I rebooked" is asking a question an updated row cannot answer.
   * The old row is cancelled rather than deleted for the same reason.
   *
   * Both writes are in one transaction, so there is never a moment with two live rows for
   * one slot, nor one with neither.
   */
  const newId = await db.$transaction(async (tx) => {
    const cancelled = await repository.changeStatus(
      tx,
      organisationId,
      appointmentId,
      existing.status,
      'CANCELLED',
      {
        cancelledAt: now,
        reason: input.reason ?? 'Rescheduled',
      },
    );

    if (cancelled === 0) {
      throw new ConflictError(
        `appointment ${appointmentId} changed status during the reschedule`,
        'That appointment was changed by someone else. Reload and try again.',
      );
    }

    return repository.create(tx, organisationId, {
      patientId: existing.patientId,
      doctorId,
      serviceId,
      startAt,
      endAt: offerable.endAt,
      status: existing.status,
      source: existing.source,
      rescheduledFromId: appointmentId,
      /**
       * The note travels with the appointment. A reschedule makes a NEW row, and a note
       * that stayed on the cancelled one would vanish from every screen that shows the
       * appointment, lost without anybody deleting it.
       */
      notes: details.notes === undefined ? existing.notes : details.notes,
      // The booking answers travel with it too, for the same reason (2026-12-10), unless an
      // edit is changing them in the same step (D-046).
      bloodReport: details.bloodReport === undefined ? existing.bloodReport : details.bloodReport,
      otherReports:
        details.otherReports === undefined ? existing.otherReports : details.otherReports,
      angiography: details.angiography === undefined ? existing.angiography : details.angiography,
      /**
       * A move keeps the price it was booked at: it is the same visit at another time. A
       * change of SERVICE is a different visit, so it takes that service's price now.
       */
      priceMinor: serviceId === existing.serviceId ? existing.priceMinor : offerable.priceMinor,
      /**
       * The confirmed time travels with the appointment, so a second move is bounded by the
       * first confirmation and a booking cannot be walked out a week at a time (D-036).
       */
      confirmedStartAt:
        existing.status === 'CONFIRMED'
          ? (existing.confirmedStartAt ?? existing.startAt)
          : existing.confirmedStartAt,
    });
  });

  await record(db, {
    action: 'appointment.rescheduled',
    entityType: 'appointment',
    entityId: newId,
    /**
     * `actorSource` is how a voice-initiated move names its actor.
     *
     * `audit_logs.actor_role` is the database's six-value `role` enum, so the voice
     * agent cannot be written there, and a row with no actor at all would leave a
     * regulated trail unable to answer who moved an appointment. The appointment's own
     * `source` column is not the answer either: a reschedule inherits the source of the
     * booking it replaces, which is correct and says nothing about who moved it.
     */
    metadata: {
      from: appointmentId,
      doctorId,
      ...(actorSource === undefined ? {} : { actorSource }),
    },
  });

  return {
    appointmentId: newId,
    startAt: startAt.toISOString(),
    endAt: offerable.endAt.toISOString(),
    replayed: false,
  };
};

// ─── Editing an upcoming appointment (D-046) ────────────────────────────────────

export type EditResult = {
  /** The appointment as it now is. A new id when the edit moved it, as a reschedule does. */
  readonly appointmentId: string;
  readonly moved: boolean;
};

const DETAIL_FIELDS = ['notes', 'bloodReport', 'otherReports', 'angiography'] as const;

/**
 * Edits an upcoming appointment: its note and booking answers in place, and its time, doctor or
 * service as a reschedule (D-046).
 *
 * A MOVE STAYS A MOVE. A new time, doctor or service goes through `rescheduleWithin`, so it meets
 * every rule a reschedule meets (a free slot, patients per slot, the confirmed window of D-036)
 * and keeps a reschedule's history: a new row linked to the cancelled one. The edited note and
 * answers are written on that new row in the same transaction, so a move and a detail change
 * never land half done.
 *
 * Only an upcoming appointment is edited here. A completed or not-visited one is a record of
 * what happened, and its correction is a separate, owner-only operation.
 *
 * The audit row names the fields that changed and never their values (root CLAUDE.md rule 5).
 * The values are in the change history, which only the owner reads (D-041).
 */
const editWithin = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  appointmentId: string,
  input: EditAppointmentInput,
  now: Date = new Date(),
): Promise<EditResult> => {
  const scope = requirePermission('appointments', 'write', principal);
  const ownDoctorId = await doctorScope(db, organisationId, principal, scope);

  const existing = await repository.findById(db, organisationId, appointmentId);

  if (existing === null || (ownDoctorId !== undefined && existing.doctorId !== ownDoctorId)) {
    throw new NotFoundError(
      `appointment ${appointmentId} not reachable`,
      'That appointment was not found.',
    );
  }

  if (!holdsSlot(existing.status)) {
    throw new ConflictError(
      `appointment ${appointmentId} is ${existing.status} and cannot be edited`,
      'Only an upcoming appointment can be edited here.',
    );
  }

  const details: repository.BookingDetails = {
    notes: input.notes,
    bloodReport: input.bloodReport,
    otherReports: input.otherReports,
    angiography: input.angiography,
  };
  const changedDetails = DETAIL_FIELDS.filter(
    (field) => details[field] !== undefined && details[field] !== existing[field],
  );

  const startAt = input.startAt === undefined ? existing.startAt : new Date(input.startAt);
  const changedMove = [
    ...(startAt.getTime() === existing.startAt.getTime() ? [] : ['startAt']),
    ...(input.doctorId === undefined || input.doctorId === existing.doctorId ? [] : ['doctorId']),
    ...(input.serviceId === undefined || input.serviceId === existing.serviceId
      ? []
      : ['serviceId']),
  ];

  if (changedMove.length > 0) {
    const moved = await rescheduleWithin(
      db,
      principal,
      organisationId,
      appointmentId,
      {
        startAt: startAt.toISOString(),
        ...(input.doctorId === undefined ? {} : { doctorId: input.doctorId }),
        ...(input.serviceId === undefined ? {} : { serviceId: input.serviceId }),
        reason: input.reason ?? 'Rescheduled',
      },
      now,
      undefined,
      details,
    );

    await record(db, {
      action: 'appointment.edited',
      entityType: 'appointment',
      entityId: moved.appointmentId,
      metadata: { from: appointmentId, fields: [...changedMove, ...changedDetails] },
    });

    return { appointmentId: moved.appointmentId, moved: true };
  }

  // Nothing differs from what is stored: answered as done, with nothing written or audited.
  if (changedDetails.length === 0) {
    return { appointmentId, moved: false };
  }

  const changed = await repository.updateDetails(
    db,
    organisationId,
    appointmentId,
    existing.status,
    details,
  );

  if (changed === 0) {
    throw new ConflictError(
      `appointment ${appointmentId} changed status during the edit`,
      'That appointment was changed by someone else. Reload and try again.',
    );
  }

  await record(db, {
    action: 'appointment.edited',
    entityType: 'appointment',
    entityId: appointmentId,
    metadata: { fields: changedDetails },
  });

  return { appointmentId, moved: false };
};

// ─── The owner's correction after the fact (D-046, amended) ─────────────────────

/**
 * The owner corrects an appointment after the fact: a completed or not-visited visit's time,
 * doctor, service, note and answers, and the patient of any appointment that is not cancelled.
 *
 * IN PLACE, NOT A NEW ROW, and with no slot or window rules. A visit that happened has no free
 * time to find: the correction says when it really was, with whom, for what. Its bill stays as
 * charged and is corrected on its own (D-031), so a new service changes no money.
 *
 * AN UPCOMING APPOINTMENT IS NOT MOVED HERE. Its time, doctor and service go through Edit, which
 * keeps the slot rules; only its patient and details are corrected here.
 *
 * WHAT IT REWRITES IS KEPT: the change history holds every value before and after (D-041), and
 * the reason, when one is given, is stored on the appointment. The audit row names the fields, never the values or
 * the reason (root CLAUDE.md rule 5).
 */
const correctWithin = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  appointmentId: string,
  input: CorrectAppointmentInput,
  now: Date = new Date(),
): Promise<{ readonly appointmentId: string }> => {
  requirePermission('appointment_corrections', 'write', principal);

  const existing = await repository.findById(db, organisationId, appointmentId);

  if (existing === null) {
    throw new NotFoundError(
      `appointment ${appointmentId} not reachable`,
      'That appointment was not found.',
    );
  }

  if (existing.status === 'CANCELLED') {
    throw new ConflictError(
      `appointment ${appointmentId} is CANCELLED and cannot be corrected`,
      'A cancelled appointment cannot be corrected. Book a new one instead.',
    );
  }

  const startAt = input.startAt === undefined ? existing.startAt : new Date(input.startAt);
  const moves =
    startAt.getTime() !== existing.startAt.getTime() ||
    (input.doctorId !== undefined && input.doctorId !== existing.doctorId) ||
    (input.serviceId !== undefined && input.serviceId !== existing.serviceId);

  if (moves && holdsSlot(existing.status)) {
    throw new ValidationError(
      `appointment ${appointmentId} is upcoming; a move is an edit`,
      'An upcoming appointment is moved with Edit, which checks the free times.',
    );
  }

  const targets = await repository.correctionTargets(db, organisationId, {
    patientId: input.patientId,
    doctorId: input.doctorId,
    serviceId: input.serviceId,
  });

  if (input.patientId !== undefined && !targets.patientExists) {
    throw new ValidationError(
      `patient ${input.patientId} not in clinic`,
      'That patient was not found.',
      [{ field: 'body.patientId', message: 'not a patient of this clinic' }],
    );
  }
  if (input.doctorId !== undefined && !targets.doctorExists) {
    throw new ValidationError(
      `doctor ${input.doctorId} not in clinic`,
      'That doctor was not found.',
      [{ field: 'body.doctorId', message: 'not a doctor of this clinic' }],
    );
  }
  if (input.serviceId !== undefined && targets.service === null) {
    throw new ValidationError(
      `service ${input.serviceId} not in clinic`,
      'That service was not found.',
      [{ field: 'body.serviceId', message: 'not a service of this clinic' }],
    );
  }

  // The visit keeps its length, unless the service changed, which brings its own.
  const lengthMs =
    input.serviceId !== undefined &&
    input.serviceId !== existing.serviceId &&
    targets.service !== null
      ? targets.service.durationMinutes * 60_000
      : existing.endAt.getTime() - existing.startAt.getTime();
  const endAt = new Date(startAt.getTime() + lengthMs);

  const differs = <T>(next: T | undefined, current: T): next is T =>
    next !== undefined && next !== current;

  const fields = [
    ...(startAt.getTime() === existing.startAt.getTime() ? [] : ['startAt']),
    ...(differs(input.doctorId, existing.doctorId) ? ['doctorId'] : []),
    ...(differs(input.serviceId, existing.serviceId) ? ['serviceId'] : []),
    ...(differs(input.patientId, existing.patientId) ? ['patientId'] : []),
    ...DETAIL_FIELDS.filter((field) => differs(input[field], existing[field])),
  ];

  // Nothing differs from what is stored: nothing is written, audited or marked as corrected.
  if (fields.length === 0) {
    return { appointmentId };
  }

  const changed = await repository.applyCorrection(
    db,
    organisationId,
    appointmentId,
    existing.status,
    {
      ...(fields.includes('startAt') || fields.includes('serviceId') ? { startAt, endAt } : {}),
      ...(fields.includes('doctorId') ? { doctorId: input.doctorId } : {}),
      ...(fields.includes('serviceId') ? { serviceId: input.serviceId } : {}),
      ...(fields.includes('patientId') ? { patientId: input.patientId } : {}),
      notes: input.notes,
      bloodReport: input.bloodReport,
      otherReports: input.otherReports,
      angiography: input.angiography,
      correctedAt: now,
      correctionReason: input.reason ?? null,
    },
  );

  if (changed === 0) {
    throw new ConflictError(
      `appointment ${appointmentId} changed status during the correction`,
      'That appointment was changed by someone else. Reload and try again.',
    );
  }

  await record(db, {
    action: 'appointment.corrected',
    entityType: 'appointment',
    entityId: appointmentId,
    metadata: { status: existing.status, fields },
  });

  return { appointmentId };
};

const cancelWithin = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  appointmentId: string,
  input: CancelAppointmentInput,
  now: Date = new Date(),
  actorSource?: AppointmentSource,
): Promise<void> => {
  const scope = requirePermission('appointments', 'write', principal);
  const ownDoctorId = await doctorScope(db, organisationId, principal, scope);

  const existing = await repository.findById(db, organisationId, appointmentId);

  if (existing === null || (ownDoctorId !== undefined && existing.doctorId !== ownDoctorId)) {
    throw new NotFoundError(
      `appointment ${appointmentId} not reachable`,
      'That appointment was not found.',
    );
  }

  if (!canTransition(existing.status, 'CANCELLED')) {
    throw new ConflictError(
      `appointment ${appointmentId} cannot move from ${existing.status} to CANCELLED`,
      `An appointment that is already ${existing.status.toLowerCase().replace('_', ' ')} cannot be cancelled.`,
    );
  }

  const changed = await repository.changeStatus(
    db,
    organisationId,
    appointmentId,
    existing.status,
    'CANCELLED',
    { cancelledAt: now, reason: input.reason },
  );

  if (changed === 0) {
    throw new ConflictError(
      `appointment ${appointmentId} changed status concurrently`,
      'That appointment was changed by someone else. Reload and try again.',
    );
  }

  await record(db, {
    action: 'appointment.cancelled',
    entityType: 'appointment',
    entityId: appointmentId,
    // See the note on the reschedule audit row for why the actor is in metadata.
    metadata: {
      from: existing.status,
      hasReason: input.reason !== null,
      ...(actorSource === undefined ? {} : { actorSource }),
    },
  });
};

export const changeStatusWithin = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  appointmentId: string,
  to: AppointmentStatus,
  now: Date = new Date(),
): Promise<void> => {
  const scope = requirePermission('appointments', 'write', principal);
  const ownDoctorId = await doctorScope(db, organisationId, principal, scope);

  const existing = await repository.findById(db, organisationId, appointmentId);

  if (existing === null || (ownDoctorId !== undefined && existing.doctorId !== ownDoctorId)) {
    throw new NotFoundError(
      `appointment ${appointmentId} not reachable`,
      'That appointment was not found.',
    );
  }

  if (!canTransition(existing.status, to)) {
    throw new ConflictError(
      `appointment ${appointmentId} cannot move from ${existing.status} to ${to}`,
      `An appointment that is ${existing.status.toLowerCase().replace('_', ' ')} cannot become ${to.toLowerCase().replace('_', ' ')}.`,
    );
  }

  /**
   * A MINOR'S BOOKING WAITS FOR THEIR GUARDIAN (2026-12-15). The agent books it awaiting
   * confirmation, staff call the guardian back, and confirming it is what records that this
   * happened. Only this step is held: the desk's own bookings and a visit's follow-up are
   * confirmed as they are made, so closing a visit can never fail on it.
   */
  if (to === 'CONFIRMED' && existing.patient.guardianConsentAt === null) {
    const timeZone = await repository.organisationTimeZone(db, organisationId);
    if (guardianNeeded(existing, clinicDayOf(now, timeZone))) {
      throw new ConflictError(
        `appointment ${appointmentId} is a minor's with no guardian consent`,
        'This patient is under 18. Record their parent or guardian and the guardian’s consent before confirming.',
      );
    }
  }

  const changed = await repository.changeStatus(
    db,
    organisationId,
    appointmentId,
    existing.status,
    to,
    to === 'CANCELLED' ? { cancelledAt: now, reason: null } : undefined,
    // Reception confirming the agent's booking fixes the time a move is bounded by (D-036).
    to === 'CONFIRMED' ? (existing.confirmedStartAt ?? existing.startAt) : undefined,
  );

  if (changed === 0) {
    throw new ConflictError(
      `appointment ${appointmentId} changed status concurrently`,
      'That appointment was changed by someone else. Reload and try again.',
    );
  }

  await record(db, {
    action: 'appointment.status_changed',
    entityType: 'appointment',
    entityId: appointmentId,
    metadata: { from: existing.status, to },
  });
};

// ─── The agenda ─────────────────────────────────────────────────────────────────

export type AgendaResult = {
  readonly range: AgendaRange;
  readonly from: string;
  readonly to: string;
  readonly timeZone: string;
  readonly counts: Readonly<Record<AppointmentStatus, number>>;
  readonly appointments: readonly AppointmentView[];
};

/**
 * The bounds of a range, on the clinic's calendar.
 *
 * A WEEK STARTS ON MONDAY, which is the clinic's week and the prototype's calendar. A month
 * is the calendar month the day falls in, not thirty days either side of it.
 */
export const agendaBounds = (
  range: AgendaRange,
  on: string,
): { readonly fromDay: string; readonly toDay: string } => {
  if (range === 'day') {
    return { fromDay: on, toDay: addDays(on, 1) };
  }

  if (range === 'week') {
    const weekdayIndex = [
      'MONDAY',
      'TUESDAY',
      'WEDNESDAY',
      'THURSDAY',
      'FRIDAY',
      'SATURDAY',
      'SUNDAY',
    ].indexOf(weekdayOf(on));

    const monday = addDays(on, -weekdayIndex);
    return { fromDay: monday, toDay: addDays(monday, 7) };
  }

  const firstOfMonth = `${on.slice(0, 7)}-01`;
  const [year, month] = firstOfMonth.split('-').map(Number) as [number, number];
  const firstOfNext =
    month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;

  return { fromDay: firstOfMonth, toDay: firstOfNext };
};

const agendaWithin = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  query: {
    readonly range: AgendaRange;
    readonly on: string;
    readonly doctorId?: string | undefined;
  },
): Promise<AgendaResult> => {
  const scope = requirePermission('appointments', 'read', principal, 'appointments:read');
  const ownDoctorId = await doctorScope(db, organisationId, principal, scope);
  const doctorId = ownDoctorId ?? query.doctorId;

  const timeZone = await repository.organisationTimeZone(db, organisationId);
  const { fromDay, toDay } = agendaBounds(query.range, query.on);
  const from = startOfClinicDay(fromDay, timeZone);
  const to = startOfClinicDay(toDay, timeZone);

  const [counts, rows] = await Promise.all([
    repository.statusCounts(db, {
      organisationId,
      from,
      to,
      ...(doctorId === undefined ? {} : { doctorId }),
    }),
    /**
     * A month of appointments is bounded by the page size, not by the range.
     *
     * A calendar shows markers per day rather than every appointment, and the day view is
     * where the list matters. `MAX_PAGE_SIZE` is the ceiling either way: a clinic with more
     * than a hundred appointments in a day has a product problem this endpoint cannot fix,
     * and the counts are what the month view renders from.
     */
    repository.list(db, {
      organisationId,
      from,
      to,
      ...(doctorId === undefined ? {} : { doctorId }),
      take: MAX_PAGE_SIZE,
    }),
  ]);

  await recordRead(db, 'appointment', undefined, { range: query.range, count: rows.length });

  const masked = shouldMask(scope, false);

  return {
    range: query.range,
    from: from.toISOString(),
    to: to.toISOString(),
    timeZone,
    counts,
    appointments: rows.map((row) => {
      const today = clinicDayOf(new Date(), timeZone);
      return masked ? maskView(toView(row, today)) : toView(row, today);
    }),
  };
};

// ─── Availability, which is the engine plus the loads it needs ──────────────────

export type AvailabilityResponse = {
  readonly date: string;
  readonly timeZone: string;
  readonly doctorId: string;
  readonly serviceId: string;
  readonly durationMinutes: number;
  readonly slots: readonly {
    readonly startAt: string;
    readonly endAt: string;
    readonly label: string;
  }[];
  readonly reason: string | null;
};

const availabilityWithin = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  query: { readonly doctorId: string; readonly serviceId: string; readonly date: string },
  now: Date = new Date(),
): Promise<AvailabilityResponse> => {
  // Reading availability is reading the appointment book, which is the appointments cell.
  requirePermission('appointments', 'read', principal, 'appointments:read');

  const inputs = await loadBookingInputs(db, organisationId, query);

  const timeZone = inputs.organisation.timezone;
  const dayStart = startOfClinicDay(query.date, timeZone);
  const occupancy = await repository.dayOccupancy(
    db,
    organisationId,
    query.doctorId,
    new Date(dayStart.getTime() - OCCUPANCY_MARGIN_MINUTES * 60_000),
    new Date(
      startOfClinicDay(addDays(query.date, 1), timeZone).getTime() +
        OCCUPANCY_MARGIN_MINUTES * 60_000,
    ),
  );

  const result = bookableSlots({
    day: query.date,
    timeZone,
    now,
    serviceDurationMinutes: inputs.service.durationMinutes,
    policy: inputs.policy ?? {
      slotGranularityMinutes: null,
      minimumNoticeMinutes: null,
      maximumAdvanceDays: null,
      defaultBufferMinutes: null,
      maxPerSlot: null,
    },
    doctorBufferMinutes: inputs.doctor.bufferMinutes,
    hoursCollected: inputs.organisation.hoursCollected,
    clinicHours: inputs.clinicHours.map((row) => ({
      weekday: row.weekday,
      startAtMinute: row.opensAtMinute,
      endAtMinute: row.closesAtMinute,
    })),
    doctorWorkingHours: inputs.doctorWorkingHours,
    timeOff: occupancy.timeOff,
    appointments: occupancy.appointments,
  });

  /**
   * NO AUDIT ROW FOR AN AVAILABILITY READ, and the route declares no PHI.
   *
   * A slot list contains no patient data: it is the clinic's own opening hours with the
   * taken times removed. Auditing it would add a row per keystroke on a date picker and
   * bury the reads that matter, which is the failure mode of auditing everything.
   */
  return {
    date: query.date,
    timeZone,
    doctorId: query.doctorId,
    serviceId: query.serviceId,
    durationMinutes: inputs.service.durationMinutes,
    slots: result.slots.map((slot: Slot) => ({
      startAt: slot.startAt.toISOString(),
      endAt: slot.endAt.toISOString(),
      label: slot.label,
    })),
    reason: result.reason ?? null,
  };
};

// ─── The scoped entry points ────────────────────────────────────────────────────

/**
 * THE PERMISSION CHECK RUNS BEFORE THE ORGANISATION IS RESOLVED, in every entry point below,
 * and the order is load-bearing.
 *
 * `organisationInScope` answers 400 when a platform role names no clinic. A platform role
 * also holds no write permission on either resource, so resolving the clinic first turned
 * "you may not do that" (403) into "name a clinic" (400), which told an internal admin that
 * the only thing standing between them and a write was a missing parameter. The guard in
 * `tests/declared-permissions-are-enforced.test.ts` caught exactly that.
 *
 * `requirePermission` is therefore called here as the GATE, and again inside the
 * implementation, which needs the scope it returns. It is a pure function over the matrix,
 * so calling it twice costs nothing and makes the ordering visible at both ends.
 */

/**
 * Everything above takes a `db` and everything below decides which `db` that is.
 *
 * THE SPLIT IS DELIBERATE AND IT IS NOT CEREMONY. `withOrganisationScope` opens a transaction,
 * so an implementation that called it would be untestable without a database and
 * unusable from inside another transaction: the voice tool endpoints in M3 call these same
 * rules with a scope they have already opened from a per-clinic secret rather than from a
 * user token. Keeping the rules in functions that accept a `db` means they can be reused
 * there without a second copy.
 *
 * `requirePermission` runs INSIDE the implementations, before any query. That ordering
 * matters: `withOrganisationScope` decides where a query may look, never whether the caller
 * may run it, so calling it first would open a scope for a caller who may not be there.
 */

export const list = async (
  principal: Principal,
  requestedOrganisationId: string | undefined,
  query: ListQuery,
): Promise<{ readonly items: readonly AppointmentView[]; readonly nextCursor: string | null }> => {
  requirePermission('appointments', 'read', principal, 'appointments:read');
  const organisationId = organisationInScope(principal, requestedOrganisationId);

  return withOrganisationScope(principal, organisationId, 'appointments.list', (db) =>
    listWithin(db, principal, organisationId, query),
  );
};

export const get = async (
  principal: Principal,
  requestedOrganisationId: string | undefined,
  appointmentId: string,
): Promise<AppointmentView> => {
  requirePermission('appointments', 'read', principal, 'appointments:read');
  const organisationId = organisationInScope(principal, requestedOrganisationId);

  return withOrganisationScope(principal, organisationId, 'appointments.read', (db) =>
    getWithin(db, principal, organisationId, appointmentId),
  );
};

export const book = async (
  principal: Principal,
  requestedOrganisationId: string | undefined,
  input: CreateAppointmentInput,
  options: {
    readonly source: AppointmentSource;
    readonly idempotencyKey?: string | undefined;
    readonly now?: Date | undefined;
  },
): Promise<BookingResult> => {
  requirePermission('appointments', 'write', principal);
  const organisationId = organisationInScope(principal, requestedOrganisationId);

  return withOrganisationScope(principal, organisationId, 'appointments.book', (db) =>
    bookWithin(db, principal, organisationId, input, options),
  );
};

export const reschedule = async (
  principal: Principal,
  requestedOrganisationId: string | undefined,
  appointmentId: string,
  input: RescheduleAppointmentInput,
  now?: Date,
  options: { readonly actorSource?: AppointmentSource } = {},
): Promise<BookingResult> => {
  requirePermission('appointments', 'write', principal);
  const organisationId = organisationInScope(principal, requestedOrganisationId);

  return withOrganisationScope(principal, organisationId, 'appointments.reschedule', (db) =>
    rescheduleWithin(
      db,
      principal,
      organisationId,
      appointmentId,
      input,
      now ?? new Date(),
      options.actorSource,
    ),
  );
};

export const edit = async (
  principal: Principal,
  requestedOrganisationId: string | undefined,
  appointmentId: string,
  input: EditAppointmentInput,
  now?: Date,
): Promise<EditResult> => {
  requirePermission('appointments', 'write', principal);
  const organisationId = organisationInScope(principal, requestedOrganisationId);

  return withOrganisationScope(principal, organisationId, 'appointments.edit', (db) =>
    editWithin(db, principal, organisationId, appointmentId, input, now ?? new Date()),
  );
};

export const correct = async (
  principal: Principal,
  requestedOrganisationId: string | undefined,
  appointmentId: string,
  input: CorrectAppointmentInput,
  now?: Date,
): Promise<{ readonly appointmentId: string }> => {
  requirePermission('appointment_corrections', 'write', principal);
  const organisationId = organisationInScope(principal, requestedOrganisationId);

  return withOrganisationScope(principal, organisationId, 'appointments.correct', (db) =>
    correctWithin(db, principal, organisationId, appointmentId, input, now ?? new Date()),
  );
};

export const cancel = async (
  principal: Principal,
  requestedOrganisationId: string | undefined,
  appointmentId: string,
  input: CancelAppointmentInput,
  now?: Date,
  options: { readonly actorSource?: AppointmentSource } = {},
): Promise<void> => {
  requirePermission('appointments', 'write', principal);
  const organisationId = organisationInScope(principal, requestedOrganisationId);

  await withOrganisationScope(principal, organisationId, 'appointments.cancel', (db) =>
    cancelWithin(
      db,
      principal,
      organisationId,
      appointmentId,
      input,
      now ?? new Date(),
      options.actorSource,
    ),
  );
};

export const changeStatus = async (
  principal: Principal,
  requestedOrganisationId: string | undefined,
  appointmentId: string,
  to: AppointmentStatus,
  now?: Date,
): Promise<void> => {
  requirePermission('appointments', 'write', principal);
  const organisationId = organisationInScope(principal, requestedOrganisationId);

  /**
   * D-024: a visit is closed WITH its prescription, through "Mark as visited". Accepting
   * COMPLETED here would be the way round it, so it is refused with where to go instead.
   */
  if (to === 'COMPLETED') {
    throw new ValidationError(
      `appointment ${appointmentId} completed without the visit endpoint`,
      'A visit is marked done with its prescription. Use Mark as visited.',
      [{ field: 'body.status', message: 'use the visit endpoint to complete a visit' }],
    );
  }

  await withOrganisationScope(principal, organisationId, 'appointments.status', (db) =>
    changeStatusWithin(db, principal, organisationId, appointmentId, to, now ?? new Date()),
  );
};

export const agenda = async (
  principal: Principal,
  requestedOrganisationId: string | undefined,
  query: {
    readonly range: AgendaRange;
    readonly on: string;
    readonly doctorId?: string | undefined;
  },
): Promise<AgendaResult> => {
  requirePermission('appointments', 'read', principal, 'appointments:read');
  const organisationId = organisationInScope(principal, requestedOrganisationId);

  return withOrganisationScope(principal, organisationId, 'appointments.agenda', (db) =>
    agendaWithin(db, principal, organisationId, query),
  );
};

export const availability = async (
  principal: Principal,
  requestedOrganisationId: string | undefined,
  query: { readonly doctorId: string; readonly serviceId: string; readonly date: string },
  now?: Date,
): Promise<AvailabilityResponse> => {
  requirePermission('appointments', 'read', principal, 'appointments:read');
  const organisationId = organisationInScope(principal, requestedOrganisationId);

  return withOrganisationScope(principal, organisationId, 'appointments.availability', (db) =>
    availabilityWithin(db, principal, organisationId, query, now ?? new Date()),
  );
};

/** Whether nothing else holds this booking's doctor between its start and `endAt`. */
const doctorFreeFor = async (
  db: TenantDb,
  organisationId: string,
  booking: repository.PendingAgentFollowUp,
  endAt: Date,
): Promise<boolean> => {
  await lockDoctorTimeline(db, organisationId, booking.doctorId);
  const busy = await repository.dayOccupancy(
    db,
    organisationId,
    booking.doctorId,
    booking.startAt,
    endAt,
    booking.id,
  );
  return busy.appointments.length === 0 && busy.timeOff.length === 0;
};

/**
 * A VISIT SETTLES THE TIER OF WHAT THE AGENT BOOKED AFTER IT (D-035, amended 2026-12-11).
 *
 * A follow-up booked by phone before the earlier visit happened has no completed visit to
 * measure from, so it is booked as the longest follow-up with its fee left to reception. Once a
 * visit is marked done, each of this patient's later agent bookings still awaiting reception is
 * tiered again: the gap from that visit to the booking's own day, and the angiography answer the
 * caller gave. Only a booking still pending is changed. One reception confirmed, or one the desk
 * made, was settled by a person and stays as it is.
 *
 * LONGER ONLY WHEN THE DOCTOR IS FREE. A tier that takes more time than the booking holds is
 * moved only if no other booking or time off falls in the extra minutes, checked under the
 * doctor's lock as every booking is. Otherwise it is left for reception, who see it when they
 * confirm, so a move never runs into the next patient.
 *
 * Runs inside the visit's own transaction. Returns how many bookings moved.
 */
export const retierPendingFollowUpsWithin = async (
  db: TenantDb,
  organisationId: string,
  patientId: string,
): Promise<number> => {
  const last = await repository.latestCompletedVisit(db, organisationId, patientId);
  if (last === null) {
    return 0;
  }

  const pending = await repository.pendingAgentFollowUps(db, organisationId, patientId, last);
  if (pending.length === 0) {
    return 0;
  }

  const timeZone = await repository.organisationTimeZone(db, organisationId);
  const services = (await repository.consultationServices(db, organisationId)).flatMap(
    ({ visitRule, ...service }) => (visitRule === null ? [] : [{ ...service, visitRule }]),
  );
  const lastCompleted = clinicDayOf(last, timeZone);
  let moved = 0;

  for (const booking of pending) {
    const picked = consultationFor(
      services,
      { kind: 'follow-up', lastCompleted, today: clinicDayOf(booking.startAt, timeZone) },
      booking.angiography === true,
    );
    const target = services.find((service) => service.id === picked?.service.id);

    if (
      picked === null ||
      picked.feeToConfirm ||
      target === undefined ||
      target.id === booking.serviceId
    ) {
      continue;
    }

    const endAt = new Date(booking.startAt.getTime() + target.durationMinutes * 60_000);
    if (
      target.durationMinutes > booking.durationMinutes &&
      !(await doctorFreeFor(db, organisationId, booking, endAt))
    ) {
      continue;
    }

    const changed = await repository.retierPending(db, organisationId, booking.id, {
      serviceId: target.id,
      endAt,
      priceMinor: target.priceMinor,
    });

    if (changed === 1) {
      moved += 1;
      await record(db, {
        // Named, not taken from the request: the catch-up below runs with no request at all.
        organisationId,
        action: 'appointment.service_retiered',
        entityType: 'appointment',
        entityId: booking.id,
        metadata: { fromServiceId: booking.serviceId, toServiceId: target.id },
      });
    }
  }

  return moved;
};

/**
 * THE SAME RULE, CAUGHT UP (2026-12-11). A visit marked done before the rule existed, or while
 * the API ran older code, left the phone bookings after it on the open-ended tier. This applies
 * the rule once to every patient who has an agent follow-up still awaiting reception, measured
 * from their latest completed visit, exactly as marking the visit done would have. Safe to run
 * again: a booking already on its tier is not changed.
 *
 * The patients are found under the platform scope, which is audited, and each is re-tiered in
 * its own clinic's tenant scope, so row-level security applies to every write.
 */
export const catchUpPendingFollowUpTiers = async (): Promise<{
  readonly patients: number;
  readonly moved: number;
}> => {
  const targets = await asSystem('appointments.retier-pending-follow-ups', (db) =>
    repository.patientsWithPendingAgentFollowUps(db),
  );

  let moved = 0;
  for (const target of targets) {
    moved += await withTenant({ organisationId: target.organisationId }, (db) =>
      retierPendingFollowUpsWithin(db, target.organisationId, target.patientId),
    );
  }

  return { patients: targets.length, moved };
};

/** Exported for the module's own tests, which drive the rules against a real database. */
/**
 * A FOLLOW-UP BOOKED BY ITSELF (2026-12-01): the first free time on the follow-up's day, with
 * the visit's doctor and service, as the desk would book it. Null when there is nothing to book:
 * no free time that day, or a service that can no longer be booked. The caller then hands the
 * choice to the desk, so a follow-up is never silently left unbooked.
 *
 * Runs inside the visit's own transaction, so a visit and its follow-up are recorded together.
 * Only the refusals a booking can give are caught; anything else still fails the visit.
 */
export const bookFirstFreeWithin = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  target: {
    readonly patientId: string;
    readonly doctorId: string;
    readonly serviceId: string;
    readonly day: string;
  },
  now: Date,
): Promise<BookingResult | null> => {
  try {
    const free = await availabilityWithin(
      db,
      principal,
      organisationId,
      { doctorId: target.doctorId, serviceId: target.serviceId, date: target.day },
      now,
    );
    const first = free.slots[0];

    if (first === undefined) {
      return null;
    }

    return await bookWithin(
      db,
      principal,
      organisationId,
      {
        patientId: target.patientId,
        doctorId: target.doctorId,
        serviceId: target.serviceId,
        startAt: first.startAt,
      },
      { source: 'DASHBOARD', now },
    );
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ConflictError) {
      return null;
    }
    throw error;
  }
};

export const internals = {
  listWithin,
  getWithin,
  bookWithin,
  rescheduleWithin,
  cancelWithin,
  changeStatusWithin,
  agendaWithin,
  availabilityWithin,
};
