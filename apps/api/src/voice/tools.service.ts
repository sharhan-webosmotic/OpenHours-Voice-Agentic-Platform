import {
  addDays,
  clinicDayOf,
  confirmedMoveWindow,
  formatMinuteOfDay,
  normalisePhone,
  WEEKDAYS,
  zonedParts,
  zonedTimeToUtc,
  type AppointmentSource,
  type ClinicDay,
} from '@clinicai/shared';
import { OutsideConfirmedWindowError, SlotUnavailableError } from '../common/errors.js';
import { logger } from '../common/logger.js';
import { requirePermission } from '../common/permissions.js';
import {
  consultationFeeList,
  consultationFor,
  rupees,
  spokenConsultationFee,
  type ConsultationService,
  type VisitHistory,
} from './consultation.js';
import { isSameSpokenName } from './name-match.js';
import { readBookableDay, resolveSpokenDay, spokenDay, spokenTime } from './spoken-day.js';
import { doctorWeek, exactTimes } from './spoken-schedule.js';
import { organisationInScope } from '../common/organisation-scope.js';
import { lockDoctorTimeline } from '../db/advisory-lock.js';
import { withOrganisationScope } from '../db/principal-scope.js';
import type { TenantDb } from '../db/tenant-client.js';
import { recordRead } from '../modules/audit/audit.service.js';
import * as appointments from '../modules/appointments/appointments.service.js';
import * as appointmentRepository from '../modules/appointments/appointments.repository.js';
import * as patients from '../modules/patients/patients.service.js';
import * as patientRepository from '../modules/patients/patients.repository.js';
import * as repository from './voice.repository.js';
import { voicePrincipal } from './tool-auth.middleware.js';
import type { VoiceAgentIdentity } from './tool-secret.js';
import type {
  BookBody,
  CancelBody,
  CheckAvailabilityBody,
  ClinicInfoBody,
  LookupPatientBody,
  RescheduleBody,
  ToolEnvelope,
} from './tools.schemas.js';

/**
 * The six things the voice agent can do, as the agent sees them.
 *
 * ─── IT ADDS NO RULES OF ITS OWN ────────────────────────────────────────────────
 *
 * Booking, rescheduling and cancelling go through the SAME service functions the dashboard
 * uses, with the agent's own principal. So the status machine, the notice period, the
 * maximum advance, the doctor's working hours and the per-doctor lock and count that keep a
 * slot within its patients per slot (D-026) all apply unchanged. A second implementation here would be a
 * second set of clinical rules, and the one that gets a rule wrong would be the one talking
 * to patients.
 *
 * ─── IT NEVER GUESSES ───────────────────────────────────────────────────────────
 *
 * Every ambiguity comes back as a question for the caller: two patients on one number, two
 * doctors whose names both match, a caller with three upcoming appointments. The agent can
 * ask. Picking the most likely row would be a booking made under somebody else's name, and
 * on a telephone nobody would notice until the patient arrived.
 *
 * ─── WHO THE CALLER IS ──────────────────────────────────────────────────────────
 *
 * The caller's OWN LINE, from the provider's call context (`callerNumber`), and nothing else.
 * A number the caller speaks is somebody's number, not proof of being them: identifying by it
 * let any caller hear a stranger's name, learn they were a patient here, and cancel their
 * appointment (Feature 3 review, C2 and I6). So:
 *
 *   - a line that matches a patient proceeds, without the name being said back
 *   - an unknown or withheld line is a new caller: details are taken, nothing is searched,
 *     and nothing says whether a record exists
 *   - moving or cancelling touches only appointments belonging to the caller's own line, and
 *     anything else is a sentence offering a call back
 *
 * ─── WHAT IT MAY SAY ────────────────────────────────────────────────────────────
 *
 * `message` is spoken to whoever is on the line, so it carries ONLY what that caller said in
 * this conversation. No stored name, no stored detail, ever, in `message` or in `data`: the
 * agent may repeat anything it is handed, and a family's shared line means even the right
 * line can be held by the wrong person.
 */

const SOURCE: AppointmentSource = 'VOICE_AGENT';

/** A refusal the agent can speak, with nothing in `data` to reason from. */
const refusal = (message: string): ToolEnvelope<never> => ({ ok: false, message, data: null });

const success = <T>(message: string, data: T): ToolEnvelope<T> => ({ ok: true, message, data });

/**
 * The caller's number, in E.164, or null if nothing usable was said.
 *
 * The shared normaliser is strict, which is right: a number it cannot complete is one the
 * clinic cannot ring back, and booking against a half-number would make the record useless
 * to the humans who have to use it.
 */
const callerPhone = (spoken: string): string | null => {
  const result = normalisePhone(spoken);
  return result.ok ? result.e164 : null;
};

/**
 * The caller's own line, in E.164, or null when the provider sent none or nothing usable.
 *
 * AN UNUSABLE LINE IS LOGGED BY ITS SHAPE (2026-11-25). A real inbound call was refused a
 * booking as if it had no line while its webhook carried a valid number, and nothing on our
 * side could say what Sarvam had put in the field. The shape (length, digit count, a leading
 * plus, whether there are letters) is enough to tell a placeholder from a malformed number,
 * and it is not the number: no digit is ever logged (rule 4).
 */
const callerLine = (callerNumber: string | undefined): string | null => {
  if (callerNumber === undefined) {
    return null;
  }

  const line = callerPhone(callerNumber);

  if (line === null) {
    logger.warn(
      {
        callerNumberShape: {
          length: callerNumber.length,
          digits: callerNumber.replace(/\D/g, '').length,
          leadingPlus: callerNumber.trim().startsWith('+'),
          letters: /[a-z]/i.test(callerNumber),
        },
      },
      'voice tool got a caller number it could not read',
    );
  }

  return line;
};

/** Asked before a second record is made on a line that already has patients. */
const NEW_OR_REGISTERED =
  'Is this appointment for someone new, or for a patient already registered on this number? If already registered, please tell me their full name as the clinic has it.';

/** What a caller hears when this call cannot safely act on a booking. */
const CALL_BACK =
  'I am not able to change that booking on this call. I can have the clinic call you back.';

type Resolved<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly ask: string };

/**
 * Matches what a patient called something against what the clinic calls it.
 *
 * Exact match first, then a contained match, because "Dr Mehta" should find "Dr Anjali
 * Mehta" while "a" should not find everybody. A name that matches more than one row is a
 * question, never the first row.
 */
/** Lower case, letters and digits only, one space between words: "Follow-up" and "follow up" agree. */
const comparable = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const byName = <T extends { readonly id: string }>(
  rows: readonly T[],
  spoken: string,
  nameOf: (row: T) => string,
): readonly T[] => {
  const wanted = comparable(spoken);

  if (wanted === '') {
    return [];
  }

  const exact = rows.filter((row) => comparable(nameOf(row)) === wanted);

  return exact.length > 0 ? exact : rows.filter((row) => comparable(nameOf(row)).includes(wanted));
};

