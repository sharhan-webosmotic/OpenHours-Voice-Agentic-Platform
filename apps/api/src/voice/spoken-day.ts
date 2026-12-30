import { addDays, isClinicDay, weekdayOf, WEEKDAYS, type ClinicDay } from '@clinicai/shared';

/**
 * The day a caller named, resolved against the CLINIC'S calendar rather than the model's.
 *
 * WHY THE AGENT MAY SEND WORDS. A language model has no calendar: asked for "Monday" it
 * must invent a `YYYY-MM-DD`, and the first real calls (2026-11-23) offered Tuesday's hours
 * as Monday's and then sent day spellings the tools refused, so nothing could be booked. The
 * tools therefore take the day the way a model actually writes it and work the date out
 * here, from the clinic's own today. Every reply speaks the resolved weekday and date back,
 * so a wrong day is heard on the call rather than discovered at the clinic.
 *
 * WHAT IS READ, all case-insensitive, in English or Hindi:
 *   - `YYYY-MM-DD`, or an ISO date-time whose date part is used
 *   - today, tomorrow, day after tomorrow (आज, कल, परसों)
 *   - a weekday, optionally with "this" or "next" (सोमवार, अगले सोमवार)
 *   - a day and month in words: "30 November", "November 30th", "30 Nov 2026"
 *   - a numeric day and month in the Indian order: "30/11", "30-11-2026", "30.11.26"
 *
 * A WEEKDAY MEANS THE NEXT ONE, never today: on a Monday, "Monday" is a week away, the way a
 * receptionist hears it, and "today" is the word for today. A day and month without a year is
 * the next time that date comes round. Anything else is refused rather than guessed.
 */

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const;

const HINDI_WEEKDAYS: Readonly<Record<string, string>> = {
  रविवार: 'sunday',
  सोमवार: 'monday',
  मंगलवार: 'tuesday',
  बुधवार: 'wednesday',
  गुरुवार: 'thursday',
  बृहस्पतिवार: 'thursday',
  शुक्रवार: 'friday',
  शनिवार: 'saturday',
};

const RELATIVE: Readonly<Record<string, number>> = {
  today: 0,
  आज: 0,
  tomorrow: 1,
  // In a conversation about booking, "कल" is tomorrow: nobody books yesterday.
  कल: 1,
  'day after tomorrow': 2,
  परसों: 2,
};

const ENGLISH_WEEKDAYS = WEEKDAYS.map((day) => day.toLowerCase());

const pad = (value: number): string => String(value).padStart(2, '0');

/** `YYYY-MM-DD` for a calendar date, or undefined when no such date exists. */
const dayFrom = (year: number, month: number, dayOfMonth: number): ClinicDay | undefined => {
  const day = `${String(year)}-${pad(month)}-${pad(dayOfMonth)}`;
  return isClinicDay(day) ? day : undefined;
};

/** The next occurrence of a month and day, on or after today, when no year was said. */
const nextOccurrence = (
  month: number,
  dayOfMonth: number,
  today: ClinicDay,
): ClinicDay | undefined => {
  const year = Number(today.slice(0, 4));
  const thisYear = dayFrom(year, month, dayOfMonth);

  return thisYear !== undefined && thisYear >= today
    ? thisYear
    : dayFrom(year + 1, month, dayOfMonth);
};

const withYear = (
  month: number,
  dayOfMonth: number,
  year: string | undefined,
  today: ClinicDay,
): ClinicDay | undefined => {
  if (year === undefined) {
    return nextOccurrence(month, dayOfMonth, today);
  }

  const full = year.length === 2 ? 2000 + Number(year) : Number(year);
  return dayFrom(full, month, dayOfMonth);
};

const monthNumber = (word: string): number | undefined => {
  const index = MONTHS.findIndex((month) => month.startsWith(word) && word.length >= 3);
  return index === -1 ? undefined : index + 1;
};

const nextWeekday = (weekday: string, today: ClinicDay): ClinicDay | undefined => {
  for (let ahead = 1; ahead <= 7; ahead += 1) {
    const candidate = addDays(today, ahead);

    if (weekdayOf(candidate).toLowerCase() === weekday) {
      return candidate;
    }
  }

  return undefined;
};

