import { z } from 'zod';
import { MINUTES_IN_DAY } from './clinic.js';
import { zonedParts } from './clinic-time.js';

/**
 * AI hours on a CallFlow phone (D-034): the times a SIM's calls go to the AI receptionist.
 *
 * One window is a set of days, a start and an end, in clinic-local minutes from midnight.
 * An end before the start runs past midnight into the next day, so 20:00 to 09:00 is one
 * window, and an end of 0 means "until midnight". A start equal to the end is refused,
 * because it could mean either nothing or the whole day.
 *
 * DAYS ARE A BITMASK, MONDAY FIRST: bit 0 is Monday and bit 6 is Sunday, the order the
 * app's day picker and `WEEKDAYS` use. A day bit names the day the window STARTS on.
 */

export const AI_HOURS_DAY_BITS = {
  MONDAY: 1,
  TUESDAY: 2,
  WEDNESDAY: 4,
  THURSDAY: 8,
  FRIDAY: 16,
  SATURDAY: 32,
  SUNDAY: 64,
} as const;

/** Every day of the week. A mask must name at least one day and nothing past Sunday. */
export const AI_HOURS_ALL_DAYS = 127;

export const AI_HOURS_NAME_MAX = 60;

/** The SIM slots a phone may report. Dual SIM is two, and eSIM phones can show more. */
export const SIM_SLOT_MAX = 4;

export const SIM_FORWARDING_STATUSES = ['NOT_SET', 'SET_NOT_TESTED', 'VERIFIED'] as const;

export type SimForwardingStatus = (typeof SIM_FORWARDING_STATUSES)[number];

/** Where a row of AI hours was created or last edited. */
export const AI_HOURS_SOURCES = ['DASHBOARD', 'DEVICE'] as const;

export type AiHoursSource = (typeof AI_HOURS_SOURCES)[number];

/**
 * How a CallFlow phone routes calls (D-043), set by the owner on the dashboard and followed
 * by the phone: ring at reception, follow the AI hours, or always the AI receptionist.
 */
export const CALL_ROUTINGS = ['RECEPTION', 'AI_HOURS', 'ALWAYS_AI'] as const;

export type CallRouting = (typeof CALL_ROUTINGS)[number];

const minuteOfDaySchema = z
  .number()
  .int()
  .min(0)
  .max(MINUTES_IN_DAY - 1, 'must be before midnight');

/** An empty name is no name, so a cleared field reads back as null rather than "". */
const nameSchema = z
  .string()
  .trim()
  .max(AI_HOURS_NAME_MAX)
  .transform((value) => (value === '' ? null : value))
  .nullable();

/** The editable fields of one window, as both the app and the dashboard send them. */
export const aiHoursFieldsSchema = z.object({
  name: nameSchema.optional(),
  daysMask: z.number().int().min(1, 'choose at least one day').max(AI_HOURS_ALL_DAYS),
  startMinute: minuteOfDaySchema,
  endMinute: minuteOfDaySchema,
  enabled: z.boolean().optional(),
});

export type AiHoursFields = z.infer<typeof aiHoursFieldsSchema>;

/** The same fields for an edit: any subset, merged with the stored row by the server. */
export const aiHoursChangesSchema = aiHoursFieldsSchema.partial();

export type AiHoursChanges = z.infer<typeof aiHoursChangesSchema>;

export type AiHoursWindow = {
  readonly daysMask: number;
  readonly startMinute: number;
  readonly endMinute: number;
};

/** Whether a start and end make a window. Equal is refused, as the module comment says. */
export const isValidAiHoursWindow = (startMinute: number, endMinute: number): boolean =>
  startMinute !== endMinute;

const MINUTES_IN_WEEK = 7 * MINUTES_IN_DAY;

/**
 * The window as half-open intervals of minutes from Monday 00:00.
 *
 * A window past midnight on Sunday continues into Monday, so a piece that runs past the end
 * of the week is split and its remainder placed at the start. Without that, Sunday 22:00 to
 * 01:00 would not be seen to collide with Monday 00:30.
 */
const weekIntervals = (window: AiHoursWindow): readonly (readonly [number, number])[] => {
  const intervals: (readonly [number, number])[] = [];

  for (let day = 0; day < 7; day += 1) {
    if ((window.daysMask & (1 << day)) === 0) {
      continue;
    }

    const start = day * MINUTES_IN_DAY + window.startMinute;
    const end =
      window.endMinute > window.startMinute
        ? day * MINUTES_IN_DAY + window.endMinute
        : (day + 1) * MINUTES_IN_DAY + window.endMinute;

    if (end <= MINUTES_IN_WEEK) {
      intervals.push([start, end]);
    } else {
      intervals.push([start, MINUTES_IN_WEEK], [0, end - MINUTES_IN_WEEK]);
    }
  }

  return intervals;
};

/**
 * Whether two windows share any minute of the week. Windows that only touch (one ends at
 * 18:00, the next starts at 18:00) do not overlap.
 */
export const aiHoursOverlap = (a: AiHoursWindow, b: AiHoursWindow): boolean => {
  const left = weekIntervals(a);
  const right = weekIntervals(b);

  return left.some(([aStart, aEnd]) =>
    right.some(([bStart, bEnd]) => aStart < bEnd && bStart < aEnd),
  );
};

/**
 * Whether any of these windows covers an instant, on the clinic's wall clock (2026-12-16).
 *
 * This is what "the AI receptionist is answering now" means to a clinic whose calls reach it
 * by forwarding from their own phones: outside every window, forwarding is off and the agent
 * hears nothing, however well it is configured. A window runs from its start up to, not
 * including, its end, and one past midnight belongs to the day it started on.
 */
export const aiHoursActiveAt = (
  windows: readonly AiHoursWindow[],
  instant: Date,
  timeZone: string,
): boolean => {
  const { weekday, minuteOfDay } = zonedParts(instant, timeZone);
  const minuteOfWeek = Math.log2(AI_HOURS_DAY_BITS[weekday]) * MINUTES_IN_DAY + minuteOfDay;

  return windows.some((window) =>
    weekIntervals(window).some(([start, end]) => start <= minuteOfWeek && minuteOfWeek < end),
  );
};
