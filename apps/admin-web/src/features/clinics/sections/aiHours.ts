import { AI_HOURS_ALL_DAYS, AI_HOURS_DAY_BITS, WEEKDAYS, type Weekday } from '@clinicai/shared';

/** The clinic dashboard's words for AI hours (D-042), so both describe the same hours alike. */

export const SHORT_DAY: Readonly<Record<Weekday, string>> = {
  MONDAY: 'Mon',
  TUESDAY: 'Tue',
  WEDNESDAY: 'Wed',
  THURSDAY: 'Thu',
  FRIDAY: 'Fri',
  SATURDAY: 'Sat',
  SUNDAY: 'Sun',
};

export const hasDay = (mask: number, day: Weekday): boolean =>
  (mask & AI_HOURS_DAY_BITS[day]) !== 0;

/** "Every day", "Mon to Fri" for three or more days in a row, or "Mon, Wed, Fri". */
export const describeDays = (mask: number): string => {
  if (mask === AI_HOURS_ALL_DAYS) {
    return 'Every day';
  }

  const days = WEEKDAYS.filter((day) => hasDay(mask, day));
  const [first] = days;
  const last = days.at(-1);

  if (
    days.length >= 3 &&
    first !== undefined &&
    last !== undefined &&
    WEEKDAYS.indexOf(last) - WEEKDAYS.indexOf(first) === days.length - 1
  ) {
    return `${SHORT_DAY[first]} to ${SHORT_DAY[last]}`;
  }

  return days.map((day) => SHORT_DAY[day]).join(', ');
};

const clock = (minuteOfDay: number): string => {
  const hour = Math.floor(minuteOfDay / 60);
  const minute = String(minuteOfDay % 60).padStart(2, '0');
  return `${String(hour % 12 === 0 ? 12 : hour % 12)}:${minute} ${hour < 12 ? 'AM' : 'PM'}`;
};

/** "1:00 PM to 2:00 PM", "8:00 PM to 9:00 AM next day" or "6:00 PM to midnight". */
export const describeWindow = (startMinute: number, endMinute: number): string => {
  if (endMinute === 0) {
    return `${clock(startMinute)} to midnight`;
  }
  return `${clock(startMinute)} to ${clock(endMinute)}${endMinute < startMinute ? ' next day' : ''}`;
};
