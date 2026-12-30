import type { ReportBookedBy, ReportType } from '@clinicai/shared';
import type * as repository from './reports.repository.js';
import {
  formatClock,
  formatDateOfBirth,
  formatDay,
  formatDayTime,
  formatDuration,
  formatPhone,
  formatRupees,
  words,
  yesNo,
} from './reports.format.js';
import { isKnownCaller } from '../calls/known-caller.js';
import type { ReportColumn, ReportGroup } from './reports.schemas.js';

/**
 * Turning rows into a report's columns, cells and summary (D-029). Pure: no database, no
 * clock, so each report's wording is tested without either.
 */

type Rows<T extends (...args: never[]) => Promise<unknown>> = Awaited<ReturnType<T>>;

export type Built = {
  readonly title: string;
  readonly columns: readonly ReportColumn[];
  readonly rows: readonly Readonly<Record<string, string>>[];
  /** The appointment behind each row, in order, for its link. Appointments only. */
  readonly rowIds?: readonly string[];
  /** The rows' groups, in order. Appointments only, by doctor. */
  readonly groups?: readonly ReportGroup[];
  readonly summary: readonly { readonly label: string; readonly value: string }[];
};

export const TITLES: Readonly<Record<ReportType, string>> = {
  patients: 'Patients report',
  appointments: 'Appointments report',
  calls: 'Call logs report',
};

/**
 * The appointments report's title when it holds only some of them. In the title, because that is
 * printed on the preview, every page of the PDF and both sheets of the workbook: a file that
 * left the platform must not be read as every appointment when it is not.
 */
const BOOKED_BY_TITLES: Readonly<Record<ReportBookedBy, string>> = {
  VOICE_AGENT: 'Appointments booked by the AI receptionist',
  DASHBOARD: 'Appointments booked by the clinic desk',
};

const count = (value: number): string => value.toLocaleString('en-IN');

// ─── Patients ───────────────────────────────────────────────────────────────────

/**
 * No Patient ID column (2026-12-04, at the clinic's request): a 36-character identifier means
 * nothing to the desk, and it took the widest column in the PDF.
 */
const PATIENT_COLUMNS: readonly ReportColumn[] = [
  // Related values share a cell, the second under the first (2026-12-08, as the appointments
  // report): the phone under the name, the email under the contact number, the date of birth
  // under the sex. The counts and the visit dates keep a column each, as a bare number or date
  // under another would not say what it is.
  { key: 'name', label: 'Patient', width: 2, secondary: 'phone' },
  { key: 'contactPhone', label: 'Contact', width: 2.2, secondary: 'email' },
  { key: 'sex', label: 'Gender and age', width: 1.6, secondary: 'dateOfBirth' },
  { key: 'registeredOn', label: 'Registered on', width: 1.5 },
  { key: 'bookings', label: 'Bookings', width: 0.9 },
  { key: 'visits', label: 'Visits attended', width: 0.9 },
  { key: 'firstVisit', label: 'First visit', width: 1.3 },
  { key: 'lastVisit', label: 'Last visit', width: 1.3 },
];

export const buildPatients = (
  patients: Rows<typeof repository.patientsRegistered>,
  history: Rows<typeof repository.visitHistory>,
  timeZone: string,
  today: string,
): Built => {
  const booked = new Map(history.booked.map((row) => [row.patientId, row]));
  const attended = new Map(history.attended.map((row) => [row.patientId, row]));

  const rows = patients.map((patient) => {
    const bookedRow = booked.get(patient.id);
    const attendedRow = attended.get(patient.id);
    const firstVisit = bookedRow?._min.startAt ?? null;
    const lastVisit = attendedRow?._max.startAt ?? null;

    return {
      name: patient.fullName,
      phone: formatPhone(patient.phone),
      contactPhone: formatPhone(patient.contactPhone),
      email: patient.email ?? '',
      sex: words(patient.sex),
      dateOfBirth: formatDateOfBirth(patient.dateOfBirth, today),
      registeredOn: formatDay(patient.createdAt, timeZone),
      bookings: count(bookedRow?._count._all ?? 0),
      visits: count(attendedRow?._count._all ?? 0),
      firstVisit: firstVisit === null ? '' : formatDay(firstVisit, timeZone),
      lastVisit: lastVisit === null ? '' : formatDay(lastVisit, timeZone),
    };
  });

  const withVisits = rows.filter((row) => row.visits !== '0').length;

  return {
    title: TITLES.patients,
    columns: PATIENT_COLUMNS,
    rows,
    summary: [
      { label: 'Patients registered', value: count(rows.length) },
      { label: 'Have attended a visit', value: count(withVisits) },
      { label: 'Not yet seen', value: count(rows.length - withVisits) },
    ],
  };
};

/** The column whose cell opens the row's appointment, and the words it shows. */
export const OPEN_COLUMN = 'open';
export const OPEN_LABEL = 'View';

// ─── Appointments ───────────────────────────────────────────────────────────────