const WEEKDAY_PHRASE = /^(?:(?:this|next|coming|अगले|अगला|इस|आने वाले)\s+)?(\S+)$/u;
const DAY_MONTH = /^(\d{1,2})(?:st|nd|rd|th)?(?:\s+of)?\s+([a-z]+)\.?,?(?:\s+(\d{4}))?$/;
const MONTH_DAY = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?(?:\s+(\d{4}))?$/;
const NUMERIC = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/;
const ISO_DATE_TIME = /^(\d{4}-\d{2}-\d{2})t/;
const LEADING_WEEKDAY = /^([a-z]+),?\s+(\S.*)$/;

/** The clinic-local day the value names, given the clinic's today, or undefined. */
export const resolveSpokenDay = (value: string, today: ClinicDay): ClinicDay | undefined => {
  const text = value.trim().toLowerCase().replace(/\s+/g, ' ');

  if (isClinicDay(text)) {
    return text;
  }

  const isoDate = ISO_DATE_TIME.exec(text)?.[1];
  if (isoDate !== undefined) {
    return isClinicDay(isoDate) ? isoDate : undefined;
  }

  /**
   * "Thursday 26 November": how every tool message says a day, so how a model copies one back
   * (2026-11-25). The date decides, and the weekday in front of it is only read past.
   */
  const leading = LEADING_WEEKDAY.exec(text);
  if (leading !== null && ENGLISH_WEEKDAYS.includes(leading[1] ?? '')) {
    return resolveSpokenDay(leading[2] ?? '', today);
  }

  const relative = RELATIVE[text];
  if (relative !== undefined) {
    return addDays(today, relative);
  }

  const weekdayWord = WEEKDAY_PHRASE.exec(text)?.[1];
  if (weekdayWord !== undefined) {
    const weekday = HINDI_WEEKDAYS[weekdayWord] ?? weekdayWord;

    if (ENGLISH_WEEKDAYS.includes(weekday)) {
      return nextWeekday(weekday, today);
    }
  }

  const dayMonth = DAY_MONTH.exec(text);
  if (dayMonth !== null) {
    const month = monthNumber(dayMonth[2] ?? '');
    return month === undefined
      ? undefined
      : withYear(month, Number(dayMonth[1]), dayMonth[3], today);
  }

  const monthDay = MONTH_DAY.exec(text);
  if (monthDay !== null) {
    const month = monthNumber(monthDay[1] ?? '');
    return month === undefined
      ? undefined
      : withYear(month, Number(monthDay[2]), monthDay[3], today);
  }

  const numeric = NUMERIC.exec(text);
  if (numeric !== null) {
    // Day first: the order every Indian caller, and the clinic, writes a date in.
    return withYear(Number(numeric[2]), Number(numeric[1]), numeric[3], today);
  }

  return undefined;
};

/** How many days back a date with no year still means "already passed", not next year. */
const RECENTLY_PASSED_DAYS = 31;

/** This year's date for a day and month said without a year, or undefined. */
const yearlessDate = (text: string, today: ClinicDay): ClinicDay | undefined => {
  const year = Number(today.slice(0, 4));
  const dayMonth = DAY_MONTH.exec(text);
  if (dayMonth !== null && dayMonth[3] === undefined) {
    const month = monthNumber(dayMonth[2] ?? '');
    return month === undefined ? undefined : dayFrom(year, month, Number(dayMonth[1]));
  }
  const monthDay = MONTH_DAY.exec(text);
  if (monthDay !== null && monthDay[3] === undefined) {
    const month = monthNumber(monthDay[1] ?? '');
    return month === undefined ? undefined : dayFrom(year, month, Number(monthDay[2]));
  }
  const numeric = NUMERIC.exec(text);
  if (numeric !== null && numeric[3] === undefined) {
    return dayFrom(year, Number(numeric[2]), Number(numeric[1]));
  }
  return undefined;
};

