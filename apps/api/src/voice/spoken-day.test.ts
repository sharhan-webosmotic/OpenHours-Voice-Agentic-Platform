import { describe, expect, it } from 'vitest';
import { resolveSpokenDay, spokenDay, spokenTime } from './spoken-day.js';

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
