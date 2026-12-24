import { describe, expect, it } from 'vitest';
import { figuresOf, lastFullWeek } from './weekly-report.figures.js';
import { isDue } from './weekly-report.service.js';

const ZONE = 'Asia/Kolkata';
/** Monday 21 December 2026, 10:00 in the clinic (04:30 UTC). */
const MONDAY_10AM = new Date('2026-12-21T04:30:00.000Z');

describe('the week a report covers (D-047)', () => {
  it('is last Monday to Sunday on the clinic’s calendar', () => {
    const week = lastFullWeek(MONDAY_10AM, ZONE);

    expect(week.firstDay).toBe('2026-12-14');
    expect(week.lastDay).toBe('2026-12-20');
    // The clinic's midnights, not UTC's: 14 December 00:00 in Kolkata is 13 December 18:30 UTC.
    expect(week.from.toISOString()).toBe('2026-12-13T18:30:00.000Z');
    expect(week.to.toISOString()).toBe('2026-12-20T18:30:00.000Z');
  });

  it('is the same week on any day of the following week', () => {
    expect(lastFullWeek(new Date('2026-12-26T10:00:00.000Z'), ZONE).firstDay).toBe('2026-12-14');
  });
});

describe('the figures', () => {
  it('counts as the overview does: answered calls, bookings made, and no reschedule twice', () => {
    const at = new Date('2026-12-14T13:00:00.000Z');
    const call = { at, direction: 'INBOUND', outcome: 'BOOKED', needsAttention: false };
    const booking = { createdAt: at, status: 'CONFIRMED' };
    const figures = figuresOf({
      calls: [
        { ...call, status: 'COMPLETED' },
        { ...call, status: 'MISSED' },
      ],
      bookings: [
        { ...booking, source: 'VOICE_AGENT', rescheduledFromId: null },
        { ...booking, source: 'VOICE_AGENT', rescheduledFromId: 'moved' },
        { ...booking, source: 'DASHBOARD', rescheduledFromId: null },
      ],
      aiBilledMinor: 600_000,
    });

    expect(figures).toEqual({
      callsAnswered: 1,
      aiBookings: 1,
      deskBookings: 1,
      aiBilledMinor: 600_000,
    });
  });
});

describe('when a clinic’s report is due', () => {
  const on = { enabled: true, recipients: ['owner@clinic.test'], lastSentWeek: null };

  it('is from Monday 9:00 AM clinic time, and not a minute before', () => {
    expect(isDue(on, new Date('2026-12-21T03:29:00.000Z'), ZONE)).toBe(false); // Mon 08:59
    expect(isDue(on, new Date('2026-12-21T03:30:00.000Z'), ZONE)).toBe(true); // Mon 09:00
  });

  it('is never twice for the same week, and late rather than never', () => {
    expect(isDue({ ...on, lastSentWeek: '2026-12-14' }, MONDAY_10AM, ZONE)).toBe(false);
    // Missed on Monday (the server was down): Tuesday still sends last week's.
    expect(isDue(on, new Date('2026-12-22T04:30:00.000Z'), ZONE)).toBe(true);
  });

  it('is never for a report switched off or with nobody to send it to', () => {
    expect(isDue({ ...on, enabled: false }, MONDAY_10AM, ZONE)).toBe(false);
    expect(isDue({ ...on, recipients: [] }, MONDAY_10AM, ZONE)).toBe(false);
  });
});
