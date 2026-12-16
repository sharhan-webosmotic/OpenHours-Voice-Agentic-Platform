import type { ChangeEntry } from '@clinicai/api-client';
import { formatDateOfBirth, formatDateTime, formatMoney } from '../../lib/clinicTime';
import { formatPhone } from '../../lib/phone';

/**
 * The Activity log in plain words (D-044).
 *
 * The API sends the history as the database keeps it: table names, column names and stored
 * values. A clinic owner reads "Updated patient: Phone, +91 98123 00771 to +91 98123 00772",
 * so this file is where `patients.phone` becomes that. Pure functions, so they are tested
 * without rendering.
 */

/** What each table is to a person. A table not listed here is worded from its name. */
const SECTIONS: Readonly<Record<string, string>> = {
  patients: 'Patient',
  appointments: 'Appointment',
  prescriptions: 'Prescription',
  prescription_items: 'Prescription medicine',
  patient_reports: 'Patient report',
  visit_charges: 'Visit charges',
  visit_charge_revisions: 'Charge correction',
  visit_charge_revision_lines: 'Charge correction line',
  follow_ups: 'Follow-up',
  calls: 'Call',
  outbound_calls: 'Outbound call',
  doctors: 'Doctor',
  doctor_services: 'Doctor services',
  doctor_working_hours: 'Doctor hours',
  doctor_time_off: 'Doctor time off',
  services: 'Service',
  users: 'Team member',
  organisations: 'Clinic',
  clinic_hours: 'Clinic hours',
  clinic_profiles: 'Clinic profile',
  clinic_booking_policies: 'Booking preferences',
  clinic_agent_profiles: 'AI receptionist settings',
  clinic_telephony: 'Phone setup',
  clinic_faqs: 'Clinic question',
  devices: 'Clinic phone',
  device_sims: 'Phone SIM',
  ai_hours: 'AI hours',
  forwarding_schedules: 'Forwarding schedule',
  forwarding_events: 'Forwarding event',
  pairing_codes: 'Phone pairing code',
  phone_numbers: 'Phone number',
  voice_agents: 'AI receptionist number',
  notifications: 'Notification',
  support_sessions: 'Support access',
};

/** The sections offered as a filter: the ones an owner looks for. */
export const SECTION_OPTIONS = [
  { value: '', label: 'All sections' },
  { value: 'patients', label: 'Patients' },
  { value: 'appointments', label: 'Appointments' },
  { value: 'prescriptions', label: 'Prescriptions' },
  { value: 'visit_charges', label: 'Visit charges' },
  { value: 'doctors', label: 'Doctors' },
  { value: 'services', label: 'Services' },
  { value: 'users', label: 'Team members' },
  { value: 'clinic_booking_policies', label: 'Booking preferences' },
  { value: 'ai_hours', label: 'AI hours' },
] as const;

const sentenceCase = (words: string): string =>
  words.length === 0 ? words : `${words[0]?.toUpperCase() ?? ''}${words.slice(1)}`;

/** `doctor_time_off` reads "Doctor time off" when the table has no name of its own. */
export const sectionLabel = (section: string): string =>
  SECTIONS[section] ?? sentenceCase(section.replaceAll('_', ' '));

/** Columns whose name says the wrong thing, or says it in database. */
const FIELDS: Readonly<Record<string, string>> = {
  full_name: 'Name',
  sex: 'Gender',
  date_of_birth: 'Date of birth',
  contact_phone: 'Other phone',
  start_at: 'Starts',
  end_at: 'Ends',
  password_hash: 'Password',
  deleted_at: 'Removed on',
  must_change_password: 'Must change password',
  days_mask: 'Days',
  start_minute: 'From',
  end_minute: 'Until',
  weekday: 'Day',
  start_at_minute: 'Starts',
  end_at_minute: 'Ends',
  opens_at_minute: 'Opens',
  closes_at_minute: 'Closes',
};

/**
 * `doctor_id` reads "Doctor", `fee_minor` reads "Fee", `completed_at` reads "Completed".
 * The value beside a reference is already a name: the API resolves it.
 */
export const fieldLabel = (field: string): string => {
  const known = FIELDS[field];
  if (known !== undefined) {
    return known;
  }

  const stem = field.replace(/_(id|minor|at)$/, '');
  return sentenceCase(stem.replaceAll('_', ' '));
};

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const E164 = /^\+\d{8,15}$/;
const ENUM = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$|^[A-Z]{2,}$/;
const LONGEST = 140;

