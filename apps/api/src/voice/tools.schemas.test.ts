import { describe, expect, it } from 'vitest';
import {
  bookBodySchema,
  checkAvailabilityBodySchema,
  clinicInfoBodySchema,
  normaliseClinicTime,
  rescheduleBodySchema,
} from './tools.schemas.js';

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

describe('a consultation and its answers (client requirements, 2026-12-10)', () => {
  const booking = { date: '2026-12-15', time: '10:00' };

  it('reads a yes and a no as answers, and anything else as not asked', () => {
    const parsed = bookBodySchema.parse({
      ...booking,
      bloodReport: 'No',
      angiography: true,
      otherReports: '  Echo report ',
    });

    expect(parsed.bloodReport).toBe(false);
    expect(parsed.angiography).toBe(true);
    expect(parsed.otherReports).toBe('Echo report');
    expect(bookBodySchema.parse({ ...booking, bloodReport: 'maybe' }).bloodReport).toBeUndefined();
    expect(bookBodySchema.parse({ ...booking, angiography: null }).angiography).toBeUndefined();
  });

  it('takes a consultation as the caller asking for one, and nothing else as that', () => {
    expect(bookBodySchema.parse({ ...booking, consultation: 'yes' }).consultation).toBe(true);
    expect(bookBodySchema.parse({ ...booking, consultation: '' }).consultation).toBeUndefined();
    expect(
      checkAvailabilityBodySchema.parse({ date: 'today', consultation: true }).consultation,
    ).toBe(true);
  });

  it('keeps an area and a city as said, and refuses one longer than a place name', () => {
    expect(bookBodySchema.parse({ ...booking, area: ' Satellite ', city: '' })).toMatchObject({
      area: 'Satellite',
    });
    expect(bookBodySchema.parse({ ...booking, city: '' }).city).toBeUndefined();
    expect(bookBodySchema.safeParse({ ...booking, area: 'x'.repeat(121) }).success).toBe(false);
    expect(bookBodySchema.safeParse({ ...booking, otherReports: 'x'.repeat(501) }).success).toBe(
      false,
    );
  });

  it('asks for this caller’s consultation fee as its own topic', () => {
    expect(
      clinicInfoBodySchema.parse({ topic: 'visit_fee', callerNumber: '+919876500000' }),
    ).toMatchObject({ topic: 'visit_fee', callerNumber: '+919876500000' });
    expect(clinicInfoBodySchema.parse({})).toEqual({ topic: 'general' });
  });
});