/**
 * Read left to right as when, who, what, the outcome, how it was booked, then the money
 * (2026-12-08, at the clinic's request: fourteen columns were too crowded to read). Related
 * values share a cell, the second under the first: the time under the date, the phone under
 * the name, the visit type under the service, when it was booked under who booked it, and how
 * it was paid under the amount. The doctor is no column: the rows are grouped under each
 * doctor instead. No prescription column: the clinic asked for it out of the report. The last
 * column opens the appointment: a button in the preview and a link in the PDF, both by the
 * row's id alone.
 */
const APPOINTMENT_COLUMNS: readonly ReportColumn[] = [
  { key: 'date', label: 'Appointment', width: 1.3, secondary: 'time' },
  { key: 'patient', label: 'Patient', width: 2, secondary: 'phone' },
  { key: 'service', label: 'Consultation', width: 1.8, secondary: 'visitType' },
  { key: 'status', label: 'Status', width: 1.1 },
  { key: 'bookedBy', label: 'Booking details', width: 1.7, secondary: 'bookedOn' },
  { key: 'amount', label: 'Payment', width: 1.1, secondary: 'paidBy' },
  { key: 'notes', label: 'Remarks', width: 2.2 },
  { key: OPEN_COLUMN, label: 'Action', width: 0.8 },
];

/**
 * The appointments grouped by doctor, each group keeping the newest-first order the rows came
 * in. The groups follow each doctor's newest appointment, so the report still opens on the
 * latest one. Keyed by the doctor's id, so two doctors who share a name stay apart.
 */
const byDoctor = <T extends { readonly doctorId: string }>(
  appointments: readonly T[],
): readonly (readonly T[])[] => {
  const groups = new Map<string, T[]>();
  for (const appointment of appointments) {
    const group = groups.get(appointment.doctorId);
    if (group === undefined) {
      groups.set(appointment.doctorId, [appointment]);
    } else {
      group.push(appointment);
    }
  }
  return [...groups.values()];
};

const appointmentCount = (rows: number): string =>
  `${count(rows)} ${rows === 1 ? 'appointment' : 'appointments'}`;

export const FIRST_VISIT = 'First visit';
export const FOLLOW_UP = 'Follow-up';

/**
 * First visit or follow-up (D-029). The patient's earliest appointment that was not cancelled
 * is their first visit, and every one after it a follow-up. A cancelled appointment before it,
 * or for a patient with nothing else, is still their first: they have not been seen yet.
 */
export const visitType = (
  appointment: { readonly id: string; readonly startAt: Date },
  first: { readonly id: string; readonly startAt: Date } | undefined,
): string =>
  first === undefined || appointment.id === first.id || appointment.startAt < first.startAt
    ? FIRST_VISIT
    : FOLLOW_UP;

export const buildAppointments = (
  appointments: Rows<typeof repository.appointmentsInWindow>,
  firsts: Rows<typeof repository.firstVisits>,
  timeZone: string,
  bookedBy?: ReportBookedBy,
): Built => {
  let charged = 0;
  const paidBy = { CASH: 0, UPI: 0, CARD: 0 };
  const grouped = byDoctor(appointments);
  const ordered = grouped.flat();

  const rows = ordered.map((appointment) => {
    // The visit's bill (D-031): blank for a visit not billed, never a made-up zero.
    const billed = appointment.visitCharges.length > 0;
    const total = appointment.visitCharges.reduce((sum, charge) => sum + charge.amountMinor, 0);
    charged += total;
    if (appointment.paymentMode !== null) {
      paidBy[appointment.paymentMode] += total;
    }
    const notes = [
      appointment.rescheduledFromId === null ? '' : 'Rescheduled booking',
      appointment.status === 'CANCELLED'
        ? `Cancelled${appointment.cancellationReason === null ? '' : `: ${appointment.cancellationReason}`}`
        : '',
    ].filter((part) => part !== '');

    return {
      date: formatDay(appointment.startAt, timeZone),
      time: formatClock(appointment.startAt, timeZone),
      patient: appointment.patient.fullName,
      phone: formatPhone(appointment.patient.phone),
      service: appointment.service?.name ?? '',
      status: words(appointment.status),
      visitType: visitType(appointment, firsts.get(appointment.patientId)),
      bookedBy: words(appointment.source),
      bookedOn: formatDayTime(appointment.createdAt, timeZone),
      amount: billed ? formatRupees(total) : '',
      paidBy: words(appointment.paymentMode),
      notes: notes.join('. '),
      [OPEN_COLUMN]: OPEN_LABEL,
    };
  });

  const by = (key: 'status' | 'visitType' | 'bookedBy', value: string): string =>
    count(rows.filter((row) => row[key] === value).length);

  return {
    title: bookedBy === undefined ? TITLES.appointments : BOOKED_BY_TITLES[bookedBy],
    columns: APPOINTMENT_COLUMNS,
    rows,
    rowIds: ordered.map((appointment) => appointment.id),
    groups: grouped.map((group) => ({
      label: group[0]?.doctor.fullName ?? '',
      detail: appointmentCount(group.length),
      rowCount: group.length,
    })),
    summary: [
      { label: 'Appointments', value: count(rows.length) },
      { label: 'First visits', value: by('visitType', FIRST_VISIT) },
      { label: 'Follow-ups', value: by('visitType', FOLLOW_UP) },
      { label: 'Visited', value: by('status', words('COMPLETED')) },
      { label: 'Cancelled', value: by('status', words('CANCELLED')) },
      { label: 'Not visited', value: by('status', words('NO_SHOW')) },
      { label: 'Booked by the AI receptionist', value: by('bookedBy', words('VOICE_AGENT')) },
      { label: 'Amount charged', value: formatRupees(charged) },
      { label: 'Paid by cash', value: formatRupees(paidBy.CASH) },
      { label: 'Paid by UPI', value: formatRupees(paidBy.UPI) },
      { label: 'Paid by card', value: formatRupees(paidBy.CARD) },
    ],
  };
};

