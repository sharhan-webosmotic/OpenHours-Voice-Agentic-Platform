import { describe, expect, it } from 'vitest';
import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_TRANSITIONS,
  canTransition,
  CONFIRMED_MOVE_DAYS,
  confirmedMoveWindow,
  withinConfirmedMoveWindow,
  createAppointmentSchema,
  holdsSlot,
  editAppointmentSchema,
  correctAppointmentSchema,
  rescheduleAppointmentSchema,
  type AppointmentStatus,
} from './appointment.js';

/**
 * EVERY transition is asserted, allowed and refused, which is the feature brief's
 * requirement and is also the only way a table like this stays honest. Five statuses make
 * twenty-five ordered pairs, and a test that checks the interesting four leaves the other
 * twenty-one to be discovered by a user.
 */

const ALLOWED: readonly (readonly [AppointmentStatus, AppointmentStatus])[] = [
  ['SCHEDULED', 'CONFIRMED'],
  ['SCHEDULED', 'CANCELLED'],
  ['SCHEDULED', 'COMPLETED'],
  ['SCHEDULED', 'NO_SHOW'],
  ['CONFIRMED', 'COMPLETED'],
  ['CONFIRMED', 'CANCELLED'],
  ['CONFIRMED', 'NO_SHOW'],
];

describe('the appointment status transitions', () => {
  it('allows exactly the seven moves the table declares', () => {
    // Compared as sorted `from->to` strings, so the assertion is about WHICH moves are
    // allowed rather than the order the enum happens to list the statuses in.
    const allowed = APPOINTMENT_STATUSES.flatMap((from) =>
      APPOINTMENT_STATUSES.filter((to) => canTransition(from, to)).map((to) => `${from}->${to}`),
    );

    expect(allowed.toSorted()).toEqual(ALLOWED.map(([from, to]) => `${from}->${to}`).toSorted());
  });

  it('refuses all eighteen others, including every self-transition', () => {
    const refused: string[] = [];

    for (const from of APPOINTMENT_STATUSES) {
      for (const to of APPOINTMENT_STATUSES) {
        const isAllowed = ALLOWED.some(([a, b]) => a === from && b === to);

        if (!isAllowed) {
          refused.push(`${from}->${to}`);
          expect(canTransition(from, to)).toBe(false);
        }
      }
    }

    expect(refused).toHaveLength(25 - ALLOWED.length);
    // A status cannot be "changed" to itself: the API answers that with a refusal rather
    // than a silent success, so a double-clicked button cannot look like two confirmations.
    expect(refused).toContain('CONFIRMED->CONFIRMED');
  });

  it('never un-confirms, because a reminder would then be sent twice', () => {
    expect(canTransition('CONFIRMED', 'SCHEDULED')).toBe(false);
  });

  it('treats COMPLETED, CANCELLED and NO_SHOW as terminal', () => {
    for (const terminal of ['COMPLETED', 'CANCELLED', 'NO_SHOW'] as const) {
      expect(APPOINTMENT_TRANSITIONS[terminal]).toEqual([]);
    }
  });

  it('does not let a no-show be rewritten as a completed visit', () => {
    expect(canTransition('NO_SHOW', 'COMPLETED')).toBe(false);
  });
});

describe('holdsSlot', () => {
  it('matches the statuses the exclusion constraint covers, and only those', () => {
    expect(APPOINTMENT_STATUSES.filter(holdsSlot)).toEqual(['SCHEDULED', 'CONFIRMED']);
  });
});

describe('createAppointmentSchema', () => {
  const valid = {
    patientId: '0199ff00-0000-7000-8000-000000000001',
    doctorId: '0199ff00-0000-7000-8000-000000000002',
    serviceId: '0199ff00-0000-7000-8000-000000000003',
    startAt: '2026-11-02T03:30:00.000Z',
  };

  it('accepts an instant', () => {
    expect(createAppointmentSchema.parse(valid).startAt).toBe('2026-11-02T03:30:00.000Z');
  });

  it('keeps a note, now that there is a column to keep it in', () => {
    // This test used to assert the opposite: with no column, accepting a note and dropping
    // it would have lost it silently. The column was added on 2026-11-03.
    expect(createAppointmentSchema.parse({ ...valid, notes: ' Prefers mornings. ' })).toMatchObject(
      { notes: 'Prefers mornings.' },
    );
  });

  it('turns a blank note into no note', () => {
    expect(createAppointmentSchema.parse({ ...valid, notes: '   ' }).notes).toBeNull();
  });

  it('books without a note when none is sent', () => {
    expect(createAppointmentSchema.parse(valid)).not.toHaveProperty('notes');
  });

  it('refuses a note longer than the database allows', () => {
    expect(createAppointmentSchema.safeParse({ ...valid, notes: 'x'.repeat(2001) }).success).toBe(
      false,
    );
  });

  it('refuses a local time with no offset, because it names no instant', () => {
    expect(
      createAppointmentSchema.safeParse({ ...valid, startAt: '2026-11-02 09:00' }).success,
    ).toBe(false);
    expect(
      createAppointmentSchema.safeParse({ ...valid, startAt: '2026-11-02T09:00:00' }).success,
    ).toBe(false);
  });

  it('refuses an id that is not a uuid', () => {
    expect(createAppointmentSchema.safeParse({ ...valid, patientId: '1' }).success).toBe(false);
  });

  it('has no endAt, so a client cannot choose how long an appointment is', () => {
    const parsed = createAppointmentSchema.parse({ ...valid, endAt: '2026-11-02T03:35:00.000Z' });

    expect(parsed).not.toHaveProperty('endAt');
  });
});

