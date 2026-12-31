import { describe, expect, it } from 'vitest';
import type { DayHoursView } from '@clinicai/api-client';
import { WEEKDAYS, clinicHoursSchema, type Weekday } from '@clinicai/shared';
import { callLines, type CallAnswers } from './sampleCall';
import { PRESETS, hoursText, problemIn, rowsFrom, weekFrom } from './weekRows';

const week = (open: Partial<Record<Weekday, readonly (readonly [number, number])[]>>) =>
  WEEKDAYS.map((weekday): DayHoursView => ({
    weekday,
    segments: (open[weekday] ?? []).map(([from, to]) => ({
      opensAtMinute: from * 60,
      closesAtMinute: to * 60,
    })),
  }));

const SPLIT = week({
  MONDAY: [[9, 18]],
  TUESDAY: [[9, 18]],
  WEDNESDAY: [
    [10, 13],
    [17, 20],
  ],
  THURSDAY: [[9, 18]],
  SATURDAY: [[9, 13]],
});

describe('a week as rows', () => {
  it('puts the days that share their hours together, and gives the same week back', () => {
    expect(rowsFrom(SPLIT).map(({ days }) => days)).toEqual([
      ['MONDAY', 'TUESDAY', 'THURSDAY'],
      ['WEDNESDAY'],
      ['SATURDAY'],
    ]);
    expect(weekFrom(rowsFrom(SPLIT))).toEqual(SPLIT);
  });

  it.each(PRESETS)('offers "$label" as a week the server accepts', ({ rows }) => {
    expect(problemIn(rows)).toBeUndefined();
    expect(clinicHoursSchema.safeParse({ days: weekFrom(rows) }).success).toBe(true);
  });

  it('is read out the way people say it', () => {
    expect(hoursText(SPLIT)).toBe(
      'Monday, Tuesday and Thursday, 9 am to 6 pm. Wednesday, 10 am to 1 pm and 5 pm to 8 pm. Saturday, 9 am to 1 pm.',
    );
    expect(hoursText(week({}))).toBe('');
  });

  it.each([
    ['no days', { days: [], sittings: [{ start: '09:00', end: '10:00' }] }, /Choose the days/],
    ['no end', { days: ['MONDAY'], sittings: [{ start: '09:00', end: '' }] }, /a start and an end/],
    [
      'an end before the start',
      { days: ['MONDAY'], sittings: [{ start: '18:00', end: '09:00' }] },
      /end after it starts/,
    ],
    [
      'two that meet',
      {
        days: ['MONDAY'],
        sittings: [
          { start: '13:00', end: '18:00' },
          { start: '09:00', end: '13:00' },
        ],
      },
      /overlap or meet/,
    ],
  ] as const)('refuses %s', (_name, row, message) => {
    expect(problemIn([{ key: 0, ...row }])).toMatch(message);
  });
});

describe('the example call', () => {
  const nothing: CallAnswers = {
    greeting: '',
    address: '',
    city: '',
    week: week({}),
    service: undefined,
    doctor: undefined,
  };

  it('answers nothing it was not given', () => {
    expect(callLines(nothing).every(({ agent }) => agent === undefined)).toBe(true);
    // A street without its city is not an address a caller can use.
    expect(callLines({ ...nothing, address: '4 Lake Road' })[1]?.agent).toBeUndefined();
  });

  it('does not make up a price', () => {
    const service = { name: 'Check-up', durationMinutes: 20, priceMinor: null };
    expect(callLines({ ...nothing, service })[3]?.agent).toBe('It takes 20 min.');
    expect(callLines({ ...nothing, service: { ...service, priceMinor: 0 } })[3]?.agent).toBe(
      'It is ₹0, and takes 20 min.',
    );
  });
});