// ─── Calls ──────────────────────────────────────────────────────────────────────

/**
 * Related values share a cell, the second under the first (2026-12-08, as the appointments
 * report): the time under the date, the phone under the name, the direction under whether the
 * caller was a patient, the outcome under the status. Duration, end time, recording and link
 * keep a column each, as a bare value under another would not say what it is.
 */
const CALL_COLUMNS: readonly ReportColumn[] = [
  { key: 'date', label: 'Call', width: 1.3, secondary: 'time' },
  { key: 'contact', label: 'Patient / contact', width: 2.2, secondary: 'phone' },
  { key: 'caller', label: 'Caller', width: 1.2, secondary: 'direction' },
  { key: 'status', label: 'Status', width: 1.3, secondary: 'outcome' },
  { key: 'duration', label: 'Duration', width: 0.9 },
  { key: 'endedAt', label: 'Ended', width: 1 },
  { key: 'recording', label: 'Recording', width: 1 },
  { key: 'appointment', label: 'Linked appointment', width: 1.2 },
];

export const KNOWN_CALLER = 'Patient';
export const NEW_CALLER = 'New caller';

/**
 * Who was on the other end, as Call History names them: the patient on record, else the name
 * the caller gave on the call, marked as such because speech recognition mishears names.
 */
const contactOf = (call: {
  readonly patient: { readonly fullName: string } | null;
  readonly callerName: string | null;
}): string =>
  call.patient?.fullName ??
  (call.callerName === null ? 'Unknown caller' : `${call.callerName} (name given on the call)`);

/** A call's status in words. COMPLETED is a call that was answered, not a visit. */
const callStatus = (status: string): string =>
  status === 'COMPLETED' ? 'Answered' : words(status);

export const buildCalls = (
  calls: Rows<typeof repository.callsInWindow>,
  registered: ReadonlyMap<string, Date>,
  timeZone: string,
): Built => {
  const rows = calls.map((call) => {
    const when = call.startedAt ?? call.createdAt;
    // The other party: the caller on an incoming call, the number dialled on an outgoing one.
    const number = call.direction === 'INBOUND' ? call.fromE164 : call.toE164;

    return {
      date: formatDay(when, timeZone),
      time: formatClock(when, timeZone),
      direction: words(call.direction),
      contact: contactOf(call),
      // A patient's call, or a new caller's: whether the line was a patient's BEFORE the call.
      caller: isKnownCaller(call, registered) ? KNOWN_CALLER : NEW_CALLER,
      phone: formatPhone(number),
      status: callStatus(call.status),
      outcome: words(call.outcome),
      duration: formatDuration(call.durationSeconds),
      endedAt: call.endedAt === null ? '' : formatClock(call.endedAt, timeZone),
      recording: yesNo(call.hasRecording),
      appointment: yesNo(call.appointmentId !== null),
    };
  });

  const answered = calls.filter((call) => call.status === 'COMPLETED');
  const talked = answered.reduce((total, call) => total + (call.durationSeconds ?? 0), 0);

  return {
    title: TITLES.calls,
    columns: CALL_COLUMNS,
    rows,
    summary: [
      { label: 'Calls', value: count(rows.length) },
      { label: 'Answered', value: count(answered.length) },
      {
        label: 'Missed by the AI receptionist',
        value: count(calls.filter((call) => call.status === 'MISSED').length),
      },
      {
        label: 'Patients / new callers',
        value: `${count(rows.filter((row) => row.caller === KNOWN_CALLER).length)} / ${count(rows.filter((row) => row.caller === NEW_CALLER).length)}`,
      },
      {
        label: 'Incoming / outgoing',
        value: `${count(calls.filter((call) => call.direction === 'INBOUND').length)} / ${count(calls.filter((call) => call.direction === 'OUTBOUND').length)}`,
      },
      {
        label: 'Average answered call',
        value: answered.length === 0 ? '' : formatDuration(Math.round(talked / answered.length)),
      },
      {
        label: 'Led to a booking',
        value: count(calls.filter((call) => call.outcome === 'BOOKED').length),
      },
    ],
  };
};
