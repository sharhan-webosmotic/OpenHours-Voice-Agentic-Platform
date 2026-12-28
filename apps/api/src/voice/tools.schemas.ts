import { z } from 'zod';
import { isSpokenDay } from './spoken-day.js';

/**
 * What the voice agent sends, and what it gets back.
 *
 * ─── EVERY INPUT IS FORGIVING, EVERY COMMITMENT IS STRICT ───────────────────────
 *
 * These bodies are filled by a language model from what a patient said out loud, so a
 * number arrives with spaces in it and a doctor arrives as a name rather than a uuid. The
 * schemas accept that shape and the SERVICE resolves it, refusing to guess: an ambiguous
 * doctor or an unusable number comes back as a question for the caller, never as a booking
 * made on an assumption.
 *
 * ─── TIMES ARE THE CLINIC'S LOCAL DATE AND TIME, NOT AN INSTANT ─────────────────
 *
 * `date` plus `time` in the clinic's own zone, because that is what was said on the
 * telephone: "Tuesday at half past ten". Asking the agent for a UTC instant would make a
 * language model do timezone arithmetic, and the failure mode is an appointment five and a
 * half hours out that reads as a plausible time. The conversion happens here, once, from
 * the clinic's configured zone.
 */

/**
 * A `YYYY-MM-DD`, or the word the caller used ("today", "tomorrow", "monday"), which the
 * service resolves against the clinic's calendar. See `spoken-day.ts` for why.
 */
const clinicDay = z.string().trim().refine(isSpokenDay, {
  message: 'must be a date as YYYY-MM-DD, or today, tomorrow or a weekday',
});

const TWELVE_HOUR = /^(\d{1,2})(?::([0-5]\d))?\s*([ap])\.?\s*m\.?$/i;
const TWENTY_FOUR_HOUR = /^(\d{1,2}):([0-5]\d)(?::00)?$/;

const twoDigits = (value: number): string => String(value).padStart(2, '0');

/**
 * A spelling of a clock time, as `HH:MM` on a 24-hour clock, or undefined.
 *
 * WHY MORE THAN ONE SPELLING. The prompt and the tool description both ask for `HH:MM`,
 * which is the `label` `check-availability` returns, and the first real booking
 * (2026-11-23) still arrived in another spelling and was refused, so the caller was told
 * the booking failed. A language model reformats times. Every spelling accepted here names
 * exactly one minute of the day: `9:30`, `09:30:00`, `4:30 PM`, `4 pm`. A bare `4:30` is
 * read on the 24-hour clock the agent was told to use, and a time outside the clinic's
 * slots is refused by the availability check rather than booked.
 */
export const normaliseClinicTime = (value: string): string | undefined => {
  const twelve = TWELVE_HOUR.exec(value);

  if (twelve !== null) {
    const hour = Number(twelve[1]);

    if (hour < 1 || hour > 12) {
      return undefined;
    }

    const afternoon = twelve[3]?.toLowerCase() === 'p';
    return `${twoDigits((hour % 12) + (afternoon ? 12 : 0))}:${twelve[2] ?? '00'}`;
  }

  const twentyFour = TWENTY_FOUR_HOUR.exec(value);

  if (twentyFour === null || Number(twentyFour[1]) > 23) {
    return undefined;
  }

  return `${twoDigits(Number(twentyFour[1]))}:${twentyFour[2] ?? '00'}`;
};

/** `HH:MM` on a 24-hour clock once parsed, from any spelling `normaliseClinicTime` reads. */
const clinicTime = z
  .string()
  .trim()
  .transform((value, context) => {
    const normalised = normaliseClinicTime(value);

    if (normalised === undefined) {
      context.addIssue({ code: 'custom', message: 'must be a time as HH:MM' });
      return z.NEVER;
    }

    return normalised;
  });

/**
 * An optional field the agent may leave empty, as absent.
 *
 * Sarvam sends `null` for a call-context variable it has no value for (the caller's line
 * outside a real call, and probably a withheld number), and a model fills an unused field with
 * `""`. Refusing either refused the whole request with "The request is invalid.", which the
 * agent cannot act on (2026-11-24). Absent is what both mean, so absent is what they become.
 */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (value) =>
      value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value,
    schema.optional(),
  );

/**
 * An appointment the agent names, or absent when what it sent cannot be one.
 *
 * WHY NOT REFUSED. The model never sees an appointment id (the tool reply hands it only the
 * message), yet Sarvam's tool form offered the field, so the model filled it with the
 * placeholder `current_appointment_id` and the whole move was refused (2026-11-25). Without
 * an id the caller's line, name and day find the appointment, which is the path v6 asks for,
 * so a value that is not a uuid means the same as none. A real uuid is still checked against
 * the caller's own line in the service.
 */
const appointmentReference = z.preprocess(
  (value) => (z.uuid().safeParse(value).success ? value : undefined),
  z.uuid().optional(),
);

/**
 * Loose on the way in, normalised in the service.
 *
 * NOT the shared E.164 schema. That one refuses anything incomplete, which is right for a
 * form and wrong here: `98765 43210` spoken digit by digit must become a number rather
 * than a rejection the patient hears as "sorry, I cannot help you".
 */
