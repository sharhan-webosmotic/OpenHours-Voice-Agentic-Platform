import { describe, expect, it } from 'vitest';
import { dueWeek, nextSend, type ReportSchedule } from './weekly-report.schedule.js';

/** When a clinic's weekly report leaves (D-048), for every day and moment that matters. */

const INDIA = 'Asia/Kolkata';
const schedule = (over: Partial<ReportSchedule> = {}): ReportSchedule => ({
  enabled: true,
  recipients: ['owner@clinic.test'],
  sendDay: 'MONDAY',
  sendTime: '09:00',
  scheduledSince: null,
  lastSentWeek: null,
  ...over,
});
const due = (over: Partial<ReportSchedule>, at: string, zone = INDIA): string | undefined =>
  dueWeek(schedule(over), new Date(at), zone)?.firstDay;

describe('dueWeek', () => {
  it('is due from the chosen minute on the chosen day, not a minute before', () => {
    const sent = { lastSentWeek: '2026-12-07' };
    expect(due(sent, '2026-12-21T03:29:59Z')).toBeUndefined();
    expect(due(sent, '2026-12-21T03:30:00Z')).toBe('2026-12-14');
  });

  it.each([
    ['MONDAY', '2026-12-21'],
    ['TUESDAY', '2026-12-22'],
    ['WEDNESDAY', '2026-12-23'],
    ['THURSDAY', '2026-12-24'],
    ['FRIDAY', '2026-12-25'],
    ['SATURDAY', '2026-12-26'],
    ['SUNDAY', '2026-12-27'],
  ] as const)('on %s, reports the last full Monday to Sunday', (sendDay, day) => {
    const over = { sendDay, sendTime: '18:15', lastSentWeek: '2026-12-07' };
    expect(due(over, `${day}T12:44:00Z`)).toBeUndefined();
    expect(due(over, `${day}T12:45:00Z`)).toBe('2026-12-14');
  });

  it('is not due when off, with nobody to send to, or when that week has gone', () => {
    const at = '2026-12-21T04:00:00Z';
    expect(due({ enabled: false }, at)).toBeUndefined();
    expect(due({ recipients: [] }, at)).toBeUndefined();
    expect(due({ lastSentWeek: '2026-12-14' }, at)).toBeUndefined();
  });

  it('never sends for a moment before the report was switched on or moved', () => {
    const over = { sendDay: 'FRIDAY', scheduledSince: '2026-12-22T06:00:00.000Z' } as const;
    expect(due(over, '2026-12-22T06:15:00Z')).toBeUndefined();
    expect(due(over, '2026-12-25T03:30:00Z')).toBe('2026-12-14');
  });

  it('does not repeat a week when the day is moved later in it', () => {
    // Sent on Monday, then moved to Thursday on the Tuesday.
    const over = {
      sendDay: 'THURSDAY',
      scheduledSince: '2026-12-22T06:00:00.000Z',
      lastSentWeek: '2026-12-14',
    } as const;
    expect(due(over, '2026-12-24T03:30:00Z')).toBeUndefined();
    expect(due(over, '2026-12-31T03:30:00Z')).toBe('2026-12-21');
  });

  it('keeps to the clinic’s clock when the clocks change', () => {
    const over = { lastSentWeek: '2027-03-08' };
    // New York moves its clocks on Sunday 14 March 2027: 9:00 AM is 14:00 UTC before, 13:00 after.
    expect(due({ lastSentWeek: '2027-02-22' }, '2027-03-08T13:59:00Z', 'America/New_York')).toBe(
      undefined,
    );
    expect(due({ lastSentWeek: '2027-02-22' }, '2027-03-08T14:00:00Z', 'America/New_York')).toBe(
      '2027-03-01',
    );
    expect(due(over, '2027-03-22T13:00:00Z', 'America/New_York')).toBe('2027-03-15');
  });
});

describe('nextSend', () => {
  const next = (over: Partial<ReportSchedule>, at: string) =>
    nextSend(schedule(over), new Date(at), INDIA);

  it('is the next chosen moment, with the week it will cover', () => {
    const over = {
      sendDay: 'TUESDAY',
      sendTime: '18:15',
      scheduledSince: '2026-12-29T12:30:00.000Z',
    } as const;
    expect(next(over, '2026-12-29T12:31:00Z')).toEqual({
      at: '2026-12-29T12:45:00.000Z',
      week: { firstDay: '2026-12-21', lastDay: '2026-12-27' },
    });
  });

  it('skips a moment whose week has already gone', () => {
    const over = { sendDay: 'THURSDAY', lastSentWeek: '2026-12-21' } as const;
    expect(next(over, '2026-12-29T06:00:00Z')?.at).toBe('2027-01-07T03:30:00.000Z');
  });

  it('is now when a report is late, and nothing while the report is off', () => {
    const now = '2026-12-29T06:00:00.000Z';
    expect(next({}, now)?.at).toBe(now);
    expect(next({ enabled: false }, now)).toBeNull();
  });
});
