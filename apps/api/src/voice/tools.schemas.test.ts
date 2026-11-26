import { describe, expect, it } from 'vitest';
import { bookBodySchema, normaliseClinicTime, rescheduleBodySchema } from './tools.schemas.js';

/**
 * The spellings of a clock time the voice agent may send.
 *
 * The first real booking (2026-11-23) was refused for its time format although the agent
 * had been told `HH:MM`, so these are the spellings a language model produces in practice.
 * Every accepted one must name exactly one minute; anything else is still refused.
 */
describe('normaliseClinicTime', () => {
  it.each([
    ['10:00', '10:00'],
    ['9:30', '09:30'],
    ['09:30:00', '09:30'],
    ['16:30', '16:30'],
    ['0:05', '00:05'],
    ['4:30 PM', '16:30'],
    ['4:30pm', '16:30'],
    ['4 pm', '16:00'],
    ['10:15 a.m.', '10:15'],
    ['12:00 PM', '12:00'],
    ['12:30 AM', '00:30'],
  ])('reads %s as %s', (spoken, expected) => {
    expect(normaliseClinicTime(spoken)).toBe(expected);
  });

  it.each(['24:00', '9:60', '13 pm', '0 am', '09:30:15', 'half past ten', '', '10', '1030'])(
    'refuses %s rather than guessing',
    (spoken) => {
      expect(normaliseClinicTime(spoken)).toBeUndefined();
    },
  );
});

describe('the booking bodies', () => {
  const book = { callerNumber: '+919876500001', date: '2026-11-24' };

  it('hands the service a normalised time', () => {
    const parsed = bookBodySchema.safeParse({
      ...book,
      fullName: 'Test Caller',
      time: ' 9:30 am ',
    });

    expect(parsed.success && parsed.data.time).toBe('09:30');
  });

  it('still refuses a time it cannot read, with the documented message', () => {
    const parsed = rescheduleBodySchema.safeParse({ ...book, time: 'evening' });

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message)).toContain('must be a time as HH:MM');
  });
});
