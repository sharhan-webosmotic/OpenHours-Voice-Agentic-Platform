/**
 * How a report writes its values (D-029). Done ONCE, on the server, in the clinic's time zone,
 * so the preview and the PDF print the same words and neither re-derives a time.
 */

const dateFormatters = new Map<string, Intl.DateTimeFormat>();
const timeFormatters = new Map<string, Intl.DateTimeFormat>();

const cached = (
  cache: Map<string, Intl.DateTimeFormat>,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat => {
  let formatter = cache.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-IN', { ...options, timeZone });
    cache.set(timeZone, formatter);
  }
  return formatter;
};

/** "02 Nov 2026", in the clinic's zone. */
export const formatDay = (instant: Date, timeZone: string): string =>
  cached(dateFormatters, timeZone, { day: '2-digit', month: 'short', year: 'numeric' }).format(
    instant,
  );

/** "2:30 pm", in the clinic's zone. */
export const formatClock = (instant: Date, timeZone: string): string =>
  cached(timeFormatters, timeZone, { hour: 'numeric', minute: '2-digit', hour12: true })
    .format(instant)
    .toLowerCase();

/** "02 Nov 2026, 2:30 pm". */
export const formatDayTime = (instant: Date, timeZone: string): string =>
  `${formatDay(instant, timeZone)}, ${formatClock(instant, timeZone)}`;

/** A `YYYY-MM-DD` clinic day as "02 Nov 2026", with no zone arithmetic: it is already a day. */
export const formatClinicDay = (day: string): string =>
  formatDay(new Date(`${day}T12:00:00Z`), 'UTC');

/** "+91 98765 43210" for an Indian mobile, and the stored E.164 unchanged for anything else. */
export const formatPhone = (e164: string | null): string => {
  if (e164 === null || e164 === '') {
    return '';
  }
  const indian = /^\+91(\d{5})(\d{5})$/.exec(e164);
  return indian === null ? e164 : `+91 ${indian[1] ?? ''} ${indian[2] ?? ''}`;
};

/** "4:05" for four minutes and five seconds; "" for a call with no duration. */
export const formatDuration = (seconds: number | null): string => {
  if (seconds === null) {
    return '';
  }
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** "14 Jun 1988 (38 yrs)", the age on `today` (a clinic day). */
export const formatDateOfBirth = (dateOfBirth: Date | null, today: string): string => {
  if (dateOfBirth === null) {
    return '';
  }
  const born = dateOfBirth.toISOString().slice(0, 10);
  const [by, bm, bd] = born.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  const age = ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
  return `${formatClinicDay(born)} (${String(age)} yrs)`;
};

const WORDS: Readonly<Record<string, string>> = {
  SCHEDULED: 'Pending',
  CONFIRMED: 'Confirmed',
  COMPLETED: 'Visited',
  CANCELLED: 'Cancelled',
  // "Not visited" everywhere the clinic reads it (2026-11-30), as the dashboard says it.
  NO_SHOW: 'Not visited',
  VOICE_AGENT: 'AI receptionist',
  DASHBOARD: 'Clinic desk',
  IMPORT: 'Import',
  INBOUND: 'Incoming',
  OUTBOUND: 'Outgoing',
  RINGING: 'Ringing',
  IN_PROGRESS: 'In progress',
  MISSED: 'Missed',
  ABANDONED: 'Abandoned',
  FAILED: 'Failed',
  BOOKED: 'Booked',
  RESCHEDULED: 'Rescheduled',
  INFORMATION: 'Information',
  TRANSFERRED: 'Transferred',
  NONE: 'No action',
  FEMALE: 'Female',
  MALE: 'Male',
  // How a visit was paid (D-031).
  CASH: 'Cash',
  UPI: 'UPI',
  CARD: 'Card',
};

/**
 * Paise as rupees: "Rs 1,250", or "Rs 1,250.50". "Rs" rather than the rupee sign, because the
 * PDF's built-in Helvetica has no glyph for it, and the preview says what the file says.
 */
export const formatRupees = (paise: number): string =>
  `Rs ${new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(paise / 100)}`;

/** An enum value in words. An unknown one is shown as stored rather than hidden. */
export const words = (value: string | null): string =>
  value === null ? '' : (WORDS[value] ?? value);

export const yesNo = (value: boolean | null): string =>
  value === null ? '' : value ? 'Yes' : 'No';
