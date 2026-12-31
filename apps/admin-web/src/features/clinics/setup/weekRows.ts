import { WEEKDAYS, type Weekday } from '@clinicai/shared';
import type { DayHoursView } from '@clinicai/api-client';
import { DAY_NAMES, shortTime, toMinutes, toTime } from '../dashboard/WeeklyHoursEditor';

/**
 * A week as people say it: "Monday to Friday 9 to 6, Saturday 9 to 1".
 *
 * ONE ROW FOR EVERY SET OF DAYS THAT SHARE THEIR HOURS, in place of seven days filled in one by
 * one. Any week can be written this way, so one saved elsewhere opens here unchanged.
 */
export type Sitting = { readonly start: string; readonly end: string };

export type WeekRow = {
  readonly key: number;
  readonly days: readonly Weekday[];
  readonly sittings: readonly Sitting[];
};

type Week = readonly DayHoursView[];

/** The most sittings in a day, as `dayHoursSchema` allows. */
export const MAX_SITTINGS = 4;

const MON_TO_SAT = WEEKDAYS.filter((day) => day !== 'SUNDAY');

export const PRESETS: readonly { readonly label: string; readonly rows: readonly WeekRow[] }[] = [
  {
    label: 'Mon to Sat, 9 am to 6 pm',
    rows: [{ key: 0, days: MON_TO_SAT, sittings: [{ start: '09:00', end: '18:00' }] }],
  },
  {
    label: 'Mon to Sat, morning and evening',
    rows: [
      {
        key: 0,
        days: MON_TO_SAT,
        sittings: [
          { start: '10:00', end: '13:00' },
          { start: '17:00', end: '20:00' },
        ],
      },
    ],
  },
  {
    label: 'Every day, 9 am to 9 pm',
    rows: [{ key: 0, days: WEEKDAYS, sittings: [{ start: '09:00', end: '21:00' }] }],
  },
];

export const rowsFrom = (week: Week): readonly WeekRow[] => {
  const rows = new Map<string, WeekRow>();
  for (const weekday of WEEKDAYS) {
    const segments = week.find((day) => day.weekday === weekday)?.segments ?? [];
    if (segments.length === 0) {
      continue;
    }
    const sittings = segments.map(({ opensAtMinute, closesAtMinute }) => ({
      start: toTime(opensAtMinute),
      end: toTime(closesAtMinute),
    }));
    const same = JSON.stringify(sittings);
    const row = rows.get(same) ?? { key: rows.size, days: [], sittings };
    rows.set(same, { ...row, days: [...row.days, weekday] });
  }
  return [...rows.values()];
};

/** All seven weekdays, a day in no row being closed. */
export const weekFrom = (rows: readonly WeekRow[]): DayHoursView[] =>
  WEEKDAYS.map((weekday) => ({
    weekday,
    segments: (rows.find(({ days }) => days.includes(weekday))?.sittings ?? [])
      .map(({ start, end }) => ({
        opensAtMinute: toMinutes(start),
        closesAtMinute: toMinutes(end),
      }))
      .sort((a, b) => a.opensAtMinute - b.opensAtMinute),
  }));

/** What is wrong with the rows, in a sentence, or undefined. */
export const problemIn = (rows: readonly WeekRow[]): string | undefined => {
  for (const { days, sittings } of rows) {
    if (days.length === 0) {
      return 'Choose the days for each set of hours, or remove the set.';
    }
    if (sittings.some(({ start, end }) => start === '' || end === '')) {
      return 'Give every opening a start and an end.';
    }
    if (sittings.some(({ start, end }) => toMinutes(end) <= toMinutes(start))) {
      return 'Each opening must end after it starts.';
    }
    const sorted = [...sittings].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
    if (
      sorted.some(({ start }, index) => {
        const before = sorted[index - 1];
        return before !== undefined && toMinutes(start) <= toMinutes(before.end);
      })
    ) {
      return 'Two openings on the same day overlap or meet. Leave a gap, or make them one.';
    }
  }
  return undefined;
};

const joined = (parts: readonly string[]): string =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1) ?? ''}`;

const daysText = (days: readonly Weekday[]): string => {
  const places = days.map((day) => WEEKDAYS.indexOf(day)).sort((a, b) => a - b);
  const names = places.flatMap((place) => WEEKDAYS[place] ?? []).map((day) => DAY_NAMES[day]);
  const unbroken = places.every(
    (place, index) => index === 0 || place === (places[index - 1] ?? 0) + 1,
  );

  return names.length > 2 && unbroken
    ? `${names[0] ?? ''} to ${names.at(-1) ?? ''}`
    : joined(names);
};

/** "Monday to Friday, 9 am to 6 pm. Saturday, 9 am to 1 pm." */
export const hoursText = (week: Week): string =>
  rowsFrom(week)
    .map(
      ({ days, sittings }) =>
        `${daysText(days)}, ${joined(sittings.map(({ start, end }) => `${shortTime(start)} to ${shortTime(end)}`))}.`,
    )
    .join(' ');
