import { WEEKDAYS, formatMinuteOfDay } from '@clinicai/shared';
import { spokenTime } from './spoken-day.js';

/**
 * What an availability reply says beyond the day's free stretches (2026-12-21).
 *
 * On a real call a patient asked for "11 or 12 o'clock" and the agent checked six days in a
 * row, reading the same morning stretch each time, because one day's reply told it nothing
 * about the week: the clinic was open until 2 PM and the doctor sat until 10:30 AM. The reply
 * now carries the doctor's own weekly hours, so the agent knows from the first check that a
 * later time is not possible on any day, and it names a short day's free times one by one, so
 * the agent can answer "is 10 o'clock free?" without working out a stretch.
 */

export type DoctorHours = {
  readonly weekday: string;
  readonly startAtMinute: number;
  readonly endAtMinute: number;
};

/** A day with more free times than this is said as stretches only: a list would be too long to use. */
export const NAMED_TIMES_MAX = 8;

const titleCase = (weekday: string): string =>
  `${weekday.charAt(0)}${weekday.slice(1).toLowerCase()}`;

const listed = (items: readonly string[]): string =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`;

/**
 * A short day's free times, each one named, and marked as the agent's own reference: a
 * list read out to a caller is the confusion this exists to prevent. Empty for one time, which the stretch already names, and for a long day.
 */
export const exactTimes = (labels: readonly string[]): string =>
  labels.length < 2 || labels.length > NAMED_TIMES_MAX
    ? ''
    : ` For your reference only, never read this list out to the caller: the free times are exactly ${listed(labels.map(spokenTime))}.`;

/**
 * The doctor's working week as one sentence, with days that share the same hours said
 * together: " The doctor sees patients only at these times: Monday to Saturday, 9:15 AM to
 * 10:30 AM. A time outside these is not possible on any day." Empty when no hours are set,
 * because saying nothing is right and inventing a week is not.
 */
export const doctorWeek = (hours: readonly DoctorHours[], who = 'The doctor'): string => {
  const at = (minute: number): string => spokenTime(formatMinuteOfDay(minute));
  const groups: { first: string; last: string; said: string }[] = [];

  for (const weekday of WEEKDAYS) {
    const said = hours
      .filter((row) => row.weekday === weekday)
      .sort((a, b) => a.startAtMinute - b.startAtMinute)
      .map((row) => `${at(row.startAtMinute)} to ${at(row.endAtMinute)}`)
      .join(' and ');
    const current = groups.at(-1);

    if (said === '') {
      // A day off ends a run: "Monday to Saturday" must not reach across a Wednesday off.
      groups.push({ first: weekday, last: weekday, said });
    } else if (current !== undefined && current.said === said) {
      current.last = weekday;
    } else {
      groups.push({ first: weekday, last: weekday, said });
    }
  }

  const spoken = groups
    .filter((group) => group.said !== '')
    .map(
      (group) =>
        `${group.first === group.last ? titleCase(group.first) : `${titleCase(group.first)} to ${titleCase(group.last)}`}, ${group.said}`,
    );

  return spoken.length === 0
    ? ''
    : ` ${who} sees patients only at these times: ${spoken.join('; ')}. A time outside these is not possible on any day.`;
};
