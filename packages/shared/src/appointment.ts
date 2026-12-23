import { z } from 'zod';
import { addDays, clinicDayOf, isClinicDay, type ClinicDay } from './clinic-time.js';

/**
 * The appointment contract: statuses, sources, and the rules for moving between statuses.
 *
 * THE TRANSITION TABLE IS THE IMPORTANT PART OF THIS FILE. It is here rather than in the
 * API because it is a rule about the domain, not about a route, and because the dashboard
 * has to know which buttons to offer: a screen that offers "mark as completed" on a
 * cancelled appointment is a screen that asks the server a question it will refuse.
 */

export const APPOINTMENT_STATUSES = [
  'SCHEDULED',
  'CONFIRMED',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
] as const;

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/**
 * Where a booking came from. Matches the Prisma `AppointmentSource` enum.
 *
 * A WALK-IN IS RECORDED AS `DASHBOARD` FOR NOW, which is a known gap: the feature brief asks
 * for manual, walk-in and AI as three distinguishable sources, and the enum has three values
 * that do not line up with them. Adding `WALK_IN` is an additive migration and a schema
 * change, so it waits for sign-off rather than arriving inside this feature.
 * `docs/features/clinic-dashboard.md` records it.
 */
export const APPOINTMENT_SOURCES = ['VOICE_AGENT', 'DASHBOARD', 'IMPORT'] as const;

export type AppointmentSource = (typeof APPOINTMENT_SOURCES)[number];

/**
 * Which statuses each status may move to.
 *
 * ─── WHY EACH ROW IS WHAT IT IS ─────────────────────────────────────────────────
 *
 * SCHEDULED   a booking that exists. It can be confirmed, cancelled, completed if the
 *             patient simply turned up, or marked a no-show.
 * CONFIRMED   the patient has acknowledged it. The same onward moves, minus going back to
 *             SCHEDULED: un-confirming is not a thing a clinic does, and allowing it would
 *             mean a reminder could be sent twice.
 * COMPLETED   terminal. The visit happened. Reversing it would mean a prescription and a
 *             follow-up hanging off an appointment that no longer took place.
 * CANCELLED   terminal. A cancelled appointment is not reinstated, it is rebooked, so that
 *             the cancellation stays in the history the clinic can read.
 * NO_SHOW     terminal, and deliberately NOT reversible to COMPLETED. A no-show recorded in
 *             error is corrected by the clinic's own notes, not by rewriting what happened.
 *
 * The two terminal rules are the ones that will be argued with, so the reason is stated: an
 * appointment's status is a record of events, and a record you can rewrite is not a record.
 *
 * The STATUS stays terminal. Since 2026-12-23 the owner may correct a terminal visit's other
 * fields (when, with whom, for what, for whom) with a reason, keeping the old values in the
 * change history (D-046, amended). No correction changes a status.
 */
export const APPOINTMENT_TRANSITIONS: Readonly<
  Record<AppointmentStatus, readonly AppointmentStatus[]>
