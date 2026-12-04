import {
  addDays,
  clinicDayOf,
  formatMinuteOfDay,
  zonedParts,
  type ClinicDay,
} from '@clinicai/shared';

/**
 * Every date and time on every screen, rendered in the CLINIC's time zone.
 *
 * ─── WHY THE ZONE IS A PARAMETER AND NOT A DEFAULT ──────────────────────────────
 *
 * The browser's zone is the receptionist's laptop, which is usually the clinic's and is not
 * the same thing. A clinic in Kolkata whose owner is travelling would otherwise see every
 * appointment shifted by hours, with nothing on the screen admitting it. So the zone comes
 * from the organisation and is threaded through: a formatter with a default would be used
 * without one by the first screen in a hurry.
 *
 * The API sends UTC instants (root CLAUDE.md), so these are the only place the conversion
 * happens on this side, and `@clinicai/shared/clinic-time` is where the arithmetic lives.
 */

const dateFormatter = (timeZone: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-IN', { timeZone, ...options });

/** `2:00 PM`, which is what the prototype shows beside an appointment. */
export const formatTime = (instant: string, timeZone: string): string =>
  dateFormatter(timeZone, { hour: 'numeric', minute: '2-digit', hour12: true }).format(
    new Date(instant),
  );

/** `19 May 2025`. */
export const formatDate = (instant: string, timeZone: string): string =>
  dateFormatter(timeZone, { day: 'numeric', month: 'short', year: 'numeric' }).format(
    new Date(instant),
  );

/** `Mon, 19 May`, for a calendar heading. */
export const formatDayHeading = (instant: string, timeZone: string): string =>
  dateFormatter(timeZone, { weekday: 'short', day: 'numeric', month: 'short' }).format(
    new Date(instant),
  );

/** `19 May 2025, 2:00 PM`, for a detail panel. */
export const formatDateTime = (instant: string, timeZone: string): string =>
  `${formatDate(instant, timeZone)}, ${formatTime(instant, timeZone)}`;

/** The clinic-local calendar day an instant falls on, as `yyyy-MM-dd`. */
export const clinicDay = (instant: string, timeZone: string): ClinicDay =>
  clinicDayOf(new Date(instant), timeZone);

/** Today, on the clinic's calendar rather than the browser's. */
export const clinicToday = (timeZone: string): ClinicDay => clinicDayOf(new Date(), timeZone);

/**
 * A stored date of birth, rendered as the day it is.
 *
 * NOT through `Intl` with a zone, deliberately. A date of birth has no time and no zone: the
 * API sends `1988-06-14` and parsing it as an instant to reformat it is how a birthday
 * becomes the 13th for anyone west of the clinic.
 */
export const formatDateOfBirth = (day: string | null): string => {
  if (day === null) {
    return 'Not recorded';
  }

  const [year, month, dayOfMonth] = day.split('-');
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];

  const monthIndex = Number(month) - 1;
  const monthName = months[monthIndex];

  return monthName === undefined || year === undefined || dayOfMonth === undefined
    ? day
    : `${Number(dayOfMonth)} ${monthName} ${year}`;
};

/** `09:00`, from minutes past clinic-local midnight. Re-exported so screens import one module. */
export const formatOpeningMinute = formatMinuteOfDay;

/**
 * Integer minor units as rupees.
 *
 * Money is stored in paise (root CLAUDE.md) and divided only here, at the edge. `null` is a
 * price nobody has set, which is a different thing from free.
 */
export const formatMoney = (minorUnits: number | null): string =>
  minorUnits === null
    ? 'Not set'
    : new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: minorUnits % 100 === 0 ? 0 : 2,
      }).format(minorUnits / 100);

/** `30 min`, or `1 hr 30 min`. */
export const formatDuration = (minutes: number): string => {
  if (minutes < 60) {
    return `${String(minutes)} min`;
  }

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  return rest === 0 ? `${String(hours)} hr` : `${String(hours)} hr ${String(rest)} min`;
};

/**
 * `09:00`, on the clinic's 24-hour clock.
 *
 * The appointments reference writes times this way in its list, its week and its day views,
 * where `formatTime` writes `9:00 am` for the dashboard's sentences. Both read the clinic's
 * own zone; only the clock differs.
 */
export const formatTime24 = (instant: string, timeZone: string): string =>
  formatMinuteOfDay(zonedParts(new Date(instant), timeZone).minuteOfDay);

/** `2025-05-19`, the clinic's calendar day, as the reference's list and drawer write a date. */
export const formatIsoDay = (instant: string, timeZone: string): string =>
  clinicDayOf(new Date(instant), timeZone);

