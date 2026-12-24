import {
  WEEKDAYS,
  addDays,
  clinicDayOf,
  startOfClinicDay,
  weekdayOf,
  type ClinicDay,
} from '@clinicai/shared';
import type { AppointmentFact, CallFact } from '../analytics/analytics.repository.js';

/**
 * What the weekly report says, worked out from facts (D-047). No database here, so every rule is
 * tested on its own.
 *
 * THE SAME COUNTING AS THE OVERVIEW: a call answered is an incoming call that completed; a booking
 * is an appointment MADE that week, and a reschedule's new row is not a new booking; money from AI
 * bookings is D-023's (bills of completed visits the agent booked, by visit date).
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
  readonly bookings: readonly AppointmentFact[];
  readonly aiBilledMinor: number;
};

export type WeekFigures = {
  /** Calls the agent answered: it answers only while the clinic is closed (D-042). */
  readonly callsAnswered: number;
  /** Appointments the agent booked that week. */
  readonly aiBookings: number;
  /** Appointments the front desk booked that week. */
  readonly deskBookings: number;
  /** What the visits the agent booked were billed (D-023). */
  readonly aiBilledMinor: number;
};

const AGENT = 'VOICE_AGENT';

const answered = (call: CallFact): boolean =>
  call.direction === 'INBOUND' && call.status === 'COMPLETED';

export const figuresOf = (facts: WeekFacts): WeekFigures => {
  const calls = facts.calls.filter(answered);
  // A booking is the row a person made; a reschedule's new row is not a new booking.
  const made = facts.bookings.filter((booking) => booking.rescheduledFromId === null);
  return {
    callsAnswered: calls.length,
    aiBookings: made.filter((booking) => booking.source === AGENT).length,
    deskBookings: made.filter((booking) => booking.source !== AGENT).length,
    aiBilledMinor: facts.aiBilledMinor,
  };
};

export type WeeklyReport = {
  readonly clinicName: string;
  readonly timeZone: string;
  readonly week: ReportWeek;
  readonly current: WeekFigures;
  readonly previous: WeekFigures;
};