const spokenPhone = z.string().trim().min(4).max(32);

const spokenName = z.string().trim().min(1).max(200);

/**
 * WHO IS CALLING: the caller's own line, from the provider's call context, never from speech.
 *
 * Each Sarvam tool's body is a template we author in its dashboard, and the contract lists
 * the caller's number ("User Identifier") among the call-context variables a tool can use
 * (`docs/sarvam-contract.md` section 2). Every tool that touches a patient's record templates
 * it in as `callerNumber`. It is the ONLY thing that identifies a patient (Feature 3 review,
 * C2): a number the caller speaks is somebody's number, not proof of being them.
 *
 * OPTIONAL because a withheld or unrecognisable line must not cost a patient their booking.
 * Without it the caller is treated as new, and nothing is looked up, moved or cancelled.
 */
const callerNumber = optional(z.string().trim().min(4).max(32));

/**
 * The provider's own identifiers for the call and this tool invocation.
 *
 * BOTH OPTIONAL AND BOTH UNKNOWN. Whether Sarvam sends anything of the kind to a tool is
 * an open question in `docs/sarvam-contract.md`. When they arrive they compose the
 * idempotency key, so a retried tool call books once. When they do not, an
 * `Idempotency-Key` header is used if present, and without either a retry books twice,
 * which is why the question matters and is written down rather than assumed away.
 */
const callIdentifiers = {
  callId: optional(z.string().trim().min(1).max(200)),
  toolCallId: optional(z.string().trim().min(1).max(200)),
};

/** Which doctor and which service, by id or by what the patient called them. */
const targets = {
  doctorId: optional(z.uuid()),
  doctorName: optional(spokenName),
  serviceId: optional(z.uuid()),
  serviceName: optional(spokenName),
};

/**
 * The caller's yes to "is this appointment for someone new?". A tool field filled by a model
 * may arrive as a boolean or as the word, so both are read; anything else is not a yes.
 */
const newPatient = optional(
  z
    .union([z.boolean(), z.string().trim().toLowerCase()])
    .transform((value) => value === true || value === 'true' || value === 'yes'),
);

/**
 * A caller's yes or no, kept as not asked when it is neither.
 *
 * Unlike `newPatient`, "no" is an answer here and is stored as one: a first visit records
 * whether the patient is bringing a blood report, and "not asked" is a different fact.
 */
const yesNo = optional(
  z
    .union([z.boolean(), z.string().trim().toLowerCase()])
    .transform((value) =>
      value === true || value === 'true' || value === 'yes'
        ? true
        : value === false || value === 'false' || value === 'no'
          ? false
          : undefined,
    ),
);

/**
 * The caller wants a consultation, and the SERVER picks which one (client requirements,
 * 2026-12-10): a first visit for somebody new, a follow-up by the gap since their last
 * completed visit, each with or without an angiography. The agent never names a tier.
 */
const consultation = optional(
  z
    .union([z.boolean(), z.string().trim().toLowerCase()])
    .transform((value) => value === true || value === 'true' || value === 'yes'),
);

/**
 * What a consultation turns on, which the caller may be asked: whether they have had an
 * angiography. Absent is not asked, and a fee is then said both ways.
 */
const consultationAnswers = {
  consultation,
  angiography: yesNo,
};

/**
 * `fees` is its own topic so a fee is said only when the caller asks for one (client
 * feedback, 2026-12-09): `services` and `general` name the services without their fees.
 *
 * `visit_fee` is THIS CALLER's consultation fee (2026-12-10). It depends on whether they are
 * in the records and how long since their last visit, so it is worked out from their line,
 * and no price is ever written into the agent's prompt.
 */
export const CLINIC_INFO_TOPICS = [
  'hours',
  'address',
  'services',
  'fees',
  'visit_fee',
  'general',
] as const;

export const clinicInfoBodySchema = z.object({
  topic: z.enum(CLINIC_INFO_TOPICS).default('general'),
  /** Read only for `visit_fee`, which is the one answer that depends on who is calling. */
  callerNumber,
  fullName: optional(spokenName),
  newPatient,
  angiography: yesNo,
});

/**
 * Whether the caller's own line belongs to a patient. There is no spoken number here, so
 * nobody can ask whether some other number is a patient of this clinic.
 */
export const lookupPatientBodySchema = z.object({
  callerNumber,
  /** Narrows a line that several records share, which a family's number usually is. */
  fullName: optional(spokenName),
});

/**
 * The caller's line, name and answers are read only for a consultation, whose length depends
 * on whether it is a first visit or a follow-up.
 */
export const checkAvailabilityBodySchema = z.object({
  date: clinicDay,
  ...targets,
  ...consultationAnswers,
  callerNumber,
  fullName: optional(spokenName),
  newPatient,
});

/** Where a NEW patient lives, as they said it: an area and a city, never an address. */
const place = optional(z.string().trim().max(120));

