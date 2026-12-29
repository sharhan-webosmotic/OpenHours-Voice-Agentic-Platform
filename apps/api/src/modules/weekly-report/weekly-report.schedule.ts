import {
  WEEKDAYS,
  addDays,
  clinicDayOf,
  weekdayOf,
  zonedTimeToUtc,
  type ClinicDay,
  type Weekday,
} from '@clinicai/shared';
import { lastFullWeek, type ReportWeek } from './weekly-report.figures.js';

/**
 * When a clinic's weekly report goes out (D-048), worked out from its settings and the time. No
 * database here, so every rule is tested on its own.
 *
 * THE CHOSEN MOMENT IS THE CLINIC'S: a weekday and a time on its own clock. Whatever the day, the
 * report is the last full Monday to Sunday before that moment.
 */

export type ReportSchedule = {
  readonly enabled: boolean;
  readonly recipients: readonly string[];
  readonly sendDay: Weekday;
  /** `HH:MM` on the clinic's clock, on a quarter hour: the scheduled run fires on those. */
  readonly sendTime: string;
  /**
   * When the report was switched on, or its day or time last changed. A moment before this was
   * never promised to anybody, so it is not sent late: without it, choosing Friday on a Tuesday
   * would email the clinic at once, for last Friday.
   */
  readonly scheduledSince: string | null;
  /** The first day (a Monday) of the last week sent, so a week is never sent twice. */
  readonly lastSentWeek: string | null;
};

export type NextSend = {
  readonly at: string;
  readonly week: { readonly firstDay: ClinicDay; readonly lastDay: ClinicDay };
};

const minuteOfDay = (time: string): number => {
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  return hour * 60 + minute;
};

/** The chosen moment in the week `offset` weeks from the one `now` falls in. */
const momentIn = (schedule: ReportSchedule, now: Date, timeZone: string, offset: number): Date => {
  const today = clinicDayOf(now, timeZone);
  const monday = addDays(today, offset * 7 - WEEKDAYS.indexOf(weekdayOf(today)));
  return zonedTimeToUtc(
    addDays(monday, WEEKDAYS.indexOf(schedule.sendDay)),
    minuteOfDay(schedule.sendTime),
    timeZone,
  );
};

const isSent = (schedule: ReportSchedule, week: ReportWeek): boolean =>
  schedule.lastSentWeek !== null && schedule.lastSentWeek >= week.firstDay;

/**
 * The week to send now, or undefined when nothing is due. The latest chosen moment decides, so a
 * run missed while the API was down still sends, late, until the next one comes round.
 */
export const dueWeek = (
  schedule: ReportSchedule,
  now: Date,
  timeZone: string,
): ReportWeek | undefined => {
  if (!schedule.enabled || schedule.recipients.length === 0) {
    return undefined;
  }
  const thisWeek = momentIn(schedule, now, timeZone, 0);
  const latest = thisWeek <= now ? thisWeek : momentIn(schedule, now, timeZone, -1);
  if (schedule.scheduledSince !== null && latest <= new Date(schedule.scheduledSince)) {
    return undefined;
  }
  const week = lastFullWeek(latest, timeZone);
  return isSent(schedule, week) ? undefined : week;
};

/** When the next report leaves and which week it covers, for the admin console. */
export const nextSend = (
  schedule: ReportSchedule,
  now: Date,
  timeZone: string,
): NextSend | null => {
  if (!schedule.enabled || schedule.recipients.length === 0) {
    return null;
  }
  const view = (at: Date, week: ReportWeek): NextSend => ({
    at: at.toISOString(),
    week: { firstDay: week.firstDay, lastDay: week.lastDay },
  });
  const due = dueWeek(schedule, now, timeZone);
  if (due !== undefined) {
    return view(now, due);
  }
  // Two weeks ahead at most: a week already sent is skipped once, never twice.
  for (const offset of [0, 1, 2]) {
    const at = momentIn(schedule, now, timeZone, offset);
    const week = lastFullWeek(at, timeZone);
    if (at > now && !isSent(schedule, week)) {
      return view(at, week);
    }
  }
  return null;
};