describe('rescheduleAppointmentSchema', () => {
  it('needs only the new start, leaving the doctor and service as they were', () => {
    const parsed = rescheduleAppointmentSchema.parse({
      startAt: '2026-11-03T03:30:00.000Z',
      reason: '',
    });

    expect(parsed.doctorId).toBeUndefined();
    expect(parsed.serviceId).toBeUndefined();
    expect(parsed.reason).toBeNull();
  });
});

describe('editAppointmentSchema (D-046)', () => {
  it('takes the note and booking answers alone, with no move', () => {
    const parsed = editAppointmentSchema.parse({ notes: '  Bring old ECG ', bloodReport: true });

    expect(parsed.notes).toBe('Bring old ECG');
    expect(parsed.bloodReport).toBe(true);
    expect(parsed.startAt).toBeUndefined();
  });

  it('clears a note sent blank, as every text field on the platform does', () => {
    expect(editAppointmentSchema.parse({ notes: '   ' }).notes).toBeNull();
  });

  it('takes a new doctor without a new time', () => {
    const doctorId = '01930000-0000-7000-8000-000000000201';

    expect(editAppointmentSchema.parse({ doctorId }).doctorId).toBe(doctorId);
  });

  it('refuses an edit that changes nothing, and a reason on its own', () => {
    expect(editAppointmentSchema.safeParse({}).success).toBe(false);
    expect(editAppointmentSchema.safeParse({ reason: 'Patient asked' }).success).toBe(false);
  });
});

describe('correctAppointmentSchema (D-046, amended)', () => {
  const patientId = '01930000-0000-7000-8000-000000000301';

  it('takes a new patient with a reason', () => {
    const parsed = correctAppointmentSchema.parse({
      patientId,
      reason: '  Booked under the wrong name ',
    });

    expect(parsed.patientId).toBe(patientId);
    expect(parsed.reason).toBe('Booked under the wrong name');
  });

  it('refuses a correction with no reason, or one too short to say anything', () => {
    expect(correctAppointmentSchema.safeParse({ patientId }).success).toBe(false);
    expect(correctAppointmentSchema.safeParse({ patientId, reason: ' x ' }).success).toBe(false);
  });

  it('refuses a reason alone, which corrects nothing', () => {
    expect(correctAppointmentSchema.safeParse({ reason: 'Nothing to fix' }).success).toBe(false);
  });
});

describe('the window a confirmed appointment may move within (client requirements, 2026-12-10)', () => {
  const ZONE = 'Asia/Kolkata';
  // Confirmed for 22 December at 10:00 in the clinic (04:30 UTC), moved on 12 December.
  const NOW = new Date('2026-12-12T06:00:00.000Z');
  const window = confirmedMoveWindow(new Date('2026-12-22T04:30:00.000Z'), ZONE, NOW);
  const at = (instant: string) => withinConfirmedMoveWindow(window, new Date(instant), ZONE);

  it('runs to the seventh day after the confirmed day, and not one day more', () => {
    expect(window.lastDay).toBe('2026-12-29');
    expect(at('2026-12-25T04:30:00.000Z')).toBe(true);
    // 29 December at 11:00 PM in the clinic is still the 29th there.
    expect(at('2026-12-29T17:29:00.000Z')).toBe(true);
    expect(at('2026-12-29T18:30:00.000Z')).toBe(false);
    expect(at('2026-12-30T04:30:00.000Z')).toBe(false);
  });

  it('may come earlier than the confirmed day, down to today and not before (2026-12-11)', () => {
    expect(window.firstDay).toBe('2026-12-12');
    expect(at('2026-12-22T04:00:00.000Z')).toBe(true);
    expect(at('2026-12-21T04:30:00.000Z')).toBe(true);
    expect(at('2026-12-12T03:30:00.000Z')).toBe(true);
    // 11 December at 11:00 PM in the clinic is still the day before today there.
    expect(at('2026-12-11T17:30:00.000Z')).toBe(false);
    expect(at('2026-12-10T04:30:00.000Z')).toBe(false);
  });

  it('counts days on the clinic’s calendar, not in UTC', () => {
    // 22 December at 2:00 AM in the clinic is still 21 December in UTC.
    const early = confirmedMoveWindow(new Date('2026-12-21T20:30:00.000Z'), ZONE, NOW);
    expect(early.lastDay).toBe('2026-12-29');
    expect(CONFIRMED_MOVE_DAYS).toBe(7);
  });
});
