import {
  WEEKDAYS,
  addDays,
  clinicDayOf,
  startOfClinicDay,
  weekdayOf,
  type ClinicDay,
} from '@clinicai/shared';
import { UNANSWERED_CALL_STATUSES } from '../calls/calls.repository.js';
import type { CallFact } from '../analytics/analytics.repository.js';

/**
 * What the weekly report says, worked out from facts (D-048). No database here, so every rule is
 * tested on its own.
 *
 * THE SAME COUNTING AS THE REPORTS PAGE: an appointment belongs to the week its VISIT is in, never
 * the week it was booked, so an owner who opens Reports for the same dates finds the same numbers.
 * A call answered is an incoming call that completed. Money from AI bookings is D-023's (bills of
 * completed visits the agent booked), by visit date too.
 */

export type ReportWeek = {
  /** The Monday the week starts on, on the clinic's calendar. */
  readonly firstDay: ClinicDay;
  /** The Sunday it ends on. */
  readonly lastDay: ClinicDay;
  readonly from: Date;
  /** Exclusive: the next Monday's clinic midnight. */
  readonly to: Date;
};

/** The week before the one `now` falls in: Monday to Sunday on the clinic's calendar. */
export const lastFullWeek = (now: Date, timeZone: string): ReportWeek => {
  const today = clinicDayOf(now, timeZone);
  const thisMonday = addDays(today, -WEEKDAYS.indexOf(weekdayOf(today)));
  return weekStarting(addDays(thisMonday, -7), timeZone);
};

export const weekStarting = (monday: ClinicDay, timeZone: string): ReportWeek => ({
  firstDay: monday,
  lastDay: addDays(monday, 6),
  from: startOfClinicDay(monday, timeZone),
  to: startOfClinicDay(addDays(monday, 7), timeZone),
});

export type WeekFacts = {
  readonly calls: readonly CallFact[];
  /** By visit date: how many there were, and how many of those the agent booked. */
  readonly appointments: { readonly byAgent: number; readonly total: number };
  readonly aiBilledMinor: number;
  readonly totalBilledMinor: number;
};

export type WeekFigures = {
  /** Calls the agent answered: it answers only while the clinic is closed (D-042). */
  readonly callsAnswered: number;
  /** How long those calls ran, together. */
  readonly callSeconds: number;
  /** The week's appointments, by visit date, that the agent booked. */
  readonly aiBookings: number;
  /** The week's appointments, by visit date, that the front desk booked. */
  readonly deskBookings: number;
  /** What the visits the agent booked were billed (D-023). */
  readonly aiBilledMinor: number;
  /** What every completed visit that week was billed, the agent's included. */
  readonly totalBilledMinor: number;
};

const answered = (call: CallFact): boolean =>
  call.direction === 'INBOUND' && call.status === 'COMPLETED';

export const figuresOf = (facts: WeekFacts): WeekFigures => {
  const calls = facts.calls.filter(answered);
  return {
    callsAnswered: calls.length,
    callSeconds: calls.reduce((total, call) => total + (call.durationSeconds ?? 0), 0),
    aiBookings: facts.appointments.byAgent,
    deskBookings: facts.appointments.total - facts.appointments.byAgent,
    aiBilledMinor: facts.aiBilledMinor,
    totalBilledMinor: facts.totalBilledMinor,
  };
};

/**
 * Calls somebody may want to look at: missed, dropped or failed, or flagged by the agent. The
 * dashboard's own rule for "Needs attention", so the email and the screen agree.
 */
export const attentionCount = (calls: readonly CallFact[]): number =>
  calls.filter(
    (call) =>
      call.needsAttention || (UNANSWERED_CALL_STATUSES as readonly string[]).includes(call.status),
  ).length;

/** Calls answered on each day of the week, Monday first, on the clinic's calendar. */
export const callsByDay = (
  calls: readonly CallFact[],
  week: ReportWeek,
  timeZone: string,
): readonly number[] => {
  const days = calls.filter(answered).map((call) => clinicDayOf(call.at, timeZone));
  return WEEKDAYS.map((_, index) => {
    const day = addDays(week.firstDay, index);
    return days.filter((each) => each === day).length;
  });
};

export type WeeklyReport = {
  readonly clinicName: string;
  readonly timeZone: string;
  readonly week: ReportWeek;
  readonly current: WeekFigures;
  readonly previous: WeekFigures;
  /** Seven counts, Monday first. They add up to `current.callsAnswered`. */
  readonly callsByDay: readonly number[];
  /** The same seven days of the week before. */
  readonly previousCallsByDay: readonly number[];
  /** Calls to look at, by the dashboard's rule. */
  readonly needAttention: number;
};
