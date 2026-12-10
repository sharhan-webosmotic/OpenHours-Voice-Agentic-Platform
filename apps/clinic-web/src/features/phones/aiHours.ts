import { AI_HOURS_ALL_DAYS, AI_HOURS_DAY_BITS, WEEKDAYS, type Weekday } from '@clinicai/shared';
import type { AiHoursView, DeviceSim, DeviceSummary } from '@clinicai/api-client';
import { formatTwelveHour } from '../../components/ui/TimePicker';

/**
 * The words the Clinic phones tab uses for AI hours (D-034), kept apart from the components
 * so they are tested on their own. The days are a bitmask, Monday first, exactly as the phone
 * stores them, so both sides describe the same row the same way.
 */

export const SHORT_DAY: Record<Weekday, string> = {
  MONDAY: 'Mon',
  TUESDAY: 'Tue',
  WEDNESDAY: 'Wed',
  THURSDAY: 'Thu',
  FRIDAY: 'Fri',
  SATURDAY: 'Sat',
  SUNDAY: 'Sun',
};

/** Monday to Friday, the shortcut a clinic reaches for first. */
export const WEEKDAYS_MASK =
  AI_HOURS_DAY_BITS.MONDAY |
  AI_HOURS_DAY_BITS.TUESDAY |
  AI_HOURS_DAY_BITS.WEDNESDAY |
  AI_HOURS_DAY_BITS.THURSDAY |
  AI_HOURS_DAY_BITS.FRIDAY;

export const hasDay = (mask: number, day: Weekday): boolean =>
  (mask & AI_HOURS_DAY_BITS[day]) !== 0;

export const toggleDay = (mask: number, day: Weekday): number => mask ^ AI_HOURS_DAY_BITS[day];

/**
 * "Every day", "Mon to Fri", or "Mon, Wed, Fri". A run of three or more days in a row is
 * written as a range, because "Mon, Tue, Wed, Thu" is harder to read than "Mon to Thu".
 */
export const describeDays = (mask: number): string => {
  if (mask === AI_HOURS_ALL_DAYS) {
    return 'Every day';
  }

  const days = WEEKDAYS.filter((day) => hasDay(mask, day));
  const indexes = days.map((day) => WEEKDAYS.indexOf(day));
  const first = indexes[0];
  const last = indexes[indexes.length - 1];
  const firstDay = days[0];
  const lastDay = days[days.length - 1];

  if (
    days.length >= 3 &&
    first !== undefined &&
    last !== undefined &&
    firstDay !== undefined &&
    lastDay !== undefined &&
    last - first === days.length - 1
  ) {
    return `${SHORT_DAY[firstDay]} to ${SHORT_DAY[lastDay]}`;
  }

  return days.map((day) => SHORT_DAY[day]).join(', ');
};

const pad = (value: number): string => String(value).padStart(2, '0');

/** Minutes after midnight as the "HH:MM" the time picker holds. */
export const toClock = (minute: number): string =>
  `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;

/** The picker's "HH:MM" back to minutes, or undefined while nothing is chosen. */
export const fromClock = (value: string): number | undefined => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match === null ? undefined : Number(match[1]) * 60 + Number(match[2]);
};

const twelveHour = (minute: number): string =>
  formatTwelveHour({ hour: Math.floor(minute / 60), minute: minute % 60 });

/** True when the window ends on the day after it starts. An end of midnight does not count. */
export const runsPastMidnight = (startMinute: number, endMinute: number): boolean =>
  endMinute !== 0 && endMinute < startMinute;

/** "1:00 PM to 2:00 PM", "8:00 PM to 9:00 AM next day" or "6:00 PM to midnight". */
export const describeWindow = (startMinute: number, endMinute: number): string => {
  if (endMinute === 0) {
    return `${twelveHour(startMinute)} to midnight`;
  }
  const end = twelveHour(endMinute);
  return `${twelveHour(startMinute)} to ${runsPastMidnight(startMinute, endMinute) ? `${end} next day` : end}`;
};

/** What the phone is called on screen: the label, then what it is. */
export const phoneModel = (phone: Pick<DeviceSummary, 'manufacturer' | 'model'>): string | null => {
  const parts = [phone.manufacturer, phone.model].filter(
    (part): part is string => part !== null && part !== '',
  );
  return parts.length === 0 ? null : parts.join(' ');
};

/**
 * Where a row was saved. A row saved on a phone belongs to that phone, so the phone is this
 * one, and naming its model is the "which device set this" the clinic asked to see.
 */
export const describeOrigin = (
  origin: AiHoursView['createdFrom'],
  phone: Pick<DeviceSummary, 'label' | 'manufacturer' | 'model'>,
): string =>
  origin.source === 'DEVICE'
    ? `on ${phoneModel(phone) ?? phone.label}`
    : `from the dashboard${origin.userName === null ? '' : ` by ${origin.userName}`}`;

/** "SIM 1", then whatever the phone knows: the SIM's name, the network and the number. */
export const describeSim = (sim: DeviceSim): string => {
  const details = [sim.simName, sim.carrierName, sim.phoneNumber].filter(
    (part, index, all): part is string =>
      part !== null && part !== '' && all.indexOf(part) === index,
  );
  return details.length === 0
    ? `SIM ${String(sim.slot)}`
    : `SIM ${String(sim.slot)} · ${details.join(' · ')}`;
};

export const FORWARDING: Record<
  DeviceSim['forwardingStatus'],
  { readonly label: string; readonly kind: 'success' | 'warning' | 'danger' }
> = {
  VERIFIED: { label: 'Forwarding tested', kind: 'success' },
  SET_NOT_TESTED: { label: 'Forwarding not tested', kind: 'warning' },
  NOT_SET: { label: 'Forwarding not set up', kind: 'danger' },
};
