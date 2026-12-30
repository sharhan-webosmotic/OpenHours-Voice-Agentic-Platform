import { describe, expect, it } from 'vitest';
import { readBookableDay, resolveSpokenDay, spokenDay, spokenTime } from './spoken-day.js';

/**
 * Days the agent may name, resolved against the clinic's today.
 *
 * 2026-11-23 is a Monday, the day the first real calls offered Tuesday's hours as Monday's
 * and then sent day spellings the tools refused, so nothing could be booked.
 */
const MONDAY = '2026-11-23';

describe('resolveSpokenDay', () => {
  it.each([
    ['2026-11-30', '2026-11-30'],
    ['2026-11-30T10:00:00+05:30', '2026-11-30'],
    ['today', MONDAY],
    ['Tomorrow', '2026-11-24'],
    ['day after tomorrow', '2026-11-25'],
    ['आज', MONDAY],
    ['कल', '2026-11-24'],
    ['परसों', '2026-11-25'],
    ['tuesday', '2026-11-24'],
    ['SUNDAY', '2026-11-29'],
    // A weekday means the next one, so "Monday" on a Monday is a week away.
    ['monday', '2026-11-30'],
    ['next Monday', '2026-11-30'],
    ['this friday', '2026-11-27'],
    ['सोमवार', '2026-11-30'],
    ['अगले शुक्रवार', '2026-11-27'],
    ['30 November', '2026-11-30'],
    ['30th November 2026', '2026-11-30'],
    ['November 30', '2026-11-30'],
    ['Nov 30th, 2026', '2026-11-30'],
    ['1 dec', '2026-12-01'],
    ['30/11', '2026-11-30'],
    ['30-11-2026', '2026-11-30'],
    ['05.12.26', '2026-12-05'],
    // A day and month with no year is the next time it comes round.
    ['5 January', '2027-01-05'],
    ['23 November', MONDAY],
    // How the tool messages say a day, so how a model copies one back. The date decides.
    ['Thursday 26 November', '2026-11-26'],
    ['Thursday, 26 November', '2026-11-26'],
    ['friday November 27', '2026-11-27'],
  ])('reads %s on Monday 23 November as %s', (spoken, expected) => {
    expect(resolveSpokenDay(spoken, MONDAY)).toBe(expected);
  });

  it('crosses a month and a year end by the calendar', () => {
    expect(resolveSpokenDay('tomorrow', '2026-12-31')).toBe('2027-01-01');
  });

  it.each([
    'next week',
    'soon',
    '31 November',
    '30/13',
    '2026-02-30',
    'mon',
    'blursday',
    'Thursday soon',
  ])('refuses %s rather than guessing', (spoken) => {
    expect(resolveSpokenDay(spoken, MONDAY)).toBeUndefined();
  });
});

/**
 * A day to check or book, with the model's slips caught. 2026-12-28 is a Monday, the day the
 * agent turned the caller's "Friday" into "Friday 26 December", a Saturday that had passed.
 */
describe('readBookableDay', () => {
  const MONDAY_28 = '2026-12-28';

  it.each([
    ['Friday 1 January', '2027-01-01'],
    ['Tuesday 5 January', '2027-01-05'],
    ['5 January', '2027-01-05'],
    ['Friday', '2027-01-01'],
    ['tomorrow', '2026-12-29'],
    // Gone by more than a month ago: the caller means next year's.
    ['15 November', '2027-11-15'],
  ])('reads %s as %s', (value, day) => {
    expect(readBookableDay(value, MONDAY_28)).toEqual({ kind: 'day', day });
  });

  it('names both days when the weekday is not the date’s, since either half may be the slip', () => {
    expect(readBookableDay('Monday 5 January', MONDAY_28)).toEqual({
      kind: 'weekday-mismatch',
      dated: '2027-01-05',
      coming: '2027-01-04',
    });
  });

  it('catches a date that has just passed, with the coming day of the weekday said', () => {
    expect(readBookableDay('Friday 26 December', MONDAY_28)).toEqual({
      kind: 'passed',
      day: '2026-12-26',
      coming: '2027-01-01',
    });
  });

  it('catches a passed date with no weekday, and offers no day of its own', () => {
    expect(readBookableDay('26 December', MONDAY_28)).toEqual({
      kind: 'passed',
      day: '2026-12-26',
    });
  });

  it('reads a weekday on its own day as next week’s, like resolveSpokenDay', () => {
    expect(readBookableDay('Monday', MONDAY_28)).toEqual({ kind: 'day', day: '2027-01-04' });
  });

  it('says it cannot read what is not a day', () => {
    expect(readBookableDay('whenever', MONDAY_28)).toEqual({ kind: 'unreadable' });
  });
});

describe('spokenDay', () => {
  it('always names the weekday, so a wrong day is heard on the call', () => {
    expect(spokenDay('2026-11-30')).toBe('Monday 30 November');
    expect(spokenDay('2026-11-24')).toBe('Tuesday 24 November');
  });
});

describe('spokenTime', () => {
  it.each([
    ['00:15', '12:15 AM'],
    ['09:05', '9:05 AM'],
    ['12:00', '12:00 PM'],
    ['12:45', '12:45 PM'],
    ['17:00', '5:00 PM'],
    ['19:45', '7:45 PM'],
  ])('says %s as %s', (label, spoken) => {
    expect(spokenTime(label)).toBe(spoken);
  });
});
