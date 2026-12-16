import { describe, expect, it } from 'vitest';
import {
  AI_HOURS_ALL_DAYS,
  AI_HOURS_DAY_BITS,
  aiHoursActiveAt,
  aiHoursChangesSchema,
  aiHoursFieldsSchema,
  aiHoursOverlap,
  isValidAiHoursWindow,
  type AiHoursWindow,
} from './ai-hours.js';

const { MONDAY, TUESDAY, SATURDAY, SUNDAY } = AI_HOURS_DAY_BITS;
const at = (hours: number, minutes = 0): number => hours * 60 + minutes;
const window = (daysMask: number, start: number, end: number): AiHoursWindow => ({
  daysMask,
  startMinute: start,
  endMinute: end,
});

describe('aiHoursOverlap', () => {
  it('finds two windows on the same day that share time', () => {
    expect(aiHoursOverlap(window(MONDAY, at(15), at(18)), window(MONDAY, at(17), at(19)))).toBe(
      true,
    );
  });

  it('lets one window end exactly where the next starts', () => {
    expect(aiHoursOverlap(window(MONDAY, at(15), at(18)), window(MONDAY, at(18), at(20)))).toBe(
      false,
    );
  });

  it('ignores windows on different days', () => {
    expect(aiHoursOverlap(window(MONDAY, at(9), at(18)), window(TUESDAY, at(9), at(18)))).toBe(
      false,
    );
  });

  it('finds a window inside another', () => {
    expect(
      aiHoursOverlap(window(AI_HOURS_ALL_DAYS, at(8), at(22)), window(SATURDAY, at(12), at(13))),
    ).toBe(true);
  });

  it('carries a window past midnight into the next day', () => {
    // Monday 20:00 to Tuesday 02:00 collides with Tuesday 01:00 to 03:00.
    expect(aiHoursOverlap(window(MONDAY, at(20), at(2)), window(TUESDAY, at(1), at(3)))).toBe(true);
  });

  it('does not carry a window past midnight into a day it does not reach', () => {
    expect(aiHoursOverlap(window(MONDAY, at(20), at(2)), window(TUESDAY, at(2), at(5)))).toBe(
      false,
    );
  });

  it('treats an end of midnight as the end of the start day', () => {
    expect(aiHoursOverlap(window(MONDAY, at(20), 0), window(TUESDAY, 0, at(1)))).toBe(false);
    expect(aiHoursOverlap(window(MONDAY, at(20), 0), window(MONDAY, at(23), at(23, 30)))).toBe(
      true,
    );
  });

  it('wraps a Sunday night window into Monday morning', () => {
    expect(aiHoursOverlap(window(SUNDAY, at(22), at(1)), window(MONDAY, at(0, 30), at(2)))).toBe(
      true,
    );
    expect(aiHoursOverlap(window(MONDAY, at(0, 30), at(2)), window(SUNDAY, at(22), at(1)))).toBe(
      true,
    );
  });

  it('does not wrap a Sunday night window past where it ends', () => {
    expect(aiHoursOverlap(window(SUNDAY, at(22), at(1)), window(MONDAY, at(1), at(2)))).toBe(false);
  });
});

describe('isValidAiHoursWindow', () => {
  it('refuses a start equal to the end', () => {
    expect(isValidAiHoursWindow(at(9), at(9))).toBe(false);
    expect(isValidAiHoursWindow(at(9), at(18))).toBe(true);
    expect(isValidAiHoursWindow(at(20), at(9))).toBe(true);
  });
});

describe('aiHoursFieldsSchema', () => {
  const valid = { daysMask: 63, startMinute: at(15), endMinute: at(18) };

  it('accepts the fields the app sends', () => {
    expect(aiHoursFieldsSchema.parse({ ...valid, name: 'Afternoon break' }).name).toBe(
      'Afternoon break',
    );
  });

  it('reads an empty or blank name as no name', () => {
    expect(aiHoursFieldsSchema.parse({ ...valid, name: '   ' }).name).toBeNull();
  });

  it.each([
    ['no day', { ...valid, daysMask: 0 }],
    ['a day past Sunday', { ...valid, daysMask: 128 }],
    ['a negative minute', { ...valid, startMinute: -1 }],
    ['a minute past the day', { ...valid, endMinute: 1440 }],
    ['a fractional minute', { ...valid, endMinute: 600.5 }],
    ['an over-long name', { ...valid, name: 'x'.repeat(61) }],
  ])('refuses %s', (_label, body) => {
    expect(aiHoursFieldsSchema.safeParse(body).success).toBe(false);
  });

  it('lets an edit send any subset of the fields', () => {
    expect(aiHoursChangesSchema.parse({ enabled: false })).toEqual({ enabled: false });
  });
});

describe('aiHoursActiveAt', () => {
  const KOLKATA = 'Asia/Kolkata';
  const WEDNESDAY = AI_HOURS_DAY_BITS.WEDNESDAY;
  // 2026-12-16 is a Wednesday. Kolkata is UTC+5:30, so 09:00Z is 14:30 there.
  const afternoon = window(WEDNESDAY, at(14), at(16));

  it('is active inside a window on its day, on the clinic clock', () => {
    expect(aiHoursActiveAt([afternoon], new Date('2026-12-16T09:00:00Z'), KOLKATA)).toBe(true);
  });

  it('is not active before the start, at the end, or after it', () => {
    expect(aiHoursActiveAt([afternoon], new Date('2026-12-16T08:00:00Z'), KOLKATA)).toBe(false);
    expect(aiHoursActiveAt([afternoon], new Date('2026-12-16T10:30:00Z'), KOLKATA)).toBe(false);
    expect(aiHoursActiveAt([afternoon], new Date('2026-12-16T11:00:00Z'), KOLKATA)).toBe(false);
  });

  it('is not active on a day the window does not name', () => {
    // Thursday 17 December, 14:30 in Kolkata.
    expect(aiHoursActiveAt([afternoon], new Date('2026-12-17T09:00:00Z'), KOLKATA)).toBe(false);
  });

  it('carries a window past midnight into the next day, even from Sunday into Monday', () => {
    const overnight = window(SUNDAY, at(22), at(1));
    // Monday 21 December, 00:30 and 01:30 in Kolkata.
    expect(aiHoursActiveAt([overnight], new Date('2026-12-20T19:00:00Z'), KOLKATA)).toBe(true);
    expect(aiHoursActiveAt([overnight], new Date('2026-12-20T20:00:00Z'), KOLKATA)).toBe(false);
  });

  it('is never active with no windows', () => {
    expect(aiHoursActiveAt([], new Date('2026-12-16T09:00:00Z'), KOLKATA)).toBe(false);
  });
});