/**
 * Whole years between a date of birth and a clinic day, both `YYYY-MM-DD`.
 *
 * Compared as calendar parts rather than through `Date`, for the reason `formatDateOfBirth`
 * gives: a birthday has no time and no zone, so arithmetic on instants can land a day off.
 */
export const ageOn = (dateOfBirth: string, today: string): number => {
  const [birthYear = 0, birthMonth = 0, birthDay = 0] = dateOfBirth.split('-').map(Number);
  const [year = 0, month = 0, day = 0] = today.split('-').map(Number);
  const hadBirthday = month > birthMonth || (month === birthMonth && day >= birthDay);

  return year - birthYear - (hadBirthday ? 0 : 1);
};

/**
 * `Mon, 9 Nov 2026`, for a line that names a day in full.
 *
 * Assembled from parts because `en-IN` writes `Mon, 9 Nov, 2026`, with a comma before the
 * year that reads as a list.
 */
export const formatLongDate = (instant: string, timeZone: string): string => {
  const parts = dateFormatter(timeZone, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';

  return `${part('weekday')}, ${part('day')} ${part('month')} ${part('year')}`;
};

/*
 * ─── THE DATE PICKER'S CALENDAR (2026-12-03) ──────────────────────────────────
 *
 * The calendar arithmetic behind the date picker, on `yyyy-MM-dd` strings only.
 *
 * NO INSTANTS AND NO ZONE. A picked day is a day on the clinic's calendar, and every value in
 * and out of the picker is the same string the native date input produced, so nothing here
 * turns a day into a moment. `Date.UTC` is used only as a calendar, which is why every
 * formatter below is pinned to UTC: in any other zone a day near midnight would print as its
 * neighbour.
 */

export type MonthOf = { readonly year: number; readonly month: number };

const pad = (value: number, width = 2): string => String(value).padStart(width, '0');

export const isDay = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value);

export const toDay = (year: number, month: number, day: number): ClinicDay =>
  `${pad(year, 4)}-${pad(month)}-${pad(day)}`;

export const monthOf = (day: ClinicDay): MonthOf => ({
  year: Number(day.slice(0, 4)),
  month: Number(day.slice(5, 7)),
});

const utc = (day: ClinicDay): number => {
  const { year, month } = monthOf(day);
  return Date.UTC(year, month - 1, Number(day.slice(8, 10)));
};

export const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The same day of the month `count` months on, pulled back to the month's last day. */
export const addMonths = (day: ClinicDay, count: number): ClinicDay => {
  const { year, month } = monthOf(day);
  const index = year * 12 + (month - 1) + count;
  const nextYear = Math.floor(index / 12);
  const nextMonth = (index % 12) + 1;
  return toDay(
    nextYear,
    nextMonth,
    Math.min(Number(day.slice(8, 10)), daysInMonth(nextYear, nextMonth)),
  );
};

/** 0 for Monday through 6 for Sunday: the week here starts on Monday. */
export const weekdayIndex = (day: ClinicDay): number => (new Date(utc(day)).getUTCDay() + 6) % 7;

/** Six full weeks, Monday first, covering the month: the grid never changes height. */
export const monthGrid = ({ year, month }: MonthOf): readonly ClinicDay[] => {
  const first = toDay(year, month, 1);
  const start = addDays(first, -weekdayIndex(first));
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
};

/** Keeps a day inside the optional bounds. `yyyy-MM-dd` strings compare in calendar order. */
export const clampDay = (day: ClinicDay, min?: ClinicDay, max?: ClinicDay): ClinicDay => {
  if (min !== undefined && day < min) {
    return min;
  }
  if (max !== undefined && day > max) {
    return max;
  }
  return day;
};

const formatter = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options });

const longDay = formatter({ day: 'numeric', month: 'long', year: 'numeric' });
const shortDay = formatter({ day: 'numeric', month: 'short', year: 'numeric' });
const monthYear = formatter({ month: 'long', year: 'numeric' });
const monthName = formatter({ month: 'long' });

/** `3 December 2026`, each day's accessible name. */
export const formatLongDay = (day: ClinicDay): string => longDay.format(utc(day));

/** `3 Dec 2026`, what the field shows. */
export const formatShortDay = (day: ClinicDay): string => shortDay.format(utc(day));

/** `December 2026`. */
export const formatMonthYear = ({ year, month }: MonthOf): string =>
  monthYear.format(Date.UTC(year, month - 1, 1));

/** `December`. */
export const formatMonthName = (month: number): string =>
  monthName.format(Date.UTC(2000, month - 1, 1));
