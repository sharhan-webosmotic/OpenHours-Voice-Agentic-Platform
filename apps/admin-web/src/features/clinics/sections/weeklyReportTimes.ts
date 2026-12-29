import { WEEKDAYS, type Weekday } from '@clinicai/shared';
import type { WeeklyReportSettingsView } from '@clinicai/api-client';

/** The choices and the wording for when a clinic's weekly report leaves (D-048). */

const dayLabel = (day: Weekday): string => day.charAt(0) + day.slice(1).toLowerCase();

export const DAY_OPTIONS = WEEKDAYS.map((day) => ({ value: day, label: dayLabel(day) }));

/** `HH:MM` as a clinic says it: 13:30 is "1:30 PM". */
const timeLabel = (time: string): string => {
  const [hour, minute] = time.split(':') as [string, string];
  const hours = Number(hour);
  return `${String(hours % 12 === 0 ? 12 : hours % 12)}:${minute} ${hours < 12 ? 'AM' : 'PM'}`;
};

/** Every quarter of an hour: the server checks for reports to send on those. */
export const TIME_OPTIONS = Array.from({ length: 96 }, (_, index) => {
  const hour = String(Math.floor(index / 4)).padStart(2, '0');
  const minute = String((index % 4) * 15).padStart(2, '0');
  const value = `${hour}:${minute}`;
  return { value, label: timeLabel(value) };
});

export const weekdayFrom = (value: string): Weekday =>
  WEEKDAYS.find((day) => day === value) ?? 'MONDAY';

/** A calendar day such as "21 December 2026", from `yyyy-MM-dd`. */
export const dayOf = (day: string): string =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00.000Z`));

/** "Tuesday 29 December 2026 at 6:15 PM, for the week of 21 December 2026", clinic time. */
export const nextSendText = (
  next: NonNullable<WeeklyReportSettingsView['nextSend']>,
  timeZone: string,
): string => {
  const at = new Date(next.at);
  const part = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat('en-GB', { ...options, timeZone }).format(at);
  const date = part({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const time = part({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${date.replace(',', '')} at ${timeLabel(time)}, for the week of ${dayOf(next.week.firstDay)}`;
};