export const bookBodySchema = z.object({
  callerNumber,
  /**
   * A contact number the caller SPOKE, used for one thing only: the record of a new patient
   * calling from a line we cannot see. It is never searched, so it cannot find anybody.
   */
  phone: optional(spokenPhone),
  /** Required only when the caller has no record yet, which the service decides. */
  fullName: optional(spokenName),
  /**
   * The caller said this booking is for somebody NEW. Needed only when their line already
   * has patients and the name matches none of them: without it the booking asks first, so a
   * misheard name does not become a second record for the same person.
   */
  newPatient,
  date: clinicDay,
  time: clinicTime,
  ...targets,
  ...consultationAnswers,
  /**
   * A first visit's questions (client requirements, 2026-12-10), stored on the appointment for
   * the desk. Patient data: never logged, never in an audit row.
   */
  bloodReport: yesNo,
  otherReports: optional(z.string().trim().max(500)),
  /**
   * The caller's answer to "is the patient under 18?" (2026-12-15), kept on the appointment. A
   * yes holds its confirmation until staff record the guardian's consent on a call back.
   */
  minor: yesNo,
  /** Kept only on a NEW record. No tool edits an existing patient. */
  area: place,
  city: place,
  ...callIdentifiers,
});

/**
 * Which booking on the line is meant, as the caller says it (D-025): its day, and its time when
 * two fall on one day. The agent never sees an id, so this is how it points at one.
 */
const currentBooking = {
  // Read in the service: a day it cannot read is asked about again, never a refused request.
  currentDate: optional(z.string().trim().max(40)),
  // A time it cannot read is ignored, and the day alone, or the question, decides.
  currentTime: z.preprocess(
    (value) => (typeof value === 'string' ? normaliseClinicTime(value.trim()) : undefined),
    z.string().optional(),
  ),
};

/**
 * Moving and cancelling act only on appointments belonging to the caller's own line. An
 * `appointmentId` picks between that line's appointments and is refused if it is not one.
 */
export const rescheduleBodySchema = z.object({
  callerNumber,
  appointmentId: appointmentReference,
  /** Breaks a tie the day leaves on a line several patients share. */
  fullName: optional(spokenName),
  ...currentBooking,
  /** The NEW day and time. */
  date: clinicDay,
  time: clinicTime,
  ...callIdentifiers,
});

export const cancelBodySchema = z.object({
  callerNumber,
  appointmentId: appointmentReference,
  fullName: optional(spokenName),
  ...currentBooking,
  /**
   * Bounded free text, and not patient data by intention (as on the dashboard's cancel).
   * "The patient asked to cancel" is a reason. No schema can stop a model writing a
   * symptom here, so the control is that it is never logged.
   */
  reason: optional(z.string().trim().max(500)),
  ...callIdentifiers,
});

export type ClinicInfoBody = z.infer<typeof clinicInfoBodySchema>;
export type LookupPatientBody = z.infer<typeof lookupPatientBodySchema>;
export type CheckAvailabilityBody = z.infer<typeof checkAvailabilityBodySchema>;
export type BookBody = z.infer<typeof bookBodySchema>;
export type RescheduleBody = z.infer<typeof rescheduleBodySchema>;
export type CancelBody = z.infer<typeof cancelBodySchema>;

/**
 * The envelope every tool answers with, successfully or not.
 *
 * `message` IS SPOKEN TO A PATIENT, so it is a whole short sentence rather than an error
 * code, and it carries no patient data beyond what this caller already told us. `data` is
 * for the agent to reason with and is null on a refusal.
 */
export const toolEnvelopeSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  data: z.unknown().nullable(),
});

/** One upcoming booking as `lookup_patient` hands it to the agent. */
const upcomingBookingSchema = z.object({
  appointmentId: z.uuid(),
  /** The clinic's local day, `YYYY-MM-DD`. */
  date: z.string(),
  /** "Tuesday 8 December". */
  day: z.string(),
  /** The clinic's clock, `HH:mm`. */
  time: z.string(),
  /** "5:00 PM". */
  spoken: z.string(),
  /** The service's name for the matched caller's own bookings, null for anybody else's. */
  service: z.string().nullable(),
});

/**
 * `lookup_patient`'s `data` (D-025 and its two amendments). `fullName` and `patientContext`
 * are set only when exactly one record on the caller's own line matches, and are null and ""
 * otherwise. `patientContext` is never null, so the agent's prompt can always read it.
 */
export const lookupPatientDataSchema = z.object({
  found: z.boolean(),
  needsName: z.boolean(),
  fullName: z.string().nullable(),
  patientContext: z.string(),
  onThisNumber: z.literal(true).optional(),
  upcoming: z.array(upcomingBookingSchema).optional(),
});

export const lookupPatientResponseSchema = toolEnvelopeSchema.extend({
  data: lookupPatientDataSchema.nullable(),
});

/**
 * Identify Caller's `data`: `lookup_patient`'s, plus the clinic's name, address, week, free
 * consultation times and fees as one sentence (client decision, 2026-12-28). Clinic data only.
 */
export const identifyCallerResponseSchema = toolEnvelopeSchema.extend({
  data: lookupPatientDataSchema.extend({ clinicContext: z.string() }).nullable(),
});

export type ToolEnvelope<T> = {
  readonly ok: boolean;
  readonly message: string;
  readonly data: T | null;
};
