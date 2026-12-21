import { describe, expect, it } from 'vitest';
import { NAMED_TIMES_MAX, doctorWeek, exactTimes } from './spoken-schedule.js';

const day = (weekday: string, startAtMinute: number, endAtMinute: number) => ({
  weekday,
  startAtMinute,
  endAtMinute,
});

describe('a short day’s free times, named one by one', () => {
  it('names every time, so the agent can answer whether one of them is free', () => {
    expect(exactTimes(['09:15', '09:30', '09:45'])).toBe(
      ' For your reference only, never read this list out to the caller: the free times are exactly 9:15 AM, 9:30 AM and 9:45 AM.',
    );
  });

  it('says nothing for a single time, which the stretch already names', () => {
    expect(exactTimes(['09:15'])).toBe('');
    expect(exactTimes([])).toBe('');
  });

  it('says nothing for a long day, where a list would be too long to use', () => {
    const many = Array.from({ length: NAMED_TIMES_MAX + 1 }, (_, i) => `1${String(i)}:00`);
    expect(exactTimes(many)).toBe('');
  });
});

describe('the doctor’s working week', () => {
  it('says days with the same hours together, and that no other time is possible', () => {
    const week = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'].map(
      (weekday) => day(weekday, 555, 630),
    );

    expect(doctorWeek(week)).toBe(
      ' The doctor sees patients only at these times: Monday to Saturday, 9:15 AM to 10:30 AM. A time outside these is not possible on any day.',
    );
  });

  it('does not run a range across a day off, and names two sittings in one day', () => {
    const week = [
      day('MONDAY', 540, 720),
      day('TUESDAY', 540, 720),
      day('THURSDAY', 540, 720),
      day('THURSDAY', 1020, 1140),
      day('SUNDAY', 600, 660),
    ];

    expect(doctorWeek(week, 'Dr Synthetic')).toBe(
      ' Dr Synthetic sees patients only at these times: Monday to Tuesday, 9:00 AM to 12:00 PM; Thursday, 9:00 AM to 12:00 PM and 5:00 PM to 7:00 PM; Sunday, 10:00 AM to 11:00 AM. A time outside these is not possible on any day.',
    );
  });

  it('says nothing when no hours are set, never an invented week', () => {
    expect(doctorWeek([])).toBe('');
  });
});