export type BookableDay =
  | { readonly kind: 'day'; readonly day: ClinicDay }
  | { readonly kind: 'unreadable' }
  /**
   * The weekday said is not the date's. `dated` is the date as written, `coming` the next day with
   * the weekday said, as `resolveSpokenDay` reads a weekday. Either half may be the slip, so both go back to the caller.
   */
  | { readonly kind: 'weekday-mismatch'; readonly dated: ClinicDay; readonly coming: ClinicDay }
  /**
   * A date with no year that went by this year, within `RECENTLY_PASSED_DAYS`. `coming` is the
   * next day with the weekday said, when one was said.
   */
  | { readonly kind: 'passed'; readonly day: ClinicDay; readonly coming?: ClinicDay };

/**
 * A day the agent wants to check or book, read so that a model's slip is caught, not guessed.
 *
 * WHY (2026-12-28). Asked for "Friday" on Monday 28 December, the agent worked a date out
 * itself and sent "Friday 26 December". The date decided, a date with no year is the next one
 * to come round, so the server checked Sunday 26 December 2027 and told the caller the clinic
 * was closed. Two slips are now refused with the right day instead:
 *   - a weekday that is not the date's weekday. Either half can be the slip: the caller said
 *     "Friday" and the model wrote the date, or the caller said "5 January" and the model added
 *     the weekday. Both days are named back for the caller to choose (2026-12-30)
 *   - a day and month with no year that has just gone by: nobody books last week for next year
 */
export const readBookableDay = (value: string, today: ClinicDay): BookableDay => {
  const text = value.trim().toLowerCase().replace(/\s+/g, ' ');
  const leading = LEADING_WEEKDAY.exec(text);
  const saidWeekday =
    leading !== null && ENGLISH_WEEKDAYS.includes(leading[1] ?? '') ? leading[1] : undefined;
  const dateText = saidWeekday === undefined ? text : (leading?.[2] ?? '');

  const coming = saidWeekday === undefined ? undefined : nextWeekday(saidWeekday, today);

  const thisYear = yearlessDate(dateText, today);
  if (
    thisYear !== undefined &&
    thisYear < today &&
    addDays(thisYear, RECENTLY_PASSED_DAYS) >= today
  ) {
    return coming === undefined
      ? { kind: 'passed', day: thisYear }
      : { kind: 'passed', day: thisYear, coming };
  }

  const day = resolveSpokenDay(value, today);
  if (day === undefined) {
    return { kind: 'unreadable' };
  }

  if (saidWeekday !== undefined && weekdayOf(day).toLowerCase() !== saidWeekday) {
    return coming === undefined
      ? { kind: 'unreadable' }
      : { kind: 'weekday-mismatch', dated: day, coming };
  }

  return { kind: 'day', day };
};

/**
 * Whether a value is worth handing to `resolveSpokenDay`. Deliberately loose: only the
 * service knows the clinic's today, so a spelling is checked properly there.
 */
export const isSpokenDay = (value: string): boolean => {
  const text = value.trim();
  return text.length > 0 && text.length <= 40;
};

const MONTH_NAMES = MONTHS.map((month) => `${month.charAt(0).toUpperCase()}${month.slice(1)}`);

/** "Monday 30 November": the weekday always, so a caller can catch a wrong day. */
export const spokenDay = (day: ClinicDay): string => {
  const [, month, dayOfMonth] = day.split('-').map(Number) as [number, number, number];
  const weekday = weekdayOf(day);

  return `${weekday.charAt(0)}${weekday.slice(1).toLowerCase()} ${String(dayOfMonth)} ${
    MONTH_NAMES[month - 1] ?? ''
  }`;
};

/**
 * "5:00 PM" for `17:00`: the clinic's own clock, said the way a caller hears it.
 *
 * WHY THE TOOL SAYS IT RATHER THAN THE MODEL. On 2026-11-24 the agent offered "11 AM and
 * 2 PM" for a day whose free times were 17:00 to 19:45: it read the UTC instants beside the
 * labels (`11:30Z`, `14:00Z`) instead of the labels. Every time the agent is handed is now
 * already in the form it should speak, so there is no conversion left for it to get wrong.
 */
export const spokenTime = (label: string): string => {
  const [hours, minutes] = label.split(':').map(Number) as [number, number];
  const hour = hours % 12 === 0 ? 12 : hours % 12;

  return `${String(hour)}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`;
};
