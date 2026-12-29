import { describe, expect, it } from 'vitest';
import { attentionCount, callsByDay, figuresOf, lastFullWeek } from './weekly-report.figures.js';
import { isDue } from './weekly-report.service.js';

const ZONE = 'Asia/Kolkata';
/** Monday 21 December 2026, 10:00 in the clinic (04:30 UTC). */
const MONDAY_10AM = new Date('2026-12-21T04:30:00.000Z');

describe('the week a report covers (D-048)', () => {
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
    const call = {
      at,
      direction: 'INBOUND',
      outcome: 'BOOKED',
      needsAttention: false,
      durationSeconds: 90,
    };
    const booking = { createdAt: at, status: 'CONFIRMED' };
    const figures = figuresOf({
      calls: [
        { ...call, status: 'COMPLETED' },
        // No length recorded: still a call answered, adding no time.
        { ...call, status: 'COMPLETED', durationSeconds: null },
        { ...call, status: 'MISSED' },
      ],
      bookings: [
        { ...booking, source: 'VOICE_AGENT', rescheduledFromId: null },
        { ...booking, source: 'VOICE_AGENT', rescheduledFromId: 'moved' },
        { ...booking, source: 'DASHBOARD', rescheduledFromId: null },
      ],
      aiBilledMinor: 600_000,
      totalBilledMinor: 900_000,
    });

    expect(figures).toEqual({
      callsAnswered: 2,
      callSeconds: 90,
      aiBookings: 1,
      deskBookings: 1,
      aiBilledMinor: 600_000,
      totalBilledMinor: 900_000,
    });
  });
});

describe('calls by day', () => {
  it('counts answered calls on the clinic’s day, not UTC’s, Monday first', () => {
    const call = {
      direction: 'INBOUND',
      status: 'COMPLETED',
      outcome: 'NONE',
      needsAttention: false,
      durationSeconds: 90,
    };
    const counts = callsByDay(
      [
        { ...call, at: new Date('2026-12-13T19:00:00.000Z') }, // Mon 00:30 in Kolkata
        { ...call, at: new Date('2026-12-14T19:00:00.000Z') }, // Tue 00:30
        { ...call, at: new Date('2026-12-20T18:00:00.000Z') }, // Sun 23:30
        { ...call, at: new Date('2026-12-16T06:00:00.000Z'), status: 'MISSED' },
      ],
      lastFullWeek(MONDAY_10AM, ZONE),
      ZONE,
    );

    expect(counts).toEqual([1, 1, 0, 0, 0, 0, 1]);
  });
});

describe('calls to look at', () => {
  it('counts missed, dropped and flagged calls once each, as the dashboard does', () => {
    const call = {
      at: MONDAY_10AM,
      direction: 'INBOUND',
      outcome: 'NONE',
      needsAttention: false,
      durationSeconds: 90,
    };

    expect(
      attentionCount([
        { ...call, status: 'COMPLETED' },
        { ...call, status: 'COMPLETED', needsAttention: true },
        { ...call, status: 'MISSED', needsAttention: true },
        { ...call, status: 'ABANDONED' },
      ]),
    ).toBe(3);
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