> = {
  SCHEDULED: ['CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'],
  CONFIRMED: ['COMPLETED', 'CANCELLED', 'NO_SHOW'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

/** Whether a status change is allowed. The service enforces it; the UI reads it. */
export const canTransition = (from: AppointmentStatus, to: AppointmentStatus): boolean =>
  APPOINTMENT_TRANSITIONS[from].includes(to);

/**
 * The statuses that still hold their slot.
 *
 * Used in three places that must agree: the exclusion constraint's `WHERE` clause, the slot
 * engine's view of what is taken, and the agenda's counts. The constraint is the one that
 * cannot be changed from here, so this list follows it rather than the other way round.
 */
export const SLOT_HOLDING_STATUSES: readonly AppointmentStatus[] = ['SCHEDULED', 'CONFIRMED'];

export const holdsSlot = (status: AppointmentStatus): boolean =>
  SLOT_HOLDING_STATUSES.includes(status);

/** How many days after its confirmed date a confirmed appointment may be moved to. */
export const CONFIRMED_MOVE_DAYS = 7;

/**
 * Where a CONFIRMED appointment may be moved (client requirements, 2026-12-10, widened
 * 2026-12-11): any day from today up to the seventh day after the day it was confirmed for, on
 * the clinic's calendar. Booked on 10 December for the 25th and moved on the 12th, it may go to
 * any day from the 12th to 1 January, earlier than the 25th included.
 *
 * TODAY IS THE FLOOR, not the confirmed time: a patient may bring a confirmed visit forward. The
 * floor is still needed because the desk may place an appointment at any minute (D-026), and a
 * confirmed booking is not to be moved into the past.
 *
 * THE CEILING COUNTS FROM THE CONFIRMED DATE, NOT THE LATEST MOVE, so moving a booking twice
 * cannot walk it further out than once. A booking still awaiting confirmation (the agent's) has
 * no window.
 */
export type ConfirmedMoveWindow = {
  /** The first clinic day a new start may fall on: today. */
  readonly firstDay: ClinicDay;
  /** The last clinic day a new start may fall on. */
  readonly lastDay: ClinicDay;
};

export const confirmedMoveWindow = (
  confirmedStartAt: Date,
  timeZone: string,
  now: Date,
): ConfirmedMoveWindow => ({
  firstDay: clinicDayOf(now, timeZone),
  lastDay: addDays(clinicDayOf(confirmedStartAt, timeZone), CONFIRMED_MOVE_DAYS),
});

export const withinConfirmedMoveWindow = (
  window: ConfirmedMoveWindow,
  startAt: Date,
  timeZone: string,
): boolean => {
  const day = clinicDayOf(startAt, timeZone);
  return day >= window.firstDay && day <= window.lastDay;
};

const clinicDay = z
  .string()
  .refine((value) => isClinicDay(value), { message: 'must be a date as yyyy-MM-dd' });

/** A UTC instant on the wire, always ISO-8601 with an offset (root CLAUDE.md). */
const instant = z.string().datetime({
  offset: true,
  message: 'must be an ISO-8601 instant, for example 2026-11-02T03:30:00Z',
});

/**
 * Booking a new appointment.
 *
 * THE CLIENT SENDS AN INSTANT, NOT A DAY AND A TIME. The slot list it chose from was
 * returned as instants by the availability endpoint, so sending one back is sending the
 * slot that was offered. A day plus a wall-clock time would have to be converted again, by a
 * second implementation of the zone arithmetic, and the two would eventually disagree.
 *
 * THERE IS NO `endAt`. The end is the service's duration from the start, computed by the
 * server. A client-supplied end is a client-supplied appointment length, which is how a
 * 30-minute consultation becomes a 5-minute one that blocks nothing.
 */
/**
 * THERE IS NO `notes` FIELD, although the prototype's booking form has one.
 *
 * `appointments` has no notes column, so a field here would be accepted and silently
 * dropped, which is worse than not offering it: a receptionist would type a note, see the
 * booking succeed, and never see the note again. Adding the column is an additive migration
 * awaiting sign-off, recorded in `docs/features/clinic-dashboard.md`.
 */
/**
 * Free text the receptionist adds when booking. Patient data, by intention or not.
 *
 * Blank becomes null, as everywhere on the platform (D-013): an HTML textarea has no null,
 * and "" stored as a note would be a note that says nothing. Bounded at 2,000, which the
 * database enforces too.
 */
export const APPOINTMENT_NOTES_MAX = 2000;

const appointmentNotes = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z.string().trim().max(APPOINTMENT_NOTES_MAX).nullable(),
);

/** The longest list of other reports' names stored. Names, not the reports. */
export const OTHER_REPORTS_MAX = 500;

/**
 * What the patient was asked when booking (client requirements, 2026-12-10): whether they will
 * bring a blood report, the names of any other reports, and whether they have had an
 * angiography. All optional, so a booking that asked nothing records nothing, and blank text
 * is "not asked" as everywhere else (D-013). Patient data.
 */
export const bookingAnswersSchema = z.object({
  bloodReport: z.boolean().nullable().optional(),
  otherReports: z
    .preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
      z.string().trim().max(OTHER_REPORTS_MAX).nullable(),
    )
    .optional(),
  angiography: z.boolean().nullable().optional(),
});

export type BookingAnswers = z.infer<typeof bookingAnswersSchema>;

export const createAppointmentSchema = z.object({
  patientId: z.uuid(),
  doctorId: z.uuid(),
  serviceId: z.uuid(),
  startAt: instant,
  /**
   * OPTIONAL in the request, so the callers that never had a notes field (the voice agent's
   * booking, older clients) keep working unchanged and book with no note.
   */
  notes: appointmentNotes.optional(),
  ...bookingAnswersSchema.shape,
});

export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;

/** Moving an appointment to another time, which may also change the service or doctor. */
export const rescheduleAppointmentSchema = z.object({
  startAt: instant,
  doctorId: z.uuid().optional(),
  serviceId: z.uuid().optional(),
  reason: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    z.string().trim().max(500).nullable(),
  ),
});