/** "A, B or C", for a question that names the choices. */
const listed = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1] ?? ''}`;

/**
 * The questions to ask when a doctor or a service cannot be settled.
 *
 * THE CHOICES ARE NAMED. The first real calls (2026-11-23) all failed here: the clinic lists
 * several services, the agent named none, and "What would you like to come in for?" gave the
 * model nothing to work with, so it invented times instead. A question that lists the real
 * options can be asked of the caller as it stands.
 */
type Asked = {
  /** `wanted` is the name the caller used, when one was given and matched nothing. */
  readonly none: (all: readonly string[], wanted?: string) => string;
  readonly many: (matches: readonly string[]) => string;
};

const DOCTOR_ASK: Asked = {
  none: (all) =>
    `I could not find that doctor. Which doctor would you like to see: ${listed(all)}?`,
  many: (matches) => `Which doctor would you like to see: ${listed(matches)}?`,
};

/** What a model writes as a service name when the caller only wants to see the doctor. */
const DOCTOR_VISIT_WORDS: ReadonlySet<string> = new Set(['yes', 'true', 'doctor']);

/**
 * A NAMED SERVICE THE CLINIC DOES NOT HAVE IS SAID AS A FACT (2026-12-29). "I could not find
 * that treatment" was read by the agent as "no free time", so a caller asking for an ECG was
 * told there was nothing free tomorrow and the agent went on checking other days. The answer
 * now says the clinic does not offer it, and names what it does.
 */
const notOffered = (wanted: string, all: readonly string[]): string => {
  const [only] = all;
  return all.length === 1 && only !== undefined
    ? `The clinic does not offer ${wanted}. The clinic offers only ${only}. Would you like to book that instead?`
    : `The clinic does not offer ${wanted}. The clinic offers: ${listed(all)}. Which would you like?`;
};

const SERVICE_ASK: Asked = {
  none: (all, wanted) =>
    wanted === undefined || all.length === 0
      ? `I could not find that treatment. Which is the visit for: ${listed(all)}?`
      : notOffered(wanted, all),
  many: (matches) => `Which is the visit for: ${listed(matches)}?`,
};

const resolveTarget = <T extends { readonly id: string }>(
  rows: readonly T[],
  nameOf: (row: T) => string,
  input: { readonly id?: string | undefined; readonly name?: string | undefined },
  asked: Asked,
): Resolved<T> => {
  const all = rows.map(nameOf);

  if (input.id !== undefined) {
    const found = rows.find((row) => row.id === input.id);
    return found === undefined ? { ok: false, ask: asked.none(all) } : { ok: true, value: found };
  }

  if (input.name !== undefined && input.name.trim() !== '') {
    const matches = byName(rows, input.name, nameOf);

    if (matches.length === 1 && matches[0] !== undefined) {
      return { ok: true, value: matches[0] };
    }

    return {
      ok: false,
      ask:
        matches.length === 0 ? asked.none(all, input.name.trim()) : asked.many(matches.map(nameOf)),
    };
  }

  /**
   * Nothing named, so the only safe default is a clinic with exactly one of them.
   *
   * Which is the pilot's shape and the prototype's: one doctor. A clinic with three and a
   * caller who named none gets asked, rather than being given whichever row sorted first.
   */
  if (rows.length === 1 && rows[0] !== undefined) {
    return { ok: true, value: rows[0] };
  }

  return { ok: false, ask: rows.length === 0 ? asked.none(all) : asked.many(all) };
};

type ServiceRow = repository.ResolvableTargets['services'][number];

const isConsultation = (service: ServiceRow): service is ServiceRow & ConsultationService =>
  service.visitRule !== null;

/**
 * What the caller is booking: one service, or a consultation the server has still to pick
 * from the clinic's consultation services, once it knows who is calling.
 */
type ServiceChoice =
  | { readonly kind: 'service'; readonly service: ServiceRow }
  | { readonly kind: 'consultation'; readonly services: readonly ConsultationService[] };

/** How the clinic's consultations are offered: one choice, never its tiers. */
const CONSULTATION = 'Consultation';

/** Not a uuid, so it cannot collide with a real service's id. */
const CONSULTATION_ID = 'consultation';

type DoctorRow = repository.ResolvableTargets['doctors'][number];

type ServiceInput = {
  readonly serviceId?: string | undefined;
  readonly serviceName?: string | undefined;
  readonly consultation?: boolean | undefined;
};

/** What is being booked, from the services `doctor` offers, or from all of them when no doctor is chosen yet. */
const resolveDoctorService = (
  targets: repository.ResolvableTargets,
  doctor: DoctorRow | undefined,
  input: ServiceInput,
): Resolved<ServiceChoice> => {
  const ids = doctor === undefined ? null : doctor.serviceIds;
  const services =
    ids === null ? targets.services : targets.services.filter(({ id }) => ids.includes(id));
  if (ids !== null && services.length === 0) {
    return {
      ok: false,
      ask: 'There are no bookable services for that doctor. Would you like another doctor?',
    };
  }

  /**
   * THE CONSULTATIONS ARE ONE CHOICE (client requirements, 2026-12-10). Listing "Follow-up
   * within 18 months" and its siblings would have the caller pick their own tier and price, so
   * the agent offers "Consultation" and the server picks the tier. A name that matches one of
   * the tiers ("follow up") means the consultation too, unless a service is called exactly that.
   */
  const consultations = services.filter(isConsultation);
  const rows: readonly {
    readonly id: string;
    readonly name: string;
    readonly choice: ServiceChoice;
  }[] = [
    ...services
      .filter((service) => !isConsultation(service))
      .map((service) => ({
        id: service.id,
        name: service.name,
        choice: { kind: 'service' as const, service },
      })),
    ...(consultations.length === 0
      ? []
      : [
          {
            id: CONSULTATION_ID,
            name: CONSULTATION,
            choice: { kind: 'consultation' as const, services: consultations },
          },
        ]),
  ];

  /**
   * An id names that exact service, consultation or not. It is what a reschedule's refused slot
   * sends, to offer times for the service already booked, which must not be chosen again.
   */
  const byId = consultations.find(({ id }) => id === input.serviceId);
  if (byId !== undefined) {
    return { ok: true, value: { kind: 'service', service: byId } };
  }

  const spoken = input.serviceName;
  const namesConsultation =
    spoken !== undefined &&
    byName(consultations, spoken, (row) => row.name).length > 0 &&
    !rows.some((row) => comparable(row.name) === comparable(spoken));
  /**
   * NOTHING NAMED IS A DOCTOR VISIT (2026-12-29). A booking that arrived without the
   * consultation flag, and with no service or only "yes" as its name, read every service
   * out to a caller who had asked to see the doctor. The prompt already treats an appointment
   * with no named service as a consultation, so the server now does too.
   */
  const namesNothing =
    spoken === undefined || DOCTOR_VISIT_WORDS.has(comparable(spoken)) || comparable(spoken) === '';
  const meansConsultation =
    consultations.length > 0 &&
    (input.consultation === true ||
      (input.serviceId === undefined && (namesConsultation || namesNothing)));

  const resolved = resolveTarget(
    rows,
    (row) => row.name,
    meansConsultation ? { id: CONSULTATION_ID } : { id: input.serviceId, name: input.serviceName },
    SERVICE_ASK,
  );

  return resolved.ok ? { ok: true, value: resolved.value.choice } : resolved;
};

/** Whether `doctor` offers what is being booked. A doctor linked to no service offers them all. */
const offers = (doctor: DoctorRow, choice: ServiceChoice): boolean => {
  const wanted =
    choice.kind === 'service' ? [choice.service.id] : choice.services.map(({ id }) => id);
  return doctor.serviceIds === null || wanted.some((id) => doctor.serviceIds?.includes(id));
};

/** "ECG", or "a consultation" for the consultations, which are offered as one choice. */
const spokenChoice = (choice: ServiceChoice): string =>
  choice.kind === 'service' ? choice.service.name : 'a consultation';

type Picked =
  | { readonly ok: true; readonly doctor: DoctorRow; readonly choice: ServiceChoice }
  | { readonly ok: false; readonly about: 'doctor' | 'service'; readonly ask: string };

/**
 * Who the caller sees and what they are booking (client feedback, 2026-12-11).
 *
 * A DOCTOR IS ASKED FOR ONLY WHEN THERE IS A CHOICE. A clinic with one doctor, or one doctor
 * who offers what the caller wants, books that doctor without the question. With several who
 * offer it, the caller chooses among THOSE, never among doctors who do not offer it, so what
 * is being booked is settled first. A doctor the caller named is honoured exactly as before.
 */
const pickDoctorAndService = (
  targets: repository.ResolvableTargets,
  input: ServiceInput & {
    readonly doctorId?: string | undefined;
    readonly doctorName?: string | undefined;
  },
): Picked => {
  const named = input.doctorId !== undefined || (input.doctorName ?? '').trim() !== '';
  const withDoctor = (doctor: DoctorRow): Picked => {
    const choice = resolveDoctorService(targets, doctor, input);
    return choice.ok
      ? { ok: true, doctor, choice: choice.value }
      : { ok: false, about: 'service', ask: choice.ask };
  };

  if (named || targets.doctors.length <= 1) {
    const doctor = resolveTarget(
      targets.doctors,
      (row) => row.fullName,
      { id: input.doctorId, name: input.doctorName },
      DOCTOR_ASK,
    );
    return doctor.ok ? withDoctor(doctor.value) : { ok: false, about: 'doctor', ask: doctor.ask };
  }

  const wanted = resolveDoctorService(targets, undefined, input);
  if (!wanted.ok) {
    return { ok: false, about: 'service', ask: wanted.ask };
  }

  const able = targets.doctors.filter((doctor) => offers(doctor, wanted.value));
  const [only] = able;
  if (able.length === 1 && only !== undefined) {
    // Settled again for that doctor, so a consultation is chosen from their own services.
    return withDoctor(only);
  }

  const what = spokenChoice(wanted.value);
  return {
    ok: false,
    about: 'doctor',
    ask:
      able.length === 0
        ? `None of the doctors offers ${what} at the moment. I can have the clinic call you back.`
        : `Which doctor would you like to see for ${what}: ${listed(able.map((doctor) => doctor.fullName))}?`,
  };
};

/** Said when the clinic has no consultation that fits this caller, which is a setup gap. */
const NO_CONSULTATION =
  'I am not able to book this consultation on this call. I can have the clinic call you back.';

/**
 * Whether this caller is a first visit or a follow-up, from their own line (D-025).
 *
 * Anybody in the records is a follow-up, imported patients included, and the gap is from their
 * last COMPLETED visit. A line with records whose name matched none of them is asked, exactly as
 * a booking asks, because the answer decides the consultation. A caller who said they are new is
 * a first visit whatever the line holds.
 */
const visitHistoryOf = async (
  db: TenantDb,
  organisationId: string,
  patient: PatientMatch | null,
  newPatient: boolean | undefined,
  today: ClinicDay,
  timeZone: string,
): Promise<Resolved<VisitHistory>> => {
  if (patient === null) {
    return { ok: true, value: { kind: 'first' } };
  }
  if (patient.kind === 'several') {
    // A caller who says they are new is a first visit, however many relatives share the line
    // (2026-12-21): asked for a name instead, the agent told a new caller it had no fee to give.
    return newPatient === true
      ? { ok: true, value: { kind: 'first' } }
      : { ok: false, ask: whichPatient(patient.names) };
  }
  if (patient.kind === 'none') {
    return patient.lineHasPatients && newPatient !== true
      ? { ok: false, ask: NEW_OR_REGISTERED }
      : { ok: true, value: { kind: 'first' } };
  }

  const last = await repository.lastCompletedVisit(db, organisationId, patient.id);
  // Read to choose a consultation: a read of patient data, audited by id only (rule 5).
  await recordRead(db, 'patient', patient.id, { via: 'voice', purpose: 'consultation' });

  return {
    ok: true,
    value: {
      kind: 'follow-up',
      lastCompleted: last === null ? null : clinicDayOf(last, timeZone),
      today,
    },
  };
};

/** The service a choice books, once the caller's history is known. */
const serviceToBook = (
  choice: ServiceChoice,
  history: VisitHistory,
  angiography: boolean | undefined,
): Resolved<{ readonly id: string }> => {
  if (choice.kind === 'service') {
    return { ok: true, value: choice.service };
  }
  const picked = consultationFor(choice.services, history, angiography === true);
  return picked === null
    ? { ok: false, ask: NO_CONSULTATION }
    : { ok: true, value: picked.service };
};

const minuteOfDay = (time: string): number => {
  const [hours, minutes] = time.split(':').map(Number) as [number, number];
  return hours * 60 + minutes;
};

/** `9:00 AM to 1:00 PM and 2:00 PM to 6:00 PM`, from however many segments a day has. */
type HoursSegment = { readonly opensAtMinute: number; readonly closesAtMinute: number };

/**
 * One day's hours, with every break named as CLOSED.
 *
 * "11:00 to 13:00 and 17:00 to 20:00" alone was read on a real call (2026-11-23) as open at
 * 14:00. The gap is now said in words, so the model has nothing to infer.
 */
const spokenHours = (segments: readonly HoursSegment[]): string => {
  const at = (minute: number): string => spokenTime(formatMinuteOfDay(minute));
  const ordered = [...segments].sort((a, b) => a.opensAtMinute - b.opensAtMinute);
  const open = ordered
    .map((segment) => `${at(segment.opensAtMinute)} to ${at(segment.closesAtMinute)}`)
    .join(' and ');
  const breaks = ordered
    .slice(1)
    .map(
      (segment, index) =>
        `${at(ordered[index]?.closesAtMinute ?? 0)} to ${at(segment.opensAtMinute)}`,
    );

  return breaks.length === 0 ? `open ${open}` : `open ${open}, closed ${breaks.join(' and ')}`;
};

const titleCase = (weekday: string): string =>
  `${weekday.charAt(0)}${weekday.slice(1).toLowerCase()}`;

/**
 * A fee as it is said: "₹700", or "₹1,250.50". Stored in paise and divided only here.
 *
 * `null` is a price nobody has set, which is not the same as free, so it is said as such.
 */
const spokenFee = (priceMinor: number | null, priceAtVisit: boolean): string =>
  priceAtVisit
    ? 'fee decided at the visit'
    : priceMinor === null
      ? 'fee not listed'
      : rupees(priceMinor);

type SpokenService = {
  readonly name: string;
  readonly durationMinutes: number;
  readonly priceMinor: number | null;
  readonly priceAtVisit: boolean;
};

/**
 * "Cardiac consultation (first visit), 15 minutes; Heart check-up, 45 minutes."
 *
 * NO FEES HERE (client feedback, 2026-12-09). The agent says a tool's `message` as it is, so
 * a fee in the list was read out with every service. A fee is said only when the caller asks,
 * through the `fees` topic.
 */
const spokenServices = (services: readonly SpokenService[]): string =>
  services
    .map((service) => `${service.name}, ${String(service.durationMinutes)} minutes`)
    .join('; ');

/**
 * "Cardiac consultation (first visit), ₹700; Heart check-up, ₹3,000."
 *
 * WHY THE FEES ARE IN THE SENTENCE. Sarvam hands the model only the response fields its tool
 * is configured to pass, and the pilot passes `message`. The fees used to live only in
 * `data.services`, in paise, so the agent could not quote one, and a raw `70000` read aloud
 * is ₹70,000. A fee the agent may say is in words, already in rupees.
 */
const spokenFees = (services: readonly SpokenService[]): string =>
  services
    .map((service) => `${service.name}, ${spokenFee(service.priceMinor, service.priceAtVisit)}`)
    .join('; ');

/** How the consultations are offered in the list of services. */
const CONSULTATION_OFFERED = 'Consultation, for a first visit or a follow-up';

/**
 * ", with Dr A or Dr B" after a service, so a caller who asks which doctors there are hears it
 * (client feedback, 2026-12-11). Nothing is added for a clinic with one doctor, where there is no
 * choice to make, and the rule for who offers what is the one booking uses (`offers`).
 */
const offeredBy = (doctors: readonly DoctorRow[], choice: ServiceChoice): string => {
  if (doctors.length <= 1) {
    return '';
  }
  const able = doctors.filter((doctor) => offers(doctor, choice)).map((d) => d.fullName);
  return able.length === 0 ? ', with no doctor at the moment' : `, with ${listed(able)}`;
};

/**
 * THIS CALLER'S consultation fee, from their own line and the clinic's Services page (client
 * requirements, 2026-12-10). Nothing about it is in the prompt, so a price the clinic changes is
 * the price the next caller hears. The fee is said; the stored name and visit dates never are.
 */
const visitFeeMessage = async (
  db: TenantDb,
  principal: ReturnType<typeof voicePrincipal>,
  organisationId: string,
  consultations: readonly ConsultationService[],
  body: ClinicInfoBody,
  today: ClinicDay,
  timeZone: string,
): Promise<string> => {
  if (consultations.length === 0) {
    return 'I do not have the consultation fees to hand.';
  }

  requirePermission('patients', 'read', principal);
  const line = callerLine(body.callerNumber);
  const patient =
    line === null ? null : await matchPatient(db, organisationId, line, body.fullName);
  const history = await visitHistoryOf(
    db,
    organisationId,
    patient,
    body.newPatient,
    today,
    timeZone,
  );

  return history.ok
    ? spokenConsultationFee(history.value, body.angiography, (angiography) =>
        consultationFor(consultations, history.value, angiography),
      )
    : history.ask;
};

type ClinicInformation = NonNullable<Awaited<ReturnType<typeof repository.clinicInformation>>>;

/** The clinic's address in one line, or "" when none is recorded. */
const addressOf = (clinic: ClinicInformation): string =>
  [
    clinic.profile?.addressLine1,
    clinic.profile?.addressLine2,
    clinic.profile?.city,
    clinic.profile?.state,
    clinic.profile?.postalCode,
  ]
    .filter((part): part is string => part !== null && part !== undefined && part !== '')
    .join(', ');

/**
 * The clinic's week and each doctor's, as `clinic_info` "hours" says them and as the call's
 * start hands them over (`identifyCaller`), so the two can never say different things.
 */
const hoursSentence = (clinic: ClinicInformation): string => {
  const byWeekday = new Map<string, typeof clinic.hours>();
  for (const row of clinic.hours) {
    byWeekday.set(row.weekday, [...(byWeekday.get(row.weekday) ?? []), row]);
  }

  /**
   * WHAT IS NOT COLLECTED IS NOT ANSWERED. D-013: an empty `clinic_hours` with no
   * `opening_hours_collected_at` means nobody has asked this clinic its timings, which is
   * a different thing from being closed. The agent is told it does not know, so it offers
   * to have somebody call back instead of announcing a closure the clinic never confirmed.
   */
  return !clinic.hoursCollected
    ? 'I do not have the clinic’s timings to hand. I can have somebody call you back with them.'
    : clinic.hours.length === 0
      ? 'The clinic has no opening times listed at the moment.'
      : WEEKDAYS.map((weekday) => {
          const segments = byWeekday.get(weekday);
          return `${titleCase(weekday)}: ${
            segments === undefined ? 'closed' : spokenHours(segments)
          }`;
        }).join('; ') +
        '.' +
        /**
         * The clinic's hours are not the doctor's (2026-12-21): a clinic open until 2 PM
         * for tests was read as the doctor sitting until 2 PM. Each doctor's own week is
         * said after the clinic's, by name when there is more than one.
         */
        clinic.doctors
          .slice(0, 5)
          .map((doctor) =>
            doctorWeek(
              doctor.workingHours,
              clinic.doctors.length === 1 ? 'The doctor' : doctor.fullName,
            ),
          )
          .join('');
};

/** Every fee the clinic lists: its services', then each consultation's by visit rule. */
const feesSentence = (clinic: ClinicInformation): string => {
  const consultations = clinic.services.filter(isConsultation);
  const others = clinic.services.filter((service) => !isConsultation(service));
  return (
    [
      others.length === 0 ? '' : `The fees are: ${spokenFees(others)}.`,
      consultationFeeList(consultations),
    ]
      .filter((part) => part !== '')
      .join(' ') || 'I do not have the clinic’s fees to hand.'
  );
};

/** The clinic-local clock, "16:53", so the agent knows which of today's times have gone. */
const clinicClock = (now: Date, timeZone: string): string =>
  formatMinuteOfDay(zonedParts(now, timeZone).minuteOfDay);

export const clinicInfo = async (
  identity: VoiceAgentIdentity,
  body: ClinicInfoBody,
  now: Date = new Date(),
): Promise<ToolEnvelope<unknown>> => {
  const principal = voicePrincipal(identity);
  requirePermission('clinic_settings', 'read', principal);
  const organisationId = organisationInScope(principal, undefined);

  return withOrganisationScope(principal, organisationId, 'voice.clinic-info', async (db) => {
    const clinic = await repository.clinicInformation(db, organisationId);

    if (clinic === null) {
      return refusal('I am not able to reach the clinic’s details right now.');
    }

    const address = addressOf(clinic);
    const hoursMessage = hoursSentence(clinic);

    /**
     * The consultations are one entry, never their tiers (client requirements, 2026-12-10): which
     * one a caller books, and its fee, is worked out from their own record.
     */
    const consultations = clinic.services.filter(isConsultation);
    const others = clinic.services.filter((service) => !isConsultation(service));
    const offered = [
      ...(consultations.length === 0
        ? []
        : [
            `${CONSULTATION_OFFERED}${offeredBy(clinic.doctors, {
              kind: 'consultation',
              services: consultations,
            })}`,
          ]),
      ...others.map(
        (service) =>
          `${spokenServices([service])}${offeredBy(clinic.doctors, { kind: 'service', service })}`,
      ),
    ].join('; ');

    const servicesMessage =
      offered === ''
        ? 'I do not have a list of services to hand.'
        : `The clinic offers: ${offered}.`;

    const feesMessage = feesSentence(clinic);

    // The agent has no calendar or clock of its own: this is how it knows "today" and "now".
    const today = clinicDayOf(now, clinic.timezone);
    const clock = clinicClock(now, clinic.timezone);

    /**
     * Everything a caller may ask that is not the hours: the services (without fees), the address,
     * and every question the clinic answered. The FAQs are said as the clinic wrote them; they
     * are clinic information, never patient data.
     */
    const generalMessage = [
      `This is ${clinic.name}.`,
      clinic.services.length === 0 ? '' : servicesMessage,
      address === '' ? '' : `The clinic is at ${address}.`,
      ...clinic.faqs.map((faq) => `${faq.question.trim()} ${faq.answer.trim()}`),
    ]
      .filter((part) => part !== '')
      .join(' ');

    const message =
      body.topic === 'address'
        ? address === ''
          ? 'I do not have the clinic’s address to hand.'
          : `The clinic is at ${address}.`
        : body.topic === 'hours'
          ? hoursMessage
          : body.topic === 'services'
            ? servicesMessage
            : body.topic === 'fees'
              ? feesMessage
              : body.topic === 'visit_fee'
                ? await visitFeeMessage(
                    db,
                    principal,
                    organisationId,
                    consultations,
                    body,
                    today,
                    clinic.timezone,
                  )
                : generalMessage;

    return success(
      `${message} Today is ${spokenDay(today)} and the time now is ${spokenTime(clock)}.`,
      {
        name: clinic.name,
        timeZone: clinic.timezone,
        today: { date: today, day: spokenDay(today), now: clock },
        address: address === '' ? null : address,
        hoursCollected: clinic.hoursCollected,
        hours: clinic.hours,
        services: clinic.services,
        faqs: clinic.faqs,
      },
    );
  });
};

type PatientMatch =
  | { readonly kind: 'one'; readonly id: string }
  /** `lineHasPatients`: the line has records, and the name matched none of them. */
  | { readonly kind: 'none'; readonly lineHasPatients: boolean }
  /** `names`: who the caller can choose from, said only on a small line (see `askableNames`). */
  | { readonly kind: 'several'; readonly names: readonly string[] };

type LinePatient = { readonly id: string; readonly fullName: string };

/**
 * The most records a line may hold for their names to be said (2026-12-21, amends D-025).
 * A line with more is not one family's phone: the imported register has numbers shared by up
 * to nine unrelated patients, and reading those out would tell a caller who else is a patient.
 */
const LINE_NAMES_MAX = 4;

/**
 * The names a caller on a shared line chooses from, in name order so a line is always said
 * the same way. Empty when the line holds more than `LINE_NAMES_MAX` records, however few of
 * them the spoken name narrowed it to.
 */
const askableNames = (
  line: readonly LinePatient[],
  candidates: readonly LinePatient[],
): readonly string[] =>
  line.length < 2 || line.length > LINE_NAMES_MAX
    ? []
    : candidates.map((row) => row.fullName).sort((a, b) => a.localeCompare(b));

/**
 * Who a reply needs when one line holds several patients (2026-12-28).
 *
 * THE NAMES, NOT "YOUR FULL NAME". Asked for a full name, the agent put the question to a
 * registered patient who had already given it, twice in one call. On a small line the caller
 * only has to pick; on a large one nothing is read out and the full name is still asked.
 */
const whichPatient = (names: readonly string[]): string =>
  names.length === 0
    ? 'Could I take the full name of the patient, please?'
    : `Which patient is this for: ${listed(names)}? Or is it for someone new?`;

const firstWord = (name: string): string => comparable(name).split(' ')[0] ?? '';

/**
 * Which of one line's records the spoken name is.
 *
 * `several` is not an edge case: a family shares a number, and `patients.phone` is
 * deliberately not unique for that reason. The caller is asked for a name, and the name
 * narrows the same list rather than starting a new search.
 *
 * A FIRST NAME ALONE DOES NOT PICK ONE OF SEVERAL (2026-11-25). "Rohit" matched the record
 * stored as exactly "Rohit" and hid the two stored as "Rohit <surname>" on the same line, which
 * held the caller's bookings. When only a first name is said and more than one record on the
 * line starts with it, the answer is `several`, never a guess.
 */
const narrowPatients = (
  rows: readonly LinePatient[],
  fullName: string | undefined,
): PatientMatch => {
  if (fullName !== undefined) {
    const spoken = comparable(fullName).split(' ');
    const sharing = rows.filter((row) => firstWord(row.fullName) === spoken[0]);

    if (spoken.length === 1 && sharing.length > 1) {
      return { kind: 'several', names: askableNames(rows, sharing) };
    }
  }

  const named = fullName === undefined ? rows : byName(rows, fullName, (row) => row.fullName);
  // A surname the recogniser spelt another way is the same person, on this line only.
  const narrowed =
    fullName === undefined || named.length > 0
      ? named
      : rows.filter((row) => isSameSpokenName(fullName, row.fullName));

  if (narrowed.length === 1 && narrowed[0] !== undefined) {
    return { kind: 'one', id: narrowed[0].id };
  }

  return narrowed.length === 0
    ? { kind: 'none', lineHasPatients: rows.length > 0 }
    : { kind: 'several', names: askableNames(rows, narrowed) };
};

/** Which patient this caller is, on their own line. */
const matchPatient = async (
  db: TenantDb,
  organisationId: string,
  phone: string,
  fullName: string | undefined,
): Promise<PatientMatch> =>
  narrowPatients(await patientRepository.findByExactPhone(db, organisationId, phone), fullName);

/**
 * The upcoming appointments that still hold a slot.
 *
 * Bounded: a line with more than this many upcoming visits is asked which day, the same as
 * one with two, so the bound changes no answer.
 */
const UPCOMING_LIMIT = 10;

type Upcoming = {
  readonly appointmentId: string;
  readonly date: ClinicDay;
  readonly day: string;
  readonly time: string;
  readonly spoken: string;
};

/** An upcoming booking as `data.upcoming` carries it: what is said, and what it is for. */
type UpcomingForAgent = Upcoming & {
  /** The service's name, or null when it is not the matched caller's own booking. */
  readonly service: string | null;
};

/** One upcoming booking on the line, with what is needed to act on it. Never sent as is. */
type LineBooking = Upcoming & {
  readonly patientId: string;
  readonly doctorId: string;
  readonly serviceId: string | null;
  readonly serviceName: string | null;
  readonly doctorName: string;
  readonly awaitingConfirmation: boolean;
  /** The last day a confirmed booking may move to (D-036), null while it awaits confirmation. */
  readonly lastMoveDay: ClinicDay | null;
};

/**
 * Every upcoming booking of every patient on one line, soonest first, in one query.
 *
 * WHY THE WHOLE LINE (D-025). A name is what speech recognition gets wrong ("Sahil Sochitra"
 * for Sojitra) and a family's records share one number, so a booking is found by the number
 * and picked by its DAY AND TIME, which a caller says and a recogniser hears reliably.
 */
const lineBookings = async (
  db: TenantDb,
  organisationId: string,
  patientIds: readonly string[],
  now: Date,
  timeZone: string,
): Promise<readonly LineBooking[]> => {
  if (patientIds.length === 0) {
    return [];
  }

  const rows = await repository.upcomingBookings(
    db,
    organisationId,
    patientIds,
    now,
    UPCOMING_LIMIT,
  );

  return rows.map((row) => {
    const date = clinicDayOf(row.startAt, timeZone);
    const time = clinicClock(row.startAt, timeZone);
    return {
      appointmentId: row.id,
      date,
      day: spokenDay(date),
      time,
      spoken: spokenTime(time),
      patientId: row.patientId,
      doctorId: row.doctorId,
      serviceId: row.serviceId,
      serviceName: row.serviceName,
      doctorName: row.doctorName,
      awaitingConfirmation: row.awaitingConfirmation,
      lastMoveDay: row.awaitingConfirmation
        ? null
        : confirmedMoveWindow(row.confirmedStartAt ?? row.startAt, timeZone, now).lastDay,
    };
  });
};

/**
 * What the agent is handed: the day and the time, never whose booking it is.
 *
 * THE SERVICE ONLY FOR THE MATCHED CALLER'S OWN BOOKINGS (D-025, second amendment). On a
 * family's line the bookings of the others are read back by day and time so the caller can
 * pick one, and naming what each is for would tell whoever holds the phone what another
 * person on it is being seen for. `ownerId` is the one matched record, or undefined.
 */
const asUpcoming = (
  rows: readonly LineBooking[],
  ownerId: string | undefined,
): readonly UpcomingForAgent[] =>
  rows.map(({ appointmentId, date, day, time, spoken, patientId, serviceName }) => ({
    appointmentId,
    date,
    day,
    time,
    spoken,
    service: patientId === ownerId ? serviceName : null,
  }));

/** How many of the caller's own upcoming bookings the summary lists before "and N more". */
const CONTEXT_UPCOMING_LIMIT = 3;

/**
 * "Thursday 20 November", with the year added when it is not this year's: a last visit can
 * be a year back, and "Thursday 20 November" alone would then be read as this November.
 */
const spokenPastDay = (day: ClinicDay, today: ClinicDay): string =>
  day.slice(0, 4) === today.slice(0, 4) ? spokenDay(day) : `${spokenDay(day)} ${day.slice(0, 4)}`;

/**
 * "Tuesday 8 December at 5:00 PM for Follow-up with Dr Rao (awaiting the clinic's
 * confirmation)", the service only when it has one. Whether reception has confirmed it is how
 * the agent knows to tell a caller asking for a new appointment about the one already waiting,
 * instead of offering times for a second (client feedback, 2026-12-11).
 */
const contextBooking = (row: LineBooking): string =>
  `${row.day} at ${row.spoken}${row.serviceName === null ? '' : ` for ${row.serviceName}`} with ${row.doctorName} (${row.awaitingConfirmation ? 'awaiting the clinic’s confirmation' : 'confirmed'})`;

/**
 * The returning caller's summary for the agent, built only from what is passed in.
 *
 * WHAT IT MAY HOLD (D-025, second and third amendments): the stored name, the count of
 * completed visits, the last one's service, day and doctor, and the caller's own upcoming
 * bookings with their doctors and whether each is confirmed. The doctor is there so "book me
 * with my previous doctor" can be done (2026-12-11). Nothing else reaches this function, so no note, prescription, report,
 * charge, address, other number or other patient on the line can appear in it.
 */
const patientContextOf = (
  fullName: string,
  history: repository.VisitHistoryRow,
  own: readonly LineBooking[],
  timeZone: string,
  today: ClinicDay,
): string => {
  const parts = [`Name: ${fullName}.`, `Past visits: ${String(history.completedVisits)}.`];

  if (history.lastVisit !== null) {
    const day = spokenPastDay(clinicDayOf(history.lastVisit.startAt, timeZone), today);
    const { serviceName: service, doctorName } = history.lastVisit;
    parts.push(
      `Last visit: ${service === null ? day : `${service} on ${day}`} with ${doctorName}.`,
    );
  }

  if (own.length === 0) {
    parts.push('No upcoming appointments.');
  } else {
    const listed = own.slice(0, CONTEXT_UPCOMING_LIMIT).map(contextBooking).join(', ');
    const more = own.length - CONTEXT_UPCOMING_LIMIT;
    parts.push(`Upcoming: ${listed}${more > 0 ? `, and ${String(more)} more` : ''}.`);
  }

  return parts.join(' ');
};

/** "on Thursday 26 November at 11:00 AM and on Friday 27 November at 5:30 PM". */
const spokenWhen = (rows: readonly Upcoming[]): string => {
  const each = rows.map((row) => `on ${row.day} at ${row.spoken}`);
  return each.length <= 1
    ? (each[0] ?? '')
    : `${each.slice(0, -1).join(', ')} and ${each.at(-1) ?? ''}`;
};

/** The caller's own bookings read back, or that there are none. */
const spokenUpcoming = (upcoming: readonly Upcoming[]): string => {
  if (upcoming.length === 0) {
    return 'I cannot see an upcoming appointment on this number.';
  }

  return upcoming.length === 1
    ? `I can see an appointment ${spokenWhen(upcoming)}.`
    : `I can see appointments ${spokenWhen(upcoming)}.`;
};

/** The line's bookings read back when the name did not settle whose they are (D-025). */
const spokenLineBookings = (bookings: readonly Upcoming[]): string =>
  bookings.length === 1
    ? `I can see an appointment on this number ${spokenWhen(bookings)}. Is that the one you are calling about?`
    : `I can see appointments on this number ${spokenWhen(bookings)}. Which one are you calling about?`;

/** What `lookup_patient` hands the agent in `data`. Mirrors `lookupPatientDataSchema`. */
export type LookupData = {
  readonly found: boolean;
  readonly needsName: boolean;
  readonly fullName: string | null;
  /** The returning caller's summary, or "" whenever `fullName` is null. Never null. */
  readonly patientContext: string;
  readonly onThisNumber?: true;
  readonly upcoming?: readonly UpcomingForAgent[];
};

/** A caller nobody is told anything about: no name, no summary. */
const unnamed = (needsName: boolean): LookupData => ({
  found: false,
  needsName,
  fullName: null,
  patientContext: '',
});

/** A number with more records than this is never read out: it is not one family's phone. */
/**
 * The names on a shared number, for the agent to ask which of them the call is about
 * (2026-12-21, amends D-025, approved by the clinic).
 *
 * A caller on a family's number used to be treated as a stranger: with several records and no
 * name, nothing was handed over, so the agent greeted nobody and booked a new patient. The
 * names are given when the line holds two to `LINE_NAMES_MAX` records and none is chosen.
 */
const lineNames = (rows: readonly LinePatient[]): readonly string[] => askableNames(rows, rows);

const lineNamesContext = (names: readonly string[]): string =>
  names.length === 0
    ? ''
    : `Patients registered on this number: ${names.join('; ')}. The caller has not said which of them this call is about.`;

const findCaller = async (
  identity: VoiceAgentIdentity,
  body: LookupPatientBody,
  now: Date,
): Promise<ToolEnvelope<LookupData>> => {
  const principal = voicePrincipal(identity);
  requirePermission('patients', 'read', principal);
  requirePermission('appointments', 'read', principal);
  const organisationId = organisationInScope(principal, undefined);

  const line = callerLine(body.callerNumber);

  if (line === null) {
    // No line to identify anybody by, so a new caller. Nothing is searched, so nothing is read.
    return success('Could I take your full name, please?', unnamed(true));
  }

  return withOrganisationScope(principal, organisationId, 'voice.lookup-patient', async (db) => {
    const rows = await patientRepository.findByExactPhone(db, organisationId, line);

    if (rows.length === 0) {
      // A new caller. The sentence is the same whether or not a record exists elsewhere.
      await recordRead(db, 'patient', undefined, {
        via: 'voice',
        outcome: 'none',
        upcomingAppointments: 0,
        lineAppointments: 0,
        visitHistory: false,
      });
      return body.fullName === undefined
        ? success('Could I take your full name, please?', unnamed(true))
        : success('Thank you.', unnamed(false));
    }

    const match = narrowPatients(rows, body.fullName);
    const ownerId = match.kind === 'one' ? match.id : undefined;
    const timeZone = await appointmentRepository.organisationTimeZone(db, organisationId);
    const bookings = await lineBookings(
      db,
      organisationId,
      rows.map((row) => row.id),
      now,
      timeZone,
    );
    const theirs = bookings.filter((b) => b.patientId === ownerId);
    /**
     * THE STORED NAME AND THE SUMMARY, IN `data` ONLY (D-025, both amendments). Given to the
     * agent when exactly one record on the caller's own line matches. Otherwise the name is
     * null, and the summary is "" or, on a small shared line, only the names on it
     * (`lineNames`): never what anyone on it is seen for. The visit history is read only
     * for the one matched record.
     */
    const owner = rows.find((row) => row.id === ownerId);
    const fullName = owner?.fullName ?? null;
    const names = owner === undefined ? lineNames(rows) : [];
    const patientContext =
      owner === undefined
        ? lineNamesContext(names)
        : patientContextOf(
            owner.fullName,
            await repository.visitHistory(db, organisationId, owner.id),
            theirs,
            timeZone,
            clinicDayOf(now, timeZone),
          );

    /**
     * Audited as a read of patient data, because that is what it is: somebody rang and the
     * platform looked them up. No number and no name in the row, per rule 5.
     */
    await recordRead(db, 'patient', ownerId, {
      via: 'voice',
      outcome: match.kind,
      upcomingAppointments: theirs.length,
      lineAppointments: bookings.length,
      visitHistory: ownerId !== undefined,
    });

    if (theirs.length > 0) {
      // Found. The stored name is handed over in `data`, and the message still does not say it.
      return success(`Thank you. ${spokenUpcoming(theirs)}`, {
        found: true,
        needsName: false,
        fullName,
        patientContext,
        upcoming: asUpcoming(theirs, ownerId),
      });
    }

    if (bookings.length > 0) {
      /**
       * The name settled nothing, or settled a record with nothing booked, while the line has
       * bookings (D-025). Their days and times are read back, NEVER the names: a family
       * shares the phone, and whoever holds it is usually calling about one of them.
       */
      return success(`Thank you. ${spokenLineBookings(bookings)}`, {
        found: match.kind === 'one',
        needsName: false,
        fullName,
        patientContext,
        onThisNumber: true,
        upcoming: asUpcoming(bookings, ownerId),
      });
    }

    if (match.kind === 'several') {
      // A small family's names are listed so the agent can ask which one (see `lineNames`).
      return names.length === 0
        ? success('Could I take the full name of the patient, please?', unnamed(true))
        : success(
            `This number has these patients registered: ${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}. Ask which of them this call is about, or whether it is for someone new.`,
            { ...unnamed(true), patientContext },
          );
    }

    if (match.kind === 'none') {
      return body.fullName === undefined
        ? success('Could I take your full name, please?', unnamed(true))
        : success('Thank you.', unnamed(false));
    }

    return success(`Thank you. ${spokenUpcoming([])}`, {
      found: true,
      needsName: false,
      fullName,
      patientContext,
      upcoming: [],
    });
  });
};

/**
 * Whether the caller has a record, and what the agent may know about them.
 *
 * TIMED AND LOGGED, because this runs before the greeting and its latency is what a caller
 * hears as silence. The log line carries outcomes, counts and the clinic's id only (rule 4):
 * no number, masked or not, and no name. Which call it was is in the request's own log.
 */
export const lookupPatient = async (
  identity: VoiceAgentIdentity,
  body: LookupPatientBody,
  now: Date = new Date(),
): Promise<ToolEnvelope<LookupData>> => {
  const started = performance.now();
  const envelope = await findCaller(identity, body, now);

  logger.info(
    {
      tool: '/lookup-patient',
      organisationId: identity.organisationId,
      found: envelope.data?.found ?? false,
      needsName: envelope.data?.needsName ?? false,
      hasName: (envelope.data?.fullName ?? null) !== null,
      contextLength: envelope.data?.patientContext.length ?? 0,
      ms: Math.round(performance.now() - started),
    },
    'voice tool looked up the caller',
  );

  return envelope;
};

/** How many days from today the call's start reads free times for (client decision, 2026-12-28). */
const CONTEXT_DAYS = 7;

/** At most this many doctors' days are read at the start. Beyond it the agent asks a day. */
const CONTEXT_DOCTORS_MAX = 3;

type DayPlan = { readonly doctor: DoctorRow; readonly serviceId: string };

type DayAvailability = Awaited<ReturnType<typeof appointments.availability>>;

/** Why a day has no free time, in the words the context uses. */
const EMPTY_DAY: Record<string, string> = {
  CLINIC_CLOSED: 'clinic closed',
  DOCTOR_NOT_WORKING: 'the doctor is not in',
  FULLY_BOOKED: 'fully booked',
  DAY_IN_THE_PAST: 'already passed',
  BEYOND_MAXIMUM_ADVANCE: 'too far ahead to book',
  HOURS_NOT_COLLECTED: 'not known',
};

/** "Monday 29 December: free between 9:15 AM and 10:15 AM", or why nothing is free. */
const contextDay = (result: DayAvailability, on: string, today: boolean): string => {
  const label = today ? `Today, ${on}` : on;
  if (result.slots.length > 0) {
    return `${label}: free ${freeStretches(result.slots).join(', and ')}`;
  }
  const why =
    today && result.reason === 'FULLY_BOOKED'
      ? 'nothing free for the rest of today'
      : (EMPTY_DAY[result.reason ?? ''] ?? 'nothing free');
  return `${label}: ${why}`;
};

/**
 * The doctors whose consultations the call's start reads, each with the consultation THIS
 * line would book: the matched patient's own, a new caller's first visit, or the longest when
 * a shared line has not said who it is (see `consultationForCaller`).
 */
const contextPlans = async (
  db: TenantDb,
  organisationId: string,
  body: LookupPatientBody,
  today: ClinicDay,
  timeZone: string,
): Promise<readonly DayPlan[]> => {
  const targets = await repository.resolvableTargets(db, organisationId);
  const plans: DayPlan[] = [];

  for (const doctor of targets.doctors) {
    if (plans.length === CONTEXT_DOCTORS_MAX) {
      break;
    }
    const choice = resolveDoctorService(targets, doctor, { consultation: true });
    if (!choice.ok || choice.value.kind !== 'consultation') {
      continue;
    }
    const service = await consultationForCaller(
      db,
      organisationId,
      choice.value,
      { callerNumber: body.callerNumber },
      today,
      timeZone,
      longestConsultation(targets, choice.value),
    );
    if (service.ok) {
      plans.push({ doctor, serviceId: service.value.id });
    }
  }

  return plans;
};

/**
 * WHAT THE AGENT KNOWS OF THE CLINIC FROM THE FIRST WORD (client decision, 2026-12-28).
 *
 * Asked for "Sunday", the agent put three questions to the caller before it learned the clinic
 * is shut on Sundays, and checked one day at a time for a time it could have known was never
 * possible. The call's start now hands over, in one sentence the prompt keeps: the clinic's
 * name and address, its week and the doctor's, the free consultation times of the next
 * `CONTEXT_DAYS` days, and every fee. Clinic data only: no patient's name or record is in it,
 * so D-025 is unchanged.
 *
 * A failure here is logged and gives "", never a failed call: the greeting must still play,
 * and the agent then asks the tools as it did before.
 */
const clinicContext = async (
  identity: VoiceAgentIdentity,
  body: LookupPatientBody,
  now: Date,
): Promise<string> => {
  const principal = voicePrincipal(identity);
  requirePermission('clinic_settings', 'read', principal);
  requirePermission('appointments', 'read', principal);
  const organisationId = organisationInScope(principal, undefined);

  const setup = await withOrganisationScope(
    principal,
    organisationId,
    'voice.clinic-context',
    async (db) => {
      const clinic = await repository.clinicInformation(db, organisationId);
      if (clinic === null) {
        return null;
      }
      const today = clinicDayOf(now, clinic.timezone);
      const plans = clinic.hoursCollected
        ? await contextPlans(db, organisationId, body, today, clinic.timezone)
        : [];
      return { clinic, today, plans };
    },
  );

  if (setup === null) {
    return '';
  }

  const { clinic, today, plans } = setup;

  /**
   * HOURS BUT NO FREE TIMES (2026-12-30). A clinic with its hours collected and no doctor whose
   * consultation can be planned gets no free times in the context, so every call starts with
   * the agent knowing of none, and nothing else says why. Logged by the clinic's id only.
   */
  if (clinic.hoursCollected && plans.length === 0) {
    logger.warn(
      { organisationId },
      'voice context has the clinic hours but no doctor consultation to offer free times for',
    );
  }

  const days = Array.from({ length: CONTEXT_DAYS }, (_, index) => addDays(today, index));

  // Every day of every doctor at once: this runs before the greeting, so it is silence.
  const read = await Promise.all(
    plans.flatMap((plan) =>
      days.map(async (day) => ({
        plan,
        day,
        result: await appointments.availability(
          principal,
          undefined,
          { doctorId: plan.doctor.id, serviceId: plan.serviceId, date: day },
          now,
        ),
      })),
    ),
  );

  const named = plans.length > 1;
  const free = plans
    .map((plan) => {
      const lines = read
        .filter((entry) => entry.plan === plan)
        .map((entry) => contextDay(entry.result, spokenDay(entry.day), entry.day === today))
        .join('; ');
      return named ? `${plan.doctor.fullName}: ${lines}` : lines;
    })
    .join('. ');

  const address = addressOf(clinic);
  const clock = clinicClock(now, clinic.timezone);

  return [
    `Clinic: ${clinic.name}.`,
    address === '' ? '' : `Address: ${address}.`,
    `Opening hours: ${hoursSentence(clinic)}`,
    free === ''
      ? ''
      : `Free consultation times for the next ${String(CONTEXT_DAYS)} days: ${free}. These are the only free times known: for a day not listed here, call check_availability.`,
    `Fees: ${feesSentence(clinic)}`,
    `Today is ${spokenDay(today)} and the time now is ${spokenTime(clock)}.`,
  ]
    .filter((part) => part !== '')
    .join(' ');
};

/**
 * The call's start, before the greeting: who is calling (exactly `lookupPatient`) and what the
 * agent knows of the clinic (`clinicContext`), read at the same time.
 *
 * TIMED AND LOGGED like `lookupPatient`, with the context's length and never its words.
 */
export const identifyCaller = async (
  identity: VoiceAgentIdentity,
  body: LookupPatientBody,
  now: Date = new Date(),
): Promise<ToolEnvelope<LookupData & { readonly clinicContext: string }>> => {
  const started = performance.now();
  const [caller, context] = await Promise.all([
    findCaller(identity, body, now),
    clinicContext(identity, body, now).catch((error: unknown) => {
      logger.error(
        { err: error, organisationId: identity.organisationId },
        'voice clinic context could not be read',
      );
      return '';
    }),
  ]);

  logger.info(
    {
      tool: '/identify-caller',
      organisationId: identity.organisationId,
      found: caller.data?.found ?? false,
      needsName: caller.data?.needsName ?? false,
      contextLength: caller.data?.patientContext.length ?? 0,
      clinicContextLength: context.length,
      ms: Math.round(performance.now() - started),
    },
    'voice tool identified the caller',
  );

  return {
    ...caller,
    data: caller.data === null ? null : { ...caller.data, clinicContext: context },
  };
};

/**
 * The day the agent sent, resolved, or a logged refusal naming what could not be read.
 *
 * THE VALUE IS LOGGED, and that is deliberate: it is a day the agent wrote, never a name, a
 * number or a date of birth, and without it the first failed calls (2026-11-23) could only be
 * diagnosed as "the date was refused". It is capped by the schema at 40 characters.
 */
/**
 * The longest of the consultations a choice could become, to read a day's times before the
 * caller is settled: a time with room for the longest has room for any of them.
 */
const longestConsultation = (
  targets: repository.ResolvableTargets,
  choice: ServiceChoice,
): { readonly id: string } | undefined => {
  if (choice.kind !== 'consultation') {
    return undefined;
  }
  const ids = new Set(choice.services.map(({ id }) => id));
  return targets.services
    .filter((service) => ids.has(service.id))
    .reduce<ServiceRow | undefined>(
      (longest, service) =>
        longest === undefined || service.durationMinutes > longest.durationMinutes
          ? service
          : longest,
      undefined,
    );
};

/**
 * The consultation an availability check is for, worked out from the caller's own line.
 *
 * `unsettled` is what to read when the line cannot say who the caller is yet. AVAILABILITY
 * DOES NOT WAIT FOR A NAME (2026-12-28): asked "who is the patient?" before any time was
 * offered, a caller on a family's number was asked for a name they had not been asked to
 * choose yet. The times are read for the longest consultation instead, and the booking
 * settles who it is for, as it always has.
 */
const consultationForCaller = async (
  db: TenantDb,
  organisationId: string,
  choice: ServiceChoice,
  caller: {
    readonly callerNumber?: string | undefined;
    readonly fullName?: string | undefined;
    readonly newPatient?: boolean | undefined;
    readonly angiography?: boolean | undefined;
  },
  today: ClinicDay,
  timeZone: string,
  unsettled?: { readonly id: string },
): Promise<Resolved<{ readonly id: string }>> => {
  const line = callerLine(caller.callerNumber);
  const patient =
    line === null ? null : await matchPatient(db, organisationId, line, caller.fullName);
  const history = await visitHistoryOf(
    db,
    organisationId,
    patient,
    caller.newPatient,
    today,
    timeZone,
  );

  if (!history.ok) {
    return unsettled === undefined ? history : { ok: true, value: unsettled };
  }
  return serviceToBook(choice, history.value, caller.angiography);
};

const UNREADABLE_DAY =
  'Which day would you like? You can say today, tomorrow, a day of the week, or a date.';

const readDay = (value: string, today: ClinicDay): ClinicDay | undefined => {
  const day = resolveSpokenDay(value, today);

  if (day === undefined) {
    logger.warn({ unreadableDay: value, today }, 'voice tool could not read the day');
  }

  return day;
};

type DayToBook =
  { readonly ok: true; readonly day: ClinicDay } | { readonly ok: false; readonly ask: string };

/**
 * The day a caller wants to check, book or move to, with the model's slips caught
 * (`readBookableDay`). A mismatch or a passed date is answered with the day or days the
 * caller can choose, never guessed. Logged by kind and spelling only: a day is not patient data.
 */
const readDayToBook = (value: string, today: ClinicDay): DayToBook => {
  const read = readBookableDay(value, today);

  if (read.kind === 'day') {
    return { ok: true, day: read.day };
  }

  if (read.kind === 'unreadable') {
    logger.warn({ unreadableDay: value, today }, 'voice tool could not read the day');
    return { ok: false, ask: UNREADABLE_DAY };
  }

  logger.info(
    { dayProblem: read.kind, requestedDay: value, today },
    'voice tool caught a day slip',
  );

  if (read.kind === 'weekday-mismatch') {
    return {
      ok: false,
      ask: `The day and the date do not match. Do you mean ${spokenDay(read.dated)}, or ${spokenDay(read.coming)}?`,
    };
  }

  return {
    ok: false,
    ask:
      read.coming === undefined
        ? `${spokenDay(read.day)} has already passed. Which day would you like?`
        : `${spokenDay(read.day)} has already passed. Do you mean ${spokenDay(read.coming)}?`,
  };
};

type OfferedSlot = { readonly startAt: string; readonly endAt: string; readonly label: string };

/**
 * The day's free slots as spoken stretches: "between 11:00 AM and 12:45 PM", or "at 5:00 PM".
 *
 * NOT THE FIRST THREE SLOTS. The first real call (2026-11-23) heard three times and "and
 * more", and the agent told the caller nothing else was free. Every stretch is named, so the
 * whole day is in the sentence. A stretch breaks where one slot does not reach the next
 * (a break, or a booked slot), and it names the last START time, which is what can be booked.
 */
const freeStretches = (slots: readonly OfferedSlot[]): readonly string[] => {
  const stretches: { first: OfferedSlot; last: OfferedSlot }[] = [];

  for (const slot of slots) {
    const current = stretches.at(-1);

    if (current !== undefined && Date.parse(slot.startAt) <= Date.parse(current.last.endAt)) {
      current.last = slot;
    } else {
      stretches.push({ first: slot, last: slot });
    }
  }

  return stretches.map(({ first, last }) =>
    first === last
      ? `at ${spokenTime(first.label)}`
      : `between ${spokenTime(first.label)} and ${spokenTime(last.label)}`,
  );
};

/**
 * The slots as the agent is handed them: the clinic-local label it sends back to `book`, and
 * the same time as it should be said. Nothing else.
 *
 * NO UTC INSTANTS AND NO IDS. The engine's slots carry `startAt` and `endAt` in UTC, and on
 * 2026-11-24 the agent read `11:30Z` and `14:00Z` beside the 17:00 and 19:30 labels and
 * offered the caller "11 AM and 2 PM", a time in the clinic's break. A field the agent must
 * not use is a field it will eventually use, so it is not sent.
 */
const agentSlots = (
  slots: readonly OfferedSlot[],
): readonly { readonly label: string; readonly spoken: string }[] =>
  slots.map((slot) => ({ label: slot.label, spoken: spokenTime(slot.label) }));

export const checkAvailability = async (
  identity: VoiceAgentIdentity,
  body: CheckAvailabilityBody,
  now: Date = new Date(),
): Promise<ToolEnvelope<unknown>> => {
  const principal = voicePrincipal(identity);
  requirePermission('appointments', 'read', principal);
  const organisationId = organisationInScope(principal, undefined);

  const chosen = await withOrganisationScope(
    principal,
    organisationId,
    'voice.resolve-targets',
    async (db) => {
      const targets = await repository.resolvableTargets(db, organisationId);
      const timeZone = await appointmentRepository.organisationTimeZone(db, organisationId);
      const picked = pickDoctorAndService(targets, body);
      const today = clinicDayOf(now, timeZone);

      /**
       * A consultation's length depends on which one it is, so the caller's line decides it
       * here exactly as it will when they book. An ordinary service reads no patient at all.
       */
      const service: Resolved<{ readonly id: string }> = !picked.ok
        ? picked
        : picked.choice.kind === 'service'
          ? { ok: true, value: picked.choice.service }
          : await consultationForCaller(
              db,
              organisationId,
              picked.choice,
              body,
              today,
              timeZone,
              longestConsultation(targets, picked.choice),
            );

      return {
        day: readDayToBook(body.date, today),
        today,
        clock: clinicClock(now, timeZone),
        picked,
        service,
      };
    },
  );

  const unresolved = !chosen.picked.ok
    ? { about: chosen.picked.about, ask: chosen.picked.ask }
    : !chosen.service.ok
      ? { about: 'service' as const, ask: chosen.service.ask }
      : !chosen.day.ok
        ? { about: 'day' as const, ask: chosen.day.ask }
        : undefined;

  if (unresolved !== undefined || !chosen.picked.ok || !chosen.service.ok || !chosen.day.ok) {
    const ask = unresolved?.ask ?? UNREADABLE_DAY;

    // Names of treatments and spellings of days, never a caller's details.
    logger.info(
      {
        unresolved: unresolved?.about ?? 'day',
        requestedDay: body.date,
        requestedService: body.serviceName ?? body.serviceId ?? null,
        today: chosen.today,
        clock: chosen.clock,
      },
      'voice availability could not be checked',
    );

    // The agent has no calendar: even a refusal tells it what day it is.
    return refusal(
      `${ask} (Today is ${spokenDay(chosen.today)}, and the time now is ${spokenTime(chosen.clock)}.)`,
    );
  }

  const result = await appointments.availability(
    principal,
    undefined,
    {
      doctorId: chosen.picked.doctor.id,
      serviceId: chosen.service.value.id,
      date: chosen.day.day,
    },
    now,
  );
  const on = spokenDay(chosen.day.day);
  // The doctor's whole week, so one day's answer also says what is possible on any day.
  const week = doctorWeek(chosen.picked.doctor.workingHours);
  const isToday = chosen.day.day === chosen.today;
  const when = isToday ? `Today, ${on}, at ${spokenTime(chosen.clock)},` : `On ${on}`;

  // Dates and counts only: what was asked and what was found, so a call can be diagnosed.
  logger.info(
    {
      requestedDay: body.date,
      requestedService: body.serviceName ?? body.serviceId ?? null,
      resolvedDay: chosen.day.day,
      today: chosen.today,
      clock: chosen.clock,
      reason: result.reason,
      slotCount: result.slots.length,
      firstSlot: result.slots[0]?.label ?? null,
      lastSlot: result.slots.at(-1)?.label ?? null,
    },
    'voice availability answered',
  );

  if (result.slots.length === 0) {
    /**
     * The engine's reason, turned into something speakable. `HOURS_NOT_COLLECTED` is the
     * one that must never be spoken as "we are closed": nobody has told the platform the
     * clinic's hours, and asserting a closure on that basis would turn a configuration gap
     * into a patient being sent away.
     */
    /**
     * WHAT IS TRUE OF THE DAY, THEN THE WEEK, THEN THE QUESTION (2026-12-28). "Sunday: the
     * clinic is closed that day. Would another day suit you?" left a caller to guess which
     * days are open, with the doctor's week said after the question. The week now comes first.
     */
    const [statement, question] =
      result.reason === 'HOURS_NOT_COLLECTED'
        ? ['I cannot check the diary for that day.', 'I can have somebody call you back.']
        : result.reason === 'CLINIC_CLOSED'
          ? ['The clinic is closed that day.', 'Which other day would you like?']
          : result.reason === 'DOCTOR_NOT_WORKING'
            ? ['The doctor is not in that day.', 'Which other day would you like?']
            : result.reason === 'DAY_IN_THE_PAST'
              ? ['That day has already passed.', 'Which day would you like?']
              : result.reason === 'BEYOND_MAXIMUM_ADVANCE'
                ? [
                    'That is further ahead than the clinic books.',
                    'Could we look at something sooner?',
                  ]
                : ['There is nothing free that day.', 'Which other day would you like?'];

    // Not when the hours were never collected: then nothing about the week is known.
    const weekToo = result.reason === 'HOURS_NOT_COLLECTED' ? '' : week;
    const emptyToday = isToday && result.reason === 'FULLY_BOOKED';
    const said = emptyToday
      ? `Nothing is free for the rest of today, ${on}.${weekToo} Which other day would you like?`
      : `${on}: ${statement}${weekToo} ${question}`;

    return success(said, {
      date: chosen.day.day,
      day: on,
      today: chosen.today,
      now: chosen.clock,
      slots: [],
      reason: result.reason,
    });
  }

  return success(
    `${when} there are free times ${freeStretches(result.slots).join(', and ')}.${exactTimes(result.slots.map((slot) => slot.label))}${week} Offer only these. Which time would you like?`,
    {
      date: result.date,
      day: on,
      today: chosen.today,
      now: chosen.clock,
      slots: agentSlots(result.slots),
      reason: null,
    },
  );
};

/**
 * A refused time, answered with the times that ARE free that day.
 *
 * A bare "that time is not available" left the agent to invent the next offer, and on
 * 2026-11-24 it then told the caller the move had been made. The refusal now carries the
 * day's real free times, so the next thing the agent says can come from the clinic's diary.
 */
const stillFree = async (
  identity: VoiceAgentIdentity,
  error: SlotUnavailableError,
  target: CheckAvailabilityBody,
  now: Date,
): Promise<ToolEnvelope<never>> => {
  const refused = error.detail ?? 'That time is not available.';
  const offered = await checkAvailability(identity, target, now);

  return refusal(offered.ok ? `${refused} ${offered.message}` : refused);
};

/**
 * The idempotency key for a write the agent makes.
 *
 * The provider's call id and tool call id if it sent them, otherwise the
 * `Idempotency-Key` header, otherwise nothing. Nothing is the honest answer rather than a
 * composed-from-the-body key: a key built from the patient and the time would make a
 * deliberate second booking for the same slot look like a retry, and whether Sarvam sends
 * either identifier is an open question in the contract document.
 */
const idempotencyKey = (
  body: { readonly callId?: string | undefined; readonly toolCallId?: string | undefined },
  header: string | undefined,
): string | undefined => {
  if (body.callId !== undefined && body.toolCallId !== undefined) {
    return `voice:${body.callId}:${body.toolCallId}`;
  }

  return header;
};

/** An existing booking answered as the result of this request, with nothing written. */
const replayOf = (
  row: { readonly id: string; readonly startAt: Date; readonly endAt: Date },
  timeZone: string,
) => ({
  ok: true as const,
  on: spokenDay(clinicDayOf(row.startAt, timeZone)),
  booking: {
    appointmentId: row.id,
    startAt: row.startAt.toISOString(),
    endAt: row.endAt.toISOString(),
    replayed: true,
  },
});

/**
 * The booking the caller already holds at the slot they were just refused, if any.
 *
 * A read in a scope of its own, because the refused booking's transaction has rolled back.
 * The patient is found the same way the booking found them, by the line and the name.
 */
const heldByCaller = async (
  principal: ReturnType<typeof voicePrincipal>,
  organisationId: string,
  line: string,
  fullName: string | undefined,
  slot: { readonly doctorId: string; readonly startAt: Date },
) =>
  withOrganisationScope(principal, organisationId, 'voice.book.replay', async (db) => {
    const patient = await matchPatient(db, organisationId, line, fullName);

    if (patient.kind !== 'one') {
      return null;
    }

    const held = await appointmentRepository.findHeldSlot(db, organisationId, {
      patientId: patient.id,
      ...slot,
    });

    return held === null
      ? null
      : replayOf(held, await appointmentRepository.organisationTimeZone(db, organisationId));
  });

export const book = async (
  identity: VoiceAgentIdentity,
  body: BookBody,
  header: string | undefined,
  now: Date = new Date(),
): Promise<ToolEnvelope<unknown>> => {
  const principal = voicePrincipal(identity);
  requirePermission('appointments', 'write', principal);
  const organisationId = organisationInScope(principal, undefined);

  const line = callerLine(body.callerNumber);
  const spoken = body.phone === undefined ? undefined : callerPhone(body.phone);

  if (spoken === null) {
    return refusal('I could not make out that number. Could you say it again, digit by digit?');
  }

  /**
   * The number a NEW patient's record is FOUND by: their own line when we can see it,
   * otherwise one they spoke, so a withheld line does not cost them the appointment.
   */
  const contact = line ?? spoken ?? null;

  if (contact === null) {
    return refusal('Could I take a number the clinic can reach you on?');
  }

  /**
   * A different number the caller gave, kept as the record's CONTACT number: the clinic can
   * ring the patient on it, and it is never searched, so it cannot reach anybody else's
   * record. A son booking for his father finds the booking from his own line, and the clinic
   * reaches the father on his.
   */
  const contactPhone = line !== null && spoken !== undefined && spoken !== line ? spoken : null;

  const key = idempotencyKey(body, header);

  /** The doctor and start this request tried to book, kept for the check after a refusal. */
  let attempted: { readonly doctorId: string; readonly startAt: Date } | undefined;

  /**
   * ONE TRANSACTION, from resolving the caller to the booking (Feature 3 review, I4).
   *
   * A new caller's record used to be created in a transaction of its own and the booking in
   * another, so a booking the slot engine refused left the record
   * behind: ten new callers racing for one slot left nine patients with no appointment, and
   * one caller retried ten times became nine records. Here a refused booking throws, the
   * transaction rolls back, and the record goes with it.
   */
  const outcome = await withOrganisationScope(
    principal,
    organisationId,
    'voice.book',
    async (db) => {
      const timeZone = await appointmentRepository.organisationTimeZone(db, organisationId);

      // Read before anything is created, so an unreadable day leaves no patient record behind.
      const read = readDayToBook(body.date, clinicDayOf(now, timeZone));

      if (!read.ok) {
        return { ok: false as const, ask: read.ask };
      }
      const { day } = read;

      /**
       * A replay is answered before anything is created. Without this a retried booking from a
       * line we cannot see would make a new record and only then discover the booking exists.
       */
      if (key !== undefined) {
        const replay = await appointmentRepository.findByIdempotencyKey(db, organisationId, key);

        if (replay !== null) {
          return replayOf(replay, timeZone);
        }
      }

      const targets = await repository.resolvableTargets(db, organisationId);
      const picked = pickDoctorAndService(targets, body);
      if (!picked.ok) {
        return { ok: false as const, ask: picked.ask };
      }
      const { doctor, choice } = picked;

      /**
       * THE DOCTOR'S LOCK, BEFORE THE CALLER IS LOOKED UP OR CREATED (D-026). A copy of this
       * request arriving while the first is still being written waits here, then finds the
       * patient and the booking the first made, below. Without it a slot with room for several
       * would take both copies, and a new caller would become two records.
       */
      await lockDoctorTimeline(db, organisationId, doctor.id);

      const patient =
        line === null
          ? ({ kind: 'none', lineHasPatients: false } as const)
          : await matchPatient(db, organisationId, line, body.fullName);

      if (patient.kind === 'several') {
        return { ok: false as const, ask: whichPatient(patient.names) };
      }

      if (patient.kind === 'none' && body.fullName === undefined) {
        return { ok: false as const, ask: 'Could I take the patient’s full name, please?' };
      }

      /**
       * ASKED, NOT ASSUMED. The line has patients and the name matched none of them: a family
       * member, or the same person whose name was heard differently. Creating a record on a
       * guess made one caller three patients (2026-11-24). The stored names are not said:
       * whoever holds the phone may not be any of them.
       */
      if (patient.kind === 'none' && patient.lineHasPatients && body.newPatient !== true) {
        return { ok: false as const, ask: NEW_OR_REGISTERED };
      }

      /**
       * WHICH CONSULTATION, ONCE THE CALLER IS KNOWN (client requirements, 2026-12-10), and
       * before any record is made, so a consultation the clinic cannot offer leaves none behind.
       */
      // An ordinary service is booked as named, and reads no history.
      const history: Resolved<VisitHistory> =
        choice.kind === 'service'
          ? { ok: true, value: { kind: 'first' } }
          : await visitHistoryOf(
              db,
              organisationId,
              patient,
              body.newPatient,
              clinicDayOf(now, timeZone),
              timeZone,
            );
      const service = history.ok ? serviceToBook(choice, history.value, body.angiography) : history;
      if (!service.ok) {
        return { ok: false as const, ask: service.ask };
      }

      /**
       * A new caller gets a record before the booking, which is a write the agent is granted
       * (`patients: rw` in the matrix) because the alternative is an agent that cannot book for
       * anybody new. It is a CREATE only: there is no tool that edits an existing record.
       */
      const patientId =
        patient.kind === 'one'
          ? patient.id
          : (
              await patients.createWithin(db, principal, organisationId, {
                fullName: body.fullName ?? '',
                phone: contact,
                contactPhone,
                dateOfBirth: null,
                notes: null,
                // Where they live, as they said it. Only on a new record: no tool edits a patient.
                ...(body.area === undefined ? {} : { area: body.area }),
                ...(body.city === undefined ? {} : { city: body.city }),
              })
            ).patientId;

      const startAt = zonedTimeToUtc(day, minuteOfDay(body.time), timeZone);
      attempted = { doctorId: doctor.id, startAt };

      /**
       * A REPEATED REQUEST WITH NO KEY (2026-11-25). Sarvam sends no call or tool-call id, so a
       * `book` it sent twice arrived as two bookings: the first held the slot, the second was
       * refused by it, and the caller was told their own appointment was "no longer
       * available" and booked a second one. A patient already holding this doctor at this
       * minute is that earlier copy, so it is answered as a replay.
       */
      if (patient.kind === 'one') {
        const held = await appointmentRepository.findHeldSlot(db, organisationId, {
          patientId,
          doctorId: doctor.id,
          startAt,
        });

        if (held !== null) {
          return replayOf(held, timeZone);
        }
      }

      const booking = await appointments.bookWithin(
        db,
        principal,
        organisationId,
        {
          patientId,
          doctorId: doctor.id,
          serviceId: service.value.id,
          startAt: startAt.toISOString(),
          // The caller's answers, kept for the desk. Absent is not asked, never a "no".
          ...(body.bloodReport === undefined ? {} : { bloodReport: body.bloodReport }),
          ...(body.angiography === undefined ? {} : { angiography: body.angiography }),
          ...(body.otherReports === undefined ? {} : { otherReports: body.otherReports }),
        },
        {
          source: SOURCE,
          idempotencyKey: key,
          ...(body.minor === undefined ? {} : { minorStated: body.minor }),
        },
      );

      return { ok: true as const, on: spokenDay(day), booking };
    },
  ).catch(async (error: unknown) => {
    if (!(error instanceof SlotUnavailableError)) {
      throw error;
    }

    /**
     * A backstop for the same repeat. Under the doctor's lock the check above finds the earlier
     * copy, so a refusal here is ordinarily a full slot, and this read confirms the caller holds
     * nothing at it before they are told so.
     */
    const held =
      attempted === undefined || line === null
        ? null
        : await heldByCaller(principal, organisationId, line, body.fullName, attempted);

    return held ?? { ok: false as const, slotUnavailable: error };
  });

  if (!outcome.ok) {
    return 'slotUnavailable' in outcome
      ? stillFree(
          identity,
          outcome.slotUnavailable,
          {
            date: body.date,
            doctorId: body.doctorId,
            doctorName: body.doctorName,
            serviceId: body.serviceId,
            serviceName: body.serviceName,
            // The same consultation, so the times offered instead are ones it can take.
            consultation: body.consultation,
            angiography: body.angiography,
            callerNumber: body.callerNumber,
            fullName: body.fullName,
            newPatient: body.newPatient,
          },
          now,
        )
      : refusal(outcome.ask);
  }

  const { booking, on } = outcome;

  /**
   * A REQUEST, NOT A CONFIRMATION (client feedback 1.4, 2026-12-09). The agent's booking is
   * saved as SCHEDULED, which the dashboard shows as Pending until reception confirms it, so
   * the caller is told the request went to reception and that they will be called. The slot
   * is still held: `ok` stays true and the data still carries the appointment.
   */
  return success(
    `Your request for ${on} at ${spokenTime(body.time)} has been sent to the reception. They will call you to confirm it. ${
      booking.replayed ? 'That request was already sent, so nothing has changed.' : ''
    }`.trim(),
    {
      appointmentId: booking.appointmentId,
      startAt: booking.startAt,
      endAt: booking.endAt,
      replayed: booking.replayed,
      day: on,
    },
  );
};

type Located =
  | {
      readonly ok: true;
      readonly appointmentId: string;
      readonly doctorId: string;
      readonly serviceId: string | null;
      /** Set when reception has confirmed it: the last day it may move to. */
      readonly lastMoveDay: ClinicDay | null;
    }
  | { readonly ok: false; readonly ask: string };

/**
 * Which appointment a reschedule or cancel acts on: one booked on the CALLER'S OWN LINE.
 *
 * PICKED BY ITS DAY, NOT BY A NAME (D-025). The agent cannot see ids, so it names the booking
 * the way the caller does: `currentDate`, and `currentTime` when two fall on one day. The
 * name only breaks a tie the day leaves. Nothing is acted on unless exactly one booking is
 * left; otherwise the caller is asked, with the line's days and times read back.
 *
 * No line, or a line with nothing booked, or an `appointmentId` that is not one of that line's
 * upcoming appointments, are all the same answer, a call back. Saying which would tell a
 * caller something about a record they have not shown they own.
 */
const locateAppointment = async (
  identity: VoiceAgentIdentity,
  body: {
    readonly callerNumber?: string | undefined;
    readonly appointmentId?: string | undefined;
    readonly fullName?: string | undefined;
    readonly currentDate?: string | undefined;
    readonly currentTime?: string | undefined;
  },
  now: Date,
): Promise<Located> => {
  const line = callerLine(body.callerNumber);

  if (line === null) {
    return { ok: false, ask: CALL_BACK };
  }

  const principal = voicePrincipal(identity);
  const organisationId = organisationInScope(principal, undefined);

  return withOrganisationScope(
    principal,
    organisationId,
    'voice.locate-appointment',
    async (db): Promise<Located> => {
      const rows = await patientRepository.findByExactPhone(db, organisationId, line);

      if (rows.length === 0) {
        return { ok: false, ask: CALL_BACK };
      }

      const timeZone = await appointmentRepository.organisationTimeZone(db, organisationId);
      const bookings = await lineBookings(
        db,
        organisationId,
        rows.map((row) => row.id),
        now,
        timeZone,
      );

      if (bookings.length === 0) {
        return { ok: false, ask: CALL_BACK };
      }

      const found = (row: LineBooking): Located => ({
        ok: true,
        appointmentId: row.appointmentId,
        doctorId: row.doctorId,
        serviceId: row.serviceId,
        lastMoveDay: row.lastMoveDay,
      });

      if (body.appointmentId !== undefined) {
        const chosen = bookings.find((row) => row.appointmentId === body.appointmentId);
        return chosen === undefined ? { ok: false, ask: CALL_BACK } : found(chosen);
      }

      let pool = bookings;

      if (body.currentDate !== undefined) {
        const day = readDay(body.currentDate, clinicDayOf(now, timeZone));
        const onDay = day === undefined ? [] : pool.filter((row) => row.date === day);

        if (onDay.length === 0) {
          const said = day === undefined ? 'on that day' : `on ${spokenDay(day)}`;
          return {
            ok: false,
            ask: `I cannot see an appointment on this number ${said}. ${spokenLineBookings(bookings)}`,
          };
        }

        pool = onDay;
      }

      if (body.currentTime !== undefined && pool.length > 1) {
        const atTime = pool.filter((row) => row.time === body.currentTime);
        pool = atTime.length > 0 ? atTime : pool;
      }

      if (pool.length > 1 && body.fullName !== undefined) {
        const match = narrowPatients(rows, body.fullName);
        const named = match.kind === 'one' ? pool.filter((row) => row.patientId === match.id) : [];
        pool = named.length > 0 ? named : pool;
      }

      if (pool.length === 1 && pool[0] !== undefined) {
        return found(pool[0]);
      }

      return {
        ok: false,
        ask: `There is more than one appointment on this number, ${spokenWhen(pool)}. Which one should I change?`,
      };
    },
  );
};

export const reschedule = async (
  identity: VoiceAgentIdentity,
  body: RescheduleBody,
  now: Date = new Date(),
): Promise<ToolEnvelope<unknown>> => {
  const principal = voicePrincipal(identity);
  requirePermission('appointments', 'write', principal);
  const organisationId = organisationInScope(principal, undefined);

  const located = await locateAppointment(identity, body, now);

  if (!located.ok) {
    return refusal(located.ask);
  }

  const timeZone = await withOrganisationScope(
    principal,
    organisationId,
    'voice.clinic-zone',
    (db) => appointmentRepository.organisationTimeZone(db, organisationId),
  );

  const read = readDayToBook(body.date, clinicDayOf(now, timeZone));

  if (!read.ok) {
    return refusal(read.ask);
  }
  const { day } = read;

  const startAt = zonedTimeToUtc(day, minuteOfDay(body.time), timeZone);

  let result: Awaited<ReturnType<typeof appointments.reschedule>>;

  try {
    result = await appointments.reschedule(
      principal,
      undefined,
      located.appointmentId,
      { startAt: startAt.toISOString(), reason: 'Moved by the voice agent' },
      now,
      { actorSource: SOURCE },
    );
  } catch (error) {
    /**
     * THE CLINIC'S POLICY, IN THE AGENT'S WORDS (D-036, client wording 2026-12-10): how far it
     * can move, and an offer to move it within that. Nothing about refunds.
     */
    if (error instanceof OutsideConfirmedWindowError) {
      return refusal(
        `As per the clinic policy, I can move this appointment to any day up to ${error.lastDay}. I will not be able to move it after that date. If you like, I can move it to another day up to ${error.lastDay}.`,
      );
    }
    if (error instanceof SlotUnavailableError && located.serviceId !== null) {
      return stillFree(
        identity,
        error,
        { date: body.date, doctorId: located.doctorId, serviceId: located.serviceId },
        now,
      );
    }

    throw error;
  }

  return success(`The appointment is moved to ${spokenDay(day)} at ${spokenTime(body.time)}.`, {
    appointmentId: result.appointmentId,
    startAt: result.startAt,
    endAt: result.endAt,
  });
};

export const cancel = async (
  identity: VoiceAgentIdentity,
  body: CancelBody,
  now: Date = new Date(),
): Promise<ToolEnvelope<unknown>> => {
  const principal = voicePrincipal(identity);
  requirePermission('appointments', 'write', principal);

  const located = await locateAppointment(identity, body, now);

  if (!located.ok) {
    return refusal(located.ask);
  }

  /**
   * A CONFIRMED APPOINTMENT IS NOT CANCELLED ON A CALL (the clinic, 2026-12-14, D-036 amended).
   * The caller is told so, that the advance is non-refundable, and offered a move within the
   * window instead. Only the agent is refused: reception still cancels from the dashboard.
   */
  if (located.lastMoveDay !== null) {
    logger.info(
      { appointmentId: located.appointmentId },
      'voice cancel refused: the appointment is confirmed',
    );
    const lastDay = spokenDay(located.lastMoveDay);
    return refusal(
      `As per the clinic policy, a confirmed appointment cannot be cancelled, and the advance paid is non-refundable. If you like, I can move it to another day up to ${lastDay}.`,
    );
  }

  await appointments.cancel(
    principal,
    undefined,
    located.appointmentId,
    { reason: body.reason ?? 'Cancelled by the patient on a call' },
    now,
    { actorSource: SOURCE },
  );

  return success('That appointment is cancelled.', {
    appointmentId: located.appointmentId,
    cancelled: true,
  });
};