/** "Monday" is bit 0, as the AI hours store it. */
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const daysOf = (mask: number): string =>
  WEEKDAYS.filter((_day, index) => (mask & (1 << index)) !== 0).join(', ') || 'No days';

const minuteOfDay = (minute: number): string => {
  const hours = Math.floor(minute / 60) % 24;
  const minutes = minute % 60;
  const suffix = hours < 12 ? 'am' : 'pm';
  const twelve = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(twelve)}:${String(minutes).padStart(2, '0')} ${suffix}`;
};

const shorten = (text: string): string =>
  text.length > LONGEST ? `${text.slice(0, LONGEST - 1)}…` : text;

/** One stored value, worded. `Empty` for nothing, so a cleared field is visibly cleared. */
export const formatValue = (field: string, value: unknown, timeZone: string): string => {
  if (value === null || value === undefined || value === '') {
    return 'Empty';
  }
  if (value === '<hidden>') {
    return 'Hidden';
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  if (typeof value === 'number') {
    if (field.endsWith('_minor')) {
      return formatMoney(value);
    }
    if (field === 'days_mask') {
      return daysOf(value);
    }
    if (field.endsWith('_minute')) {
      return minuteOfDay(value);
    }
    return String(value);
  }
  if (typeof value === 'string') {
    if (ISO_INSTANT.test(value)) {
      return formatDateTime(value, timeZone);
    }
    if (ISO_DAY.test(value)) {
      return formatDateOfBirth(value);
    }
    if (E164.test(value)) {
      return formatPhone(value);
    }
    if (ENUM.test(value)) {
      return sentenceCase(value.toLowerCase().replaceAll('_', ' '));
    }
    return shorten(value);
  }
  if (Array.isArray(value)) {
    return value.length === 0
      ? 'Empty'
      : shorten(value.map((item) => formatValue(field, item, timeZone)).join(', '));
  }
  return shorten(JSON.stringify(value));
};

/** "added", "updated", "removed", as the middle of "Asha updated patient". */
export const operationVerb = (operation: ChangeEntry['operation']): string =>
  operation === 'INSERT' ? 'added' : operation === 'UPDATE' ? 'updated' : 'removed';

/** One value of a compared set, which the API has already worded. */
export const setValue = (value: unknown): string =>
  typeof value === 'string' && value !== '' ? value : 'None';

const LOOPBACK = new Set(['::1', '127.0.0.1']);

/**
 * The address a change came from. `::1` is the same computer as the API, which happens only
 * when testing locally. Behind the server's proxy the real address shows only when the API
 * trusts the proxy (`TRUST_PROXY`), otherwise every change reads as the proxy's own.
 */
export const ipLabel = (ip: string | null): string | null => {
  if (ip === null) {
    return null;
  }
  const plain = ip.replace(/^::ffff:/, '');
  return LOOPBACK.has(plain) ? 'This computer (local)' : plain;
};

/**
 * Who made the change, as the owner would name them. A user the clinic does not have is
 * ClinicAI's own support: the API names only the clinic's people.
 */
export const actorLabel = (actor: ChangeEntry['actor']): string => {
  switch (actor.kind) {
    case 'USER':
      return actor.name ?? 'ClinicAI support';
    case 'DEVICE':
      return actor.deviceLabel === null ? 'Clinic phone' : `Clinic phone (${actor.deviceLabel})`;
    case 'VOICE_AGENT':
      return 'AI receptionist';
    case 'SYSTEM':
      return 'ClinicAI system';
  }
};

const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/Edg\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
  [/okhttp|Dalvik/i, 'Android app'],
];

const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/Windows/, 'Windows'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/Mac OS X|Macintosh/, 'Mac'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

/**
 * "Chrome on Windows", from the browser's user agent. Two computers signed in with one email
 * are told apart by this and the IP address. Null when the change came with no browser.
 */
export const deviceOf = (userAgent: string | null): string | null => {
  if (userAgent === null || userAgent.trim() === '') {
    return null;
  }

  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];

  if (browser === undefined && system === undefined) {
    return 'Other device';
  }
  if (browser === undefined) {
    return system ?? 'Other device';
  }
  return system === undefined ? browser : `${browser} on ${system}`;
};
