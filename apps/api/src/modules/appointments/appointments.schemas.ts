import { z } from 'zod';
import { APPOINTMENT_SOURCES, APPOINTMENT_STATUSES, PAYMENT_MODES } from '@clinicai/shared';

/**
 * Request and response shapes for the appointment endpoints.
 *
 * The bodies come from `@clinicai/shared`, because the dashboard's booking form validates
 * against the same rules. What is here is the API's own surface: parameters, list filters
 * and response documents.
 */

export const appointmentParamsSchema = z.object({
  appointmentId: z.uuid(),
});

export type AppointmentParams = z.infer<typeof appointmentParamsSchema>;

export const MAX_PAGE_SIZE = 100;

/**
 * List filters.
 *
 * `from` and `to` are INSTANTS, not clinic days, because the client already knows the
 * clinic's zone (every response carries it) and because a day range means two different
 * windows depending on whose calendar answers. The agenda endpoint is the one that takes a
 * day, and it converts using the clinic's own zone.
 */
export const appointmentScopeQuerySchema = z.object({
  organisationId: z.uuid().optional(),
});

export type AppointmentScopeQuery = z.infer<typeof appointmentScopeQuerySchema>;

export const listAppointmentsQuerySchema = z.object({
  organisationId: z.uuid().optional(),
  /**
   * Free text over the patient's name or number, bounded at 100 characters.
   *
   * Added after the dashboard was built: the prototype's appointment screen has a search box
   * and the endpoint had nothing to wire it to, so the screen shipped without one. A dead
   * search box on the screen reception uses all day is worse than a small endpoint change.
   */
  q: z.string().trim().min(1).max(100).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  status: z
    .union([z.enum(APPOINTMENT_STATUSES), z.array(z.enum(APPOINTMENT_STATUSES))])
    .transform((value) => (Array.isArray(value) ? value : [value]))
    .optional(),
  doctorId: z.uuid().optional(),
  patientId: z.uuid().optional(),
  /**
   * `AI`: only bookings the voice agent MADE, which is the overview's "AI Bookings" rule: the
   * agent's source, and not the row a reschedule writes (2026-11-27). The overview's card links
   * to this list, and the two must count the same rows.
   */
  bookedBy: z.enum(['AI']).optional(),
  /** When the booking was made, as opposed to `from`/`to`, which bound when the visit is. */
  createdFrom: z.string().datetime({ offset: true }).optional(),
  createdTo: z.string().datetime({ offset: true }).optional(),
  /** Only the agent's bookings, or only the desk's (2026-11-30). */
  source: z.enum(['VOICE_AGENT', 'DASHBOARD']).optional(),
  /**
   * The order (2026-11-30). `start_asc` by visit time is the default every existing caller
   * relies on; the appointments page asks for `created_desc`, the newest booking first.
   */
  sort: z.enum(['start_asc', 'start_desc', 'created_desc']).default('start_asc'),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(25),
});

export type ListAppointmentsQuery = z.infer<typeof listAppointmentsQuerySchema>;

const patientRefSchema = z.object({
  id: z.uuid(),
  // Nullable because a platform role reads these masked.
  fullName: z.string().nullable(),
  phone: z.string().nullable(),
});

