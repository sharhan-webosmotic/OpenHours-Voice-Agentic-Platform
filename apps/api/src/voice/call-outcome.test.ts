import { describe, expect, it } from 'vitest';
import { callWindow, resultOf } from './call-outcome.js';

const at = (time: string): Date => new Date(`2026-12-22T${time}.000Z`);

describe('when the agent could have acted on a call', () => {
  it('is the call itself, and the moment after a caller hangs up', () => {
    expect(
      callWindow({ startedAt: at('10:00:00'), endedAt: at('10:02:00'), durationSeconds: 120 }),
    ).toEqual({ from: at('10:00:00'), to: at('10:02:30') });
  });

  it('works out a missing start or end from the length', () => {
    const expected = { from: at('10:00:00'), to: at('10:02:30') };

    expect(callWindow({ startedAt: null, endedAt: at('10:02:00'), durationSeconds: 120 })).toEqual(
      expected,
    );
    expect(callWindow({ startedAt: at('10:00:00'), endedAt: null, durationSeconds: 120 })).toEqual(
      expected,
    );
  });

  it('is unknown when the times are, rather than guessed', () => {
    expect(callWindow({ startedAt: null, endedAt: null, durationSeconds: 120 })).toBeNull();
    expect(
      callWindow({ startedAt: at('10:00:00'), endedAt: null, durationSeconds: null }),
    ).toBeNull();
    expect(
      callWindow({ startedAt: null, endedAt: at('10:00:00'), durationSeconds: null }),
    ).toBeNull();
  });
});

describe('what a call led to, from everything the agent did on it', () => {
  it('is nothing when the agent changed nothing', () => {
    expect(resultOf([])).toBeNull();
  });

  it('is a booking even when it was moved again, linked to where it ended up', () => {
    expect(
      resultOf([
        { kind: 'BOOKED', appointmentId: 'first' },
        { kind: 'RESCHEDULED', appointmentId: 'moved' },
      ]),
    ).toEqual({ outcome: 'BOOKED', appointmentId: 'moved' });
  });

  it('is a booking when an old appointment was cancelled for a new one', () => {
    expect(
      resultOf([
        { kind: 'BOOKED', appointmentId: 'new' },
        { kind: 'CANCELLED', appointmentId: 'old' },
      ]),
    ).toEqual({ outcome: 'BOOKED', appointmentId: 'new' });
  });

  it('is a move or a cancellation when that is all that happened', () => {
    expect(resultOf([{ kind: 'RESCHEDULED', appointmentId: 'a' }])).toEqual({
      outcome: 'RESCHEDULED',
      appointmentId: 'a',
    });
    expect(resultOf([{ kind: 'CANCELLED', appointmentId: 'a' }])).toEqual({
      outcome: 'CANCELLED',
      appointmentId: 'a',
    });
  });
});