export type RescheduleAppointmentInput = z.infer<typeof rescheduleAppointmentSchema>;

/** The fields an edit may carry, besides the reason. One of them must be sent. */
const EDITABLE_FIELDS = [
  'startAt',
  'doctorId',
  'serviceId',
  'notes',
  'bloodReport',
  'otherReports',
  'angiography',
] as const;

/**
 * Editing an upcoming appointment (D-046).
 *
 * The note and the booking answers change in place. A new time, doctor or service goes through
 * the reschedule rules (free slot, patients per slot, the confirmed window of D-036), because it
 * is a move and keeps a move's history. Every field is optional, and at least one is required:
 * an edit that changes nothing is a mistake the client should hear about.
 */
export const editAppointmentSchema = z
  .object({
    startAt: instant.optional(),
    doctorId: z.uuid().optional(),
    serviceId: z.uuid().optional(),
    notes: appointmentNotes.optional(),
    ...bookingAnswersSchema.shape,
    reason: rescheduleAppointmentSchema.shape.reason.optional(),
  })
  .refine((value) => EDITABLE_FIELDS.some((field) => value[field] !== undefined), {
    message: 'change at least one field',
  });

export type EditAppointmentInput = z.infer<typeof editAppointmentSchema>;

/** The longest correction reason stored. The database bounds it too. */
export const CORRECTION_REASON_MAX = 500;

const CORRECTABLE_FIELDS = [...EDITABLE_FIELDS, 'patientId'] as const;

/**
 * The owner correcting an appointment after the fact (D-046, amended 2026-12-23).
 *
 * A completed or not-visited visit's time, doctor, service, note and answers change IN PLACE, as
 * a correction of the record, with no slot or window rules: the visit already happened. The
 * patient can be changed on any appointment that is not cancelled, and the visit's prescription
 * and follow-ups move with it. The reason is optional (the clinic's choice, 2026-12-23), blank
 * is none, and it is said to be NOT patient data.
 */
export const correctAppointmentSchema = z
  .object({
    startAt: instant.optional(),
    doctorId: z.uuid().optional(),
    serviceId: z.uuid().optional(),
    patientId: z.uuid().optional(),
    notes: appointmentNotes.optional(),
    ...bookingAnswersSchema.shape,
    reason: z
      .preprocess(
        (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
        z.string().trim().max(CORRECTION_REASON_MAX).nullable(),
      )
      .optional(),
  })
  .refine((value) => CORRECTABLE_FIELDS.some((field) => value[field] !== undefined), {
    message: 'change at least one field',
  });

export type CorrectAppointmentInput = z.infer<typeof correctAppointmentSchema>;

export const cancelAppointmentSchema = z.object({
  /**
   * Free text, and it is NOT patient data by intention.
   *
   * "Patient called to cancel" is a reason; a symptom is not. The field is bounded and the
   * API never logs it, which is the control, because no schema can stop someone typing a
   * diagnosis into a text box.
   */
  reason: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    z.string().trim().max(500).nullable(),
  ),
});

export type CancelAppointmentInput = z.infer<typeof cancelAppointmentSchema>;

export const changeAppointmentStatusSchema = z.object({
  status: z.enum(APPOINTMENT_STATUSES),
});

export type ChangeAppointmentStatusInput = z.infer<typeof changeAppointmentStatusSchema>;

/**
 * There is no general-purpose appointment update, because there is nothing to update.
 *
 * The time moves through `reschedule`, the status through its own transition, and the only
 * other field the prototype shows is the notes column that does not exist yet. An
 * `updateAppointmentSchema` with no fields in it would be a contract that cannot be
 * satisfied, so it is absent until the column lands.
 */

/** The agenda's three shapes. A week starts on Monday, matching the clinic's own week. */
export const AGENDA_RANGES = ['day', 'week', 'month'] as const;

export type AgendaRange = (typeof AGENDA_RANGES)[number];

export const agendaQuerySchema = z.object({
  range: z.enum(AGENDA_RANGES),
  /** The day the range is anchored on: the day itself, a day in the week, or in the month. */
  on: clinicDay,
  doctorId: z.uuid().optional(),
});

export type AgendaQuery = z.infer<typeof agendaQuerySchema>;

export const availabilityQuerySchema = z.object({
  doctorId: z.uuid(),
  serviceId: z.uuid(),
  date: clinicDay,
});

export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;