export const appointmentSchema = z.object({
  id: z.uuid(),
  startAt: z.string(),
  endAt: z.string(),
  status: z.enum(APPOINTMENT_STATUSES),
  source: z.enum(APPOINTMENT_SOURCES),
  patient: patientRefSchema,
  doctor: z.object({ id: z.uuid(), fullName: z.string() }),
  service: z
    .object({ id: z.uuid(), name: z.string(), durationMinutes: z.number().int() })
    .nullable(),
  cancelledAt: z.string().nullable(),
  cancellationReason: z.string().nullable(),
  rescheduledFromId: z.uuid().nullable(),
  /** PHI. Null for a platform role's masked read. */
  notes: z.string().nullable(),
  /** PHI: what the patient was asked when booking (2026-12-10). Null is not asked, or masked. */
  bloodReport: z.boolean().nullable(),
  otherReports: z.string().nullable(),
  angiography: z.boolean().nullable(),
  /** PHI: the caller's "is the patient under 18?" answer (2026-12-15). Null is not asked. */
  minorStated: z.boolean().nullable(),
  /** A minor's guardian (2026-12-15). Confirming waits for `consentAt` when `needed`. */
  guardian: z
    .object({
      needed: z.boolean(),
      name: z.string().nullable(),
      relationship: z.string().nullable(),
      consentAt: z.string().nullable(),
    })
    .nullable(),
  prescription: z
    .object({ id: z.uuid(), issuedAt: z.string().nullable(), contentType: z.string().nullable() })
    .nullable(),
  followUp: z.object({ id: z.uuid(), dueAt: z.string(), notes: z.string().nullable() }).nullable(),
  createdAt: z.string(),
  /**
   * The call an AI booking was made on, matched by the caller's line and the booking time
   * (2026-11-30). On the list and the detail only, and null for a role without the whole
   * clinic's call history.
   */
  bookingCall: z.object({ id: z.uuid(), hasRecording: z.boolean() }).nullable().optional(),
  /** What the visit was charged and how it was paid (D-031). Null for a role that may not read it. */
  billing: z
    .object({
      totalMinor: z.number().int().nonnegative(),
      paymentMode: z.enum(PAYMENT_MODES).nullable(),
      charges: z.array(
        z.object({
          id: z.uuid(),
          serviceId: z.uuid(),
          name: z.string(),
          amountMinor: z.number().int().nonnegative(),
        }),
      ),
    })
    .nullable(),
  /** The service's price when booked, in paise (D-031). */
  bookedPriceMinor: z.number().int().nonnegative().nullable(),
  /** The start it had when confirmed, which bounds a confirmed move (D-036). Null until then. */
  confirmedStartAt: z.string().nullable(),
  /** The owner's last correction after the fact (D-046, amended). Null until corrected. */
  correction: z.object({ at: z.string(), reason: z.string().nullable() }).nullable(),
});

/** A correction's answer (D-046, amended). It never makes a new appointment. */
export const correctionResponseSchema = z.object({
  appointmentId: z.uuid(),
});

export const appointmentListResponseSchema = z.object({
  items: z.array(appointmentSchema),
  nextCursor: z.string().nullable(),
});

/**
 * The detail response is the list shape, with nothing added.
 *
 * Kept as its own name so the two can diverge without a rename. They have not yet: the
 * notes the detail drawer shows are on the list rows too, because a note is a few hundred
 * characters at most and a second request per row would cost more than it saves.
 */
export const appointmentDetailResponseSchema = appointmentSchema;

/** An edit's answer (D-046): the appointment as it now is, which is a new one if it moved. */
export const editResponseSchema = z.object({
  appointmentId: z.uuid(),
  moved: z.boolean(),
});

export const bookingResponseSchema = z.object({
  appointmentId: z.uuid(),
  startAt: z.string(),
  endAt: z.string(),
  replayed: z.boolean(),
});

export const agendaResponseSchema = z.object({
  range: z.enum(['day', 'week', 'month']),
  from: z.string(),
  to: z.string(),
  timeZone: z.string(),
  counts: z.object({
    SCHEDULED: z.number().int(),
    CONFIRMED: z.number().int(),
    COMPLETED: z.number().int(),
    CANCELLED: z.number().int(),
    NO_SHOW: z.number().int(),
  }),
  appointments: z.array(appointmentSchema),
});

export const availabilityResponseSchema = z.object({
  date: z.string(),
  timeZone: z.string(),
  doctorId: z.uuid(),
  serviceId: z.uuid(),
  durationMinutes: z.number().int(),
  slots: z.array(z.object({ startAt: z.string(), endAt: z.string(), label: z.string() })),
  /** Why the list is empty, so a screen never has to guess which empty it is showing. */
  reason: z.string().nullable(),
});
