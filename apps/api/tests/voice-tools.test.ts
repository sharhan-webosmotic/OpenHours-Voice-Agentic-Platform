import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { uuidV7 } from '../src/common/uuid.js';
import { logger } from '../src/common/logger.js';
import { jsonBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, mintToolSecret, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { bookableLocal, markHoursCollected, nextBookableLocal } from './support/clinic-schedule.js';
import { addDays, clinicDayOf, weekdayOf } from '@clinicai/shared';
import { spokenDay, spokenTime } from '../src/voice/spoken-day.js';
import {
  identifyCallerResponseSchema,
  lookupPatientResponseSchema,
} from '../src/voice/tools.schemas.js';

/**
 * The voice tool endpoints, driven the way Sarvam will drive them.
 *
 * WHAT THIS SUITE IS ACTUALLY FOR. These six endpoints are the only ones on the platform
 * with no session behind them, and the thing on the other end is a language model talking
 * to a patient. So the questions worth asking are not the usual ones:
 *
 *   - does a secret and only a secret get in, and does a wrong one leak nothing
 *   - is one clinic's agent confined to one clinic's patients
 *   - does a failure arrive as a sentence a patient can be told, rather than as a 500
 *   - does it refuse to GUESS: two patients on one number, a doctor it cannot identify,
 *     three upcoming appointments
 *
 * The last one is the one that matters most and is the easiest to get wrong, because every
 * guess looks like helpfulness until somebody else's appointment is cancelled.
 */

const app = createApp({ readiness: () => Promise.resolve() });

type Envelope = {
  readonly ok: boolean;
  readonly message: string;
  readonly data: Record<string, unknown> | null;
};

let clinic: OrganisationGraph;
let other: OrganisationGraph;
let unasked: OrganisationGraph;
let secret: string;
let otherSecret: string;
let unaskedSecret: string;

const tool = (path: string, token: string) =>
  request(app).post(`/voice/tools/${path}`).set('Authorization', `Bearer ${token}`);

const envelopeOf = (response: { readonly status: number; readonly body: unknown }): Envelope =>
  jsonBody<Envelope>(response as Parameters<typeof jsonBody>[0]);

beforeAll(async () => {
  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'VoiceTools');
    other = await createOrganisationGraph(tx, 'VoiceOther');
    // Deliberately left with no `opening_hours_collected_at`: D-013's "nobody has asked".
    unasked = await createOrganisationGraph(tx, 'VoiceUnasked');

    await markHoursCollected(tx, clinic.organisationId);
    await markHoursCollected(tx, other.organisationId);

    secret = await mintToolSecret(tx, clinic.organisationId);
    otherSecret = await mintToolSecret(tx, other.organisationId);
    unaskedSecret = await mintToolSecret(tx, unasked.organisationId);
  });
}, 180_000);

afterAll(async () => {
  await disconnectAll();
});

describe('authentication is the per-clinic secret and nothing else', () => {
  it('refuses a call with no secret, with a 401 rather than a spoken message', async () => {
    const response = await request(app).post('/voice/tools/clinic-info').send({});

    /**
     * 401 AND NOT 200, which is the one deliberate exception to "every answer is speakable".
     * A missing secret is a misconfigured deployment, not something to tell a patient, and a
     * 200 would make it invisible to whoever is watching the service.
     */
    expect(response.status).toBe(401);
    expect(envelopeOf(response).ok).toBe(false);
  });

  it('refuses a secret that belongs to nobody', async () => {
    const response = await tool('clinic-info', 'not-a-real-secret').send({});

    expect(response.status).toBe(401);
  });

  it('refuses a secret of a different length without a server error', async () => {
    // The constant-time comparison throws on a length mismatch if it is reached unguarded,
    // which would be a 500 and, worse, a timing signal. A 401 is the whole assertion.
    const response = await tool('clinic-info', 'x').send({});

    expect(response.status).toBe(401);
  });

  it('says the same thing for an unknown secret as for a suspended clinic', async () => {
    const suspended = await asPlatform(ownerClient(), async (tx) => {
      const graph = await createOrganisationGraph(tx, 'VoiceSuspended');
      const token = await mintToolSecret(tx, graph.organisationId);
      await tx.organisation.update({
        where: { id: graph.organisationId },
        data: { status: 'SUSPENDED' },
      });
      return token;
    });

    const refused = await tool('clinic-info', suspended).send({});
    const unknown = await tool('clinic-info', 'not-a-real-secret').send({});

    // Indistinguishable on purpose: whoever holds an old secret must not learn the clinic's
    // standing, and whoever is guessing must not learn that they hit a real value.
    expect(refused.status).toBe(401);
    expect(envelopeOf(refused).message).toBe(envelopeOf(unknown).message);
  });
});

describe('one clinic, and only one clinic', () => {
  it('cannot find another clinic’s patient by their number', async () => {
    const response = await tool('lookup-patient', secret).send({
      callerNumber: other.patientPhone,
    });

    // The number exists in the other clinic. The agent is told there is no record, which is
    // the same answer it gets for a number nobody has, because a different answer would
    // confirm that another clinic holds that person.
    expect(response.status).toBe(200);
    expect(envelopeOf(response).data).toMatchObject({ found: false, fullName: null });
  });

  it('and the other clinic’s own agent finds that same patient', async () => {
    // The positive control. Without it the test above would pass just as well against a
    // lookup that found nobody for anybody, which is isolation by breakage.
    const response = await tool('lookup-patient', otherSecret).send({
      callerNumber: other.patientPhone,
    });

    expect(envelopeOf(response).data).toMatchObject({ found: true });
  });

  it('cannot cancel another clinic’s appointment', async () => {
    const theirs = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findFirstOrThrow({
        where: { organisationId: other.organisationId },
        select: { id: true, status: true },
      }),
    );

    const response = await tool('cancel', secret).send({ appointmentId: theirs.id });
    const after = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findFirst({ where: { id: theirs.id }, select: { status: true } }),
    );

    expect(envelopeOf(response).ok).toBe(false);
    // The point of the test: not merely a refusal, but an unchanged appointment.
    expect(after?.status).toBe(theirs.status);
  });
});

describe('what the agent may say about the clinic', () => {
  it('gives the clinic’s own name', async () => {
    const response = await tool('clinic-info', secret).send({});
    const envelope = envelopeOf(response);

    expect(envelope.ok).toBe(true);
    expect(envelope.message).toContain('Test Clinic VoiceTools');
  });

  it('does not announce a closure for a clinic nobody has asked', async () => {
    const response = await tool('clinic-info', unaskedSecret).send({ topic: 'hours' });
    const envelope = envelopeOf(response);

    /**
     * D-013 as a spoken sentence. The clinic has hours rows from the fixture but no
     * `opening_hours_collected_at`, so the platform does not know they were confirmed.
     * Saying "we are closed" on that basis would send a patient away on the strength of a
     * configuration gap.
     */
    expect(envelope.message).not.toMatch(/closed/i);
    expect(envelope.message).toMatch(/call you back/i);
    expect(envelope.data).toMatchObject({ hoursCollected: false });
  });
});

describe('offering times', () => {
  it('offers slots on a day the clinic is open', async () => {
    const when = nextBookableLocal();
    const response = await tool('check-availability', secret).send({ date: when.date });
    const envelope = envelopeOf(response);

    expect(envelope.ok).toBe(true);
    expect(Array.isArray(envelope.data?.['slots'])).toBe(true);
    expect((envelope.data?.['slots'] as readonly unknown[]).length).toBeGreaterThan(0);
  });

  it('turns a day in the past into a question, not an error', async () => {
    const response = await tool('check-availability', secret).send({ date: '2020-01-06' });
    const envelope = envelopeOf(response);

    expect(response.status).toBe(200);
    expect(envelope.message).toMatch(/already passed/i);
    expect(envelope.data).toMatchObject({ reason: 'DAY_IN_THE_PAST' });
  });

  it('asks which doctor rather than picking one it cannot identify', async () => {
    const when = nextBookableLocal();
    const response = await tool('check-availability', secret).send({
      date: when.date,
      doctorName: 'Doctor Who',
    });

    expect(envelopeOf(response).ok).toBe(false);
    expect(envelopeOf(response).message).toMatch(/which doctor/i);
  });

  it('says plainly that a test is not offered when the clinic has only one service', async () => {
    const response = await tool('check-availability', secret).send({
      date: bookableLocal(0).date,
      serviceName: 'ECG',
    });
    const envelope = envelopeOf(response);

    expect(envelope.ok).toBe(false);
    expect(envelope.message).toMatch(
      /^The clinic does not offer ECG\. The clinic offers only .+\. Would you like to book that instead\? \(Today is /,
    );
  });
});

describe('a day the doctor does not sit (2026-12-28)', () => {
  it('says the day is closed, then the doctor’s week, then asks for another day', async () => {
    // The fixture sits on Mondays only, so the Tuesday after the next bookable Monday is shut.
    const tuesday = addDays(nextBookableLocal().date, 1);
    const envelope = envelopeOf(await tool('check-availability', secret).send({ date: tuesday }));

    expect(envelope.message).toMatch(
      new RegExp(
        `^${spokenDay(tuesday)}: The (clinic is closed|doctor is not in) that day\\. The doctor sees patients only at these times: [^?]*\\. Which other day would you like\\?$`,
      ),
    );
  });
});

describe('the day the caller named', () => {
  // The first real call (2026-11-23) offered Tuesday's hours as Monday's: the agent had to
  // invent the date. Now it may send the word, and every answer names the day it resolved.
  it('resolves "today" on the clinic’s calendar and says which day that is', async () => {
    const today = clinicDayOf(new Date(), 'Asia/Kolkata');
    const envelope = envelopeOf(await tool('check-availability', secret).send({ date: 'today' }));

    expect(envelope.data).toMatchObject({ date: today, day: spokenDay(today) });
    expect(envelope.message).toContain(spokenDay(today));
  });

  it('names every free stretch of the day rather than three times and "more"', async () => {
    const when = nextBookableLocal();
    const envelope = envelopeOf(await tool('check-availability', secret).send({ date: when.date }));
    const slots = envelope.data?.['slots'] as readonly { readonly spoken: string }[];

    expect(envelope.message).toMatch(
      new RegExp(
        `^(On ${spokenDay(when.date)}|Today, ${spokenDay(when.date)}, at \\d{1,2}:\\d\\d [AP]M,) there are free times (between|at) `,
      ),
    );
    // The first and last bookable starts are both in the sentence, so the day is complete.
    expect(envelope.message).toContain(slots[0]?.spoken);
    expect(envelope.message).toContain(slots.at(-1)?.spoken);
  });

  /**
   * The model's day slips (2026-12-28): a weekday that is not the date's, and a date with no
   * year that has just gone by. Each is answered with the days to choose, and nothing is saved.
   */
  describe('a day the model wrote wrongly', () => {
    /** The bookable day's date, said with the next day's weekday: "Wednesday 5 January". */
    const mismatched = (date: string): string => {
      const [, ...rest] = spokenDay(date).split(' ');
      const [wrong] = spokenDay(addDays(date, 1)).split(' ');
      return `${wrong ?? ''} ${rest.join(' ')}`;
    };
    const today = (): string => clinicDayOf(new Date(), 'Asia/Kolkata');
    const yesterday = (): string => addDays(today(), -1);
    // On 1 January yesterday was last year, which a date with no year does not mean.
    const yesterdayThisYear = yesterday().slice(0, 4) === today().slice(0, 4);
    const withoutWeekday = (day: string): string => spokenDay(day).split(' ').slice(1).join(' ');

    it('names both days on check_availability when the weekday is not the date’s', async () => {
      const { date } = bookableLocal(0);
      const envelope = envelopeOf(
        await tool('check-availability', secret).send({ date: mismatched(date) }),
      );

      expect(envelope.ok).toBe(false);
      expect(envelope.message).toMatch(
        new RegExp(
          `^The day and the date do not match\\. Do you mean ${spokenDay(date)}, or [A-Z][a-z]+day \\d{1,2} [A-Z][a-z]+\\? \\(Today is `,
        ),
      );
    });

    it.skipIf(!yesterdayThisYear)('says a date that has just passed has passed', async () => {
      const envelope = envelopeOf(
        await tool('check-availability', secret).send({ date: withoutWeekday(yesterday()) }),
      );

      expect(envelope.ok).toBe(false);
      expect(envelope.message).toMatch(
        new RegExp(`^${spokenDay(yesterday())} has already passed\\. Which day would you like\\?`),
      );
    });

    it('books nothing on a mismatched day, and says which days it could be', async () => {
      const line = '+919812300931';
      const { date, time } = bookableLocal(0);
      const envelope = envelopeOf(
        await tool('book', secret).send({
          callerNumber: line,
          fullName: 'Day Slip',
          date: mismatched(date),
          time,
        }),
      );

      expect(envelope).toMatchObject({ ok: false, data: null });
      expect(envelope.message).toMatch(
        /^Nothing has been booked yet\. The day and the date do not match\./,
      );
      expect(
        await asPlatform(ownerClient(), (tx) =>
          tx.patient.count({ where: { organisationId: clinic.organisationId, phone: line } }),
        ),
      ).toBe(0);
    });

    it('moves nothing to a mismatched day', async () => {
      const line = '+919812300932';
      // A clinic of its own and fixed slots, so the file's shared slot counter does not move.
      const first = bookableLocal(0);
      const booked = envelopeOf(
        await tool('book', otherSecret).send({
          callerNumber: line,
          fullName: 'Day Mover',
          ...first,
        }),
      );
      expect(booked.ok).toBe(true);
      const later = bookableLocal(1);

      const moved = envelopeOf(
        await tool('reschedule', otherSecret).send({
          callerNumber: line,
          date: mismatched(later.date),
          time: later.time,
        }),
      );

      expect(moved.ok).toBe(false);
      expect(moved.message).toContain('The day and the date do not match.');
      const row = await asPlatform(ownerClient(), (tx) =>
        tx.appointment.findUniqueOrThrow({
          where: { id: String(booked.data?.['appointmentId']) },
          select: { startAt: true },
        }),
      );
      expect(row.startAt.toISOString()).toBe(booked.data?.['startAt']);
    });

    it('logs the slip by its kind and spelling, never the caller', async () => {
      const info = vi.spyOn(logger, 'info');
      const { date, time } = bookableLocal(0);
      await tool('book', secret).send({
        callerNumber: '+919812300933',
        fullName: 'Logged Slip',
        date: mismatched(date),
        time,
      });

      const logged = info.mock.calls.find(
        ([, message]) => message === 'voice tool caught a day slip',
      );
      expect(logged?.[0]).toMatchObject({
        dayProblem: 'weekday-mismatch',
        requestedDay: mismatched(date),
      });
      expect(JSON.stringify(logged)).not.toContain('Logged Slip');
      expect(JSON.stringify(logged)).not.toContain('9812300933');
      info.mockRestore();
    });
  });

  it('says the doctor’s own working week with the day’s free times (2026-12-21)', async () => {
    // A caller wanted "11 or 12 o'clock" and the agent checked six days in a row, because one
    // day's reply said nothing about the week. Every reply now says when the doctor sits.
    const when = nextBookableLocal();
    const envelope = envelopeOf(await tool('check-availability', secret).send({ date: when.date }));

    expect(envelope.message).toMatch(
      / The doctor sees patients only at these times: [A-Z][a-z]+day(, | to )[^.]*\d{1,2}:\d\d [AP]M to \d{1,2}:\d\d [AP]M[^.]*\. A time outside these is not possible on any day\. Offer only these\. Which time would you like\?$/,
    );
  });

  it('says the doctor’s working week after the clinic’s hours, which are not the same thing', async () => {
    const envelope = envelopeOf(await tool('clinic-info', secret).send({ topic: 'hours' }));

    expect(envelope.message).toMatch(/^Monday: /);
    expect(envelope.message).toMatch(
      / sees patients only at these times: .*\. A time outside these is not possible on any day\./,
    );
  });

  it('hands the agent each time as a label and as it is said, and nothing in UTC', async () => {
    // On 2026-11-24 the agent read the UTC instants beside the labels and offered a caller
    // "11 AM and 2 PM" for a day whose free times were 17:00 to 19:45.
    const when = nextBookableLocal();
    const envelope = envelopeOf(await tool('check-availability', secret).send({ date: when.date }));
    const slots = envelope.data?.['slots'] as readonly Record<string, unknown>[];

    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      expect(Object.keys(slot).sort()).toEqual(['label', 'spoken']);
      expect(slot['spoken']).toBe(spokenTime(String(slot['label'])));
    }
    expect(JSON.stringify(envelope.data)).not.toMatch(/\d{2}:\d{2}:\d{2}(\.\d+)?Z/);
  });

  it('asks for the day again, and books nothing, when it cannot read the day', async () => {
    const when = nextBookableLocal();
    const envelope = envelopeOf(
      await tool('book', secret).send({
        callerNumber: clinic.patientPhone,
        date: 'sometime soon',
        time: when.time,
      }),
    );

    expect(envelope).toMatchObject({ ok: false, data: null });
    expect(envelope.message).toBe(
      'Nothing has been booked yet. Which day would you like? You can say today, tomorrow, a day of the week, or a date.',
    );
  });

  it('reads a date the way the agent actually writes one', async () => {
    const when = nextBookableLocal();
    const [year, month, day] = when.date.split('-');
    const envelope = envelopeOf(
      await tool('check-availability', secret).send({ date: `${day}/${month}/${year}` }),
    );

    expect(envelope.data).toMatchObject({ date: when.date });
  });

  // The client's doctor (2026-12-09): reception confirms every booking the agent makes, so
  // the caller is told the request was sent, never that the appointment is booked.
  it('names the weekday and date, and says reception will confirm, when it takes a booking', async () => {
    const when = nextBookableLocal();
    const envelope = envelopeOf(
      await tool('book', secret).send({ callerNumber: clinic.patientPhone, ...when }),
    );

    expect(envelope.ok).toBe(true);
    expect(envelope.message).toBe(
      `Your request for ${spokenDay(when.date)} at ${spokenTime(when.time)} has been sent to the reception. They will call you to confirm it.`,
    );
    expect(envelope.message).not.toMatch(/booked/i);
  });

  it('tells the agent in words that nothing was booked when the time is unreadable', async () => {
    const when = nextBookableLocal();
    const envelope = envelopeOf(
      await tool('book', secret).send({
        callerNumber: clinic.patientPhone,
        date: when.date,
        time: 'evening',
      }),
    );

    // The agent once said "booked" over an `ok: false`. The sentence now says otherwise.
    expect(envelope).toMatchObject({ ok: false, data: null });
    expect(envelope.message).toBe(
      'Nothing has been booked yet. I did not catch the time. Which of the times I offered would you like?',
    );
  });

  it('says nothing was booked when the slot has gone', async () => {
    const when = nextBookableLocal();
    // Taken by somebody else: the same caller asking again is their own booking, not a loss.
    await tool('book', secret).send({
      callerNumber: '+919812300033',
      fullName: 'Earlier Caller',
      ...when,
      callId: uuidV7(),
      toolCallId: uuidV7(),
    });

    const second = envelopeOf(
      await tool('book', secret).send({
        callerNumber: clinic.patientPhone,
        ...when,
        callId: uuidV7(),
        toolCallId: uuidV7(),
      }),
    );

    expect(second.ok).toBe(false);
    expect(second.message).toMatch(/^Nothing has been booked yet\./);
  });

  it('answers a time the clinic cannot take with the times it can', async () => {
    const when = nextBookableLocal();
    const envelope = envelopeOf(
      await tool('book', secret).send({
        callerNumber: clinic.patientPhone,
        date: when.date,
        // The fixture's clinic closes at 17:00.
        time: '18:00',
      }),
    );

    expect(envelope).toMatchObject({ ok: false, data: null });
    expect(envelope.message).toMatch(/^Nothing has been booked yet\. /);
    expect(envelope.message).toContain(
      `On ${spokenDay(when.date)} there are free times between 9:00 AM and`,
    );
  });
});

/**
 * ONE LINE, MORE THAN ONE PERSON (2026-11-24). One caller, ringing from one phone, became
 * three patients: a misheard surname made a second record and a new name a third, silently.
 * A family genuinely shares a line, so the number stays non-unique; what changed is that a
 * second record is now made only when the caller says it is for somebody new.
 */
describe('one line, more than one person', () => {
  const recordsOn = async (phone: string) =>
    asPlatform(ownerClient(), (tx) =>
      tx.patient.findMany({
        where: { organisationId: clinic.organisationId, phone },
        select: { id: true, contactPhone: true },
      }),
    );

  const book = (body: Record<string, unknown>) =>
    tool('book', secret).send({ ...nextBookableLocal(), ...body });

  it('asks before making a second record on a line that already has a patient', async () => {
    const line = '+919812300801';
    expect(envelopeOf(await book({ callerNumber: line, fullName: 'Sahil Sojitra' })).ok).toBe(true);

    const second = envelopeOf(await book({ callerNumber: line, fullName: 'Meera Sojitra' }));

    expect(second).toMatchObject({ ok: false, data: null });
    expect(second.message).toBe(
      'Nothing has been booked yet. Is this appointment for someone new, or for a patient already registered on this number? If already registered, please tell me their full name as the clinic has it.',
    );
    // The stored name is never said to whoever holds the phone.
    expect(second.message).not.toContain('Sahil');
    expect(await recordsOn(line)).toHaveLength(1);
  });

  it('makes the second record once the caller says it is for somebody new', async () => {
    const line = '+919812300802';
    await book({ callerNumber: line, fullName: 'Sahil Sojitra' });

    const second = envelopeOf(
      await book({ callerNumber: line, fullName: 'Meera Sojitra', newPatient: 'yes' }),
    );

    expect(second.ok).toBe(true);
    expect(await recordsOn(line)).toHaveLength(2);
  });

  it('books a surname heard another way on the same person, not a new one', async () => {
    const line = '+919812300803';
    await book({ callerNumber: line, fullName: 'Sahil Sojitra' });

    const again = envelopeOf(await book({ callerNumber: line, fullName: 'Sahil Suchitra' }));

    expect(again.ok).toBe(true);
    expect(await recordsOn(line)).toHaveLength(1);
  });

  it('keeps a different number the caller gives as the contact number, and finds by the line', async () => {
    const line = '+919812300804';
    const booked = envelopeOf(
      await book({ callerNumber: line, fullName: 'Ramesh Iyer', phone: '91234 56780' }),
    );

    expect(booked.ok).toBe(true);
    expect(await recordsOn(line)).toEqual([
      expect.objectContaining({ contactPhone: '+919123456780' }),
    ]);
    // The contact number is never how anybody is found.
    const fromContact = envelopeOf(
      await tool('lookup-patient', secret).send({ callerNumber: '+919123456780' }),
    );
    expect(fromContact.data).toMatchObject({ found: false });
  });

  it('keeps no contact number when the caller keeps the line they rang from', async () => {
    const line = '+919812300805';
    await book({ callerNumber: line, fullName: 'Lata Iyer', phone: line });

    expect(await recordsOn(line)).toEqual([expect.objectContaining({ contactPhone: null })]);
  });

  it('reads an empty or null field as not given, rather than refusing the request', async () => {
    // What Sarvam sends for a line it cannot see, and what a model sends for a field it skips.
    const lookup = await tool('lookup-patient', secret).send({ callerNumber: null, fullName: '' });

    expect(lookup.status).toBe(200);
    expect(envelopeOf(lookup).data).toMatchObject({ found: false, needsName: true });
  });
});

describe('booking by voice', () => {
  it('books for a caller the clinic already knows', async () => {
    const when = nextBookableLocal();
    const response = await tool('book', secret).send({
      callerNumber: clinic.patientPhone,
      date: when.date,
      time: when.time,
    });
    const envelope = envelopeOf(response);

    expect(envelope.ok).toBe(true);
    expect(envelope.data?.['appointmentId']).toBeDefined();

    const row = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findFirst({
        where: { id: String(envelope.data?.['appointmentId']) },
        select: { source: true, organisationId: true },
      }),
    );

    // Provenance on the row itself, so a receptionist looking at the diary can see that the
    // agent booked it rather than a person.
    expect(row?.source).toBe('VOICE_AGENT');
    expect(row?.organisationId).toBe(clinic.organisationId);
  });

  it('creates a record for a caller it has never heard of, with the name they gave', async () => {
    const when = nextBookableLocal();
    const phone = '+919812300077';

    const response = await tool('book', secret).send({
      callerNumber: phone,
      fullName: 'Voice New Caller',
      date: when.date,
      time: when.time,
    });

    expect(envelopeOf(response).ok).toBe(true);

    const created = await asPlatform(ownerClient(), (tx) =>
      tx.patient.findFirst({
        where: { organisationId: clinic.organisationId, phone },
        select: { fullName: true },
      }),
    );

    expect(created?.fullName).toBe('Voice New Caller');
  });

  it('asks for a name rather than registering a caller without one', async () => {
    const when = nextBookableLocal();
    const response = await tool('book', secret).send({
      callerNumber: '+919812300088',
      date: when.date,
      time: when.time,
    });

    expect(envelopeOf(response).ok).toBe(false);
    expect(envelopeOf(response).message).toMatch(/full name/i);

    const created = await asPlatform(ownerClient(), (tx) =>
      tx.patient.count({
        where: { organisationId: clinic.organisationId, phone: '+919812300088' },
      }),
    );

    // Nothing written on a refusal: a record with no name is worse than no record.
    expect(created).toBe(0);
  });

  it('books once when the same tool call arrives twice', async () => {
    const when = nextBookableLocal();
    const body = {
      callerNumber: clinic.patientPhone,
      date: when.date,
      time: when.time,
      callId: `call-${uuidV7()}`,
      toolCallId: 'book-1',
    };

    const first = envelopeOf(await tool('book', secret).send(body));
    const second = envelopeOf(await tool('book', secret).send(body));

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    // The same appointment, and the agent is told so it does not confirm twice.
    expect(second.data?.['appointmentId']).toBe(first.data?.['appointmentId']);
    expect(second.data?.['replayed']).toBe(true);
  });

  it('tells the caller a slot has gone rather than failing the call', async () => {
    const when = nextBookableLocal();

    const first = envelopeOf(
      await tool('book', secret).send({ callerNumber: clinic.patientPhone, ...when }),
    );
    // Somebody else, so this is a genuine second attempt at a taken slot rather than a
    // repeat. The exclusion constraint refuses it; the patient hears a sentence.
    const second = await tool('book', secret).send({
      callerNumber: '+919812300066',
      fullName: 'Second Caller',
      ...when,
    });

    expect(first.ok).toBe(true);
    expect(second.status).toBe(200);
    expect(envelopeOf(second).ok).toBe(false);
    expect(envelopeOf(second).message.length).toBeGreaterThan(0);
  });

  it('answers a repeated booking with no key as the booking it already made (2026-11-25)', async () => {
    const when = nextBookableLocal();
    const line = '+919812300055';
    // What Sarvam sends: no call id, no tool call id, no header. The same body twice.
    const body = { callerNumber: line, fullName: 'Repeated Request', ...when };

    const first = envelopeOf(await tool('book', secret).send(body));
    const second = envelopeOf(await tool('book', secret).send(body));

    // Before the fix the second copy was refused by the first, and the caller, told their
    // slot was "no longer available", booked another one.
    expect(second).toMatchObject({ ok: true, data: { replayed: true } });
    expect(second.data?.['appointmentId']).toBe(first.data?.['appointmentId']);
    expect(second.message).not.toMatch(/no longer available|taken/i);
    expect(
      await asPlatform(ownerClient(), (tx) =>
        tx.appointment.count({
          where: { organisationId: clinic.organisationId, patient: { phone: line } },
        }),
      ),
    ).toBe(1);
  });

  it('books again over a cancelled booking rather than calling it a repeat', async () => {
    const when = nextBookableLocal();
    const body = { callerNumber: '+919812300044', fullName: 'Cancelled Then Rebooked', ...when };

    const first = envelopeOf(await tool('book', secret).send(body));
    await asPlatform(ownerClient(), (tx) =>
      tx.appointment.update({
        where: { id: String(first.data?.['appointmentId']) },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      }),
    );
    const second = envelopeOf(await tool('book', secret).send(body));

    expect(second).toMatchObject({ ok: true, data: { replayed: false } });
    expect(second.data?.['appointmentId']).not.toBe(first.data?.['appointmentId']);
  });

  it('asks which patient when one number has two records', async () => {
    const phone = '+919812300099';

    await asPlatform(ownerClient(), async (tx) => {
      for (const fullName of ['Shared Number One', 'Shared Number Two']) {
        await tx.patient.create({
          data: { id: uuidV7(), organisationId: clinic.organisationId, fullName, phone },
        });
      }
    });

    const when = nextBookableLocal();
    const response = await tool('lookup-patient', secret).send({ callerNumber: phone });
    const envelope = envelopeOf(response);

    // Nobody is chosen: no single name is handed over as the caller's.
    expect(envelope.data).toMatchObject({ found: false, needsName: true, fullName: null });
    /**
     * THE NAMES ON A SMALL SHARED LINE ARE GIVEN (2026-12-21, amends D-025, approved by the
     * clinic). A caller on a family's number was treated as a stranger and booked as a new
     * patient. The agent now asks which of them the call is about.
     */
    expect(envelope.message).toBe(
      'This number has these patients registered: Shared Number One and Shared Number Two. Ask which of them this call is about, or whether it is for someone new.',
    );
    expect(envelope.data).toMatchObject({
      patientContext:
        'Patients registered on this number: Shared Number One; Shared Number Two. The caller has not said which of them this call is about.',
    });

    const booked = await tool('book', secret).send({
      callerNumber: phone,
      date: when.date,
      time: when.time,
    });
    expect(envelopeOf(booked)).toMatchObject({
      ok: false,
      message:
        'Nothing has been booked yet. Which patient is this for: Shared Number One or Shared Number Two? Or is it for someone new?',
    });

    // With the name, the same number resolves to one record and books.
    const narrowed = await tool('book', secret).send({
      callerNumber: phone,
      fullName: 'Shared Number Two',
      date: when.date,
      time: when.time,
    });
    expect(envelopeOf(narrowed).ok).toBe(true);
  });
});

describe('moving and cancelling', () => {
  const bookFor = async (phone: string): Promise<string> => {
    const when = nextBookableLocal();
    const envelope = envelopeOf(
      await tool('book', secret).send({
        callerNumber: phone,
        fullName: 'Voice Mover',
        date: when.date,
        time: when.time,
      }),
    );

    if (!envelope.ok) {
      throw new Error(`could not book: ${envelope.message}`);
    }

    return String(envelope.data?.['appointmentId']);
  };

  it('moves an appointment the caller is identified by their number', async () => {
    const phone = '+919812300111';
    await bookFor(phone);

    const when = nextBookableLocal();
    const response = await tool('reschedule', secret).send({
      callerNumber: phone,
      date: when.date,
      time: when.time,
    });

    expect(envelopeOf(response).ok).toBe(true);
    expect(envelopeOf(response).data?.['appointmentId']).toBeDefined();
  });

  it('moves it when the model fills appointmentId with a placeholder (2026-11-25)', async () => {
    const phone = '+919812300777';
    await bookFor(phone);

    const when = nextBookableLocal();
    const moved = envelopeOf(
      await tool('reschedule', secret).send({
        callerNumber: phone,
        appointmentId: 'current_appointment_id',
        date: when.date,
        time: when.time,
      }),
    );

    expect(moved.ok).toBe(true);
    expect(moved.message).toMatch(/^The appointment is moved to /);

    // The same placeholder on a cancel finds the moved booking by the line, as with none.
    const cancelled = envelopeOf(
      await tool('cancel', secret).send({ callerNumber: phone, appointmentId: 'abc' }),
    );
    expect(cancelled.ok).toBe(true);
  });

  it('asks which day when the caller has more than one appointment booked', async () => {
    const phone = '+919812300222';
    await bookFor(phone);
    await bookFor(phone);

    const when = nextBookableLocal();
    const response = await tool('reschedule', secret).send({
      callerNumber: phone,
      date: when.date,
      time: when.time,
    });

    // Moving the wrong one of two appointments is worse than a question.
    expect(envelopeOf(response).ok).toBe(false);
    expect(envelopeOf(response).message).toMatch(/more than one/i);
  });

  it('reads the caller’s booking back on a lookup, by day and time only', async () => {
    const phone = '+919812300744';
    const appointmentId = await bookFor(phone);
    const row = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findUniqueOrThrow({ where: { id: appointmentId }, select: { startAt: true } }),
    );
    const day = clinicDayOf(row.startAt, 'Asia/Kolkata');

    const envelope = envelopeOf(await tool('lookup-patient', secret).send({ callerNumber: phone }));
    const upcoming = envelope.data?.['upcoming'] as readonly Record<string, unknown>[];

    expect(envelope.message).toMatch(
      new RegExp(
        `^Thank you\\. I can see an appointment on ${spokenDay(day)} at \\d{1,2}:\\d\\d [AP]M\\.$`,
      ),
    );
    expect(upcoming).toHaveLength(1);
    // `service` since D-025's second amendment: the caller's own booking says what it is for.
    expect(Object.keys(upcoming[0] ?? {}).sort()).toEqual([
      'appointmentId',
      'date',
      'day',
      'service',
      'spoken',
      'time',
    ]);
    expect(upcoming[0]).toMatchObject({ appointmentId, date: day, service: 'Consultation' });
  });

  it('says plainly when the line has no upcoming booking', async () => {
    const phone = '+919812300755';
    const appointmentId = await bookFor(phone);
    await tool('cancel', secret).send({ callerNumber: phone, appointmentId });

    const envelope = envelopeOf(await tool('lookup-patient', secret).send({ callerNumber: phone }));

    expect(envelope.message).toBe(
      'Thank you. I cannot see an upcoming appointment on this number.',
    );
    expect(envelope.data).toMatchObject({ found: true, upcoming: [] });
  });

  it('says the clinic policy and the last day when a confirmed booking is moved too far (D-036)', async () => {
    const phone = '+919812300733';
    const appointmentId = await bookFor(phone);
    // Reception confirms it.
    const row = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.update({
        where: { id: appointmentId },
        data: { status: 'CONFIRMED' },
        select: { startAt: true },
      }),
    );
    const day = clinicDayOf(row.startAt, 'Asia/Kolkata');
    const plusDays = (days: number): string =>
      new Date(Date.parse(`${day}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
    const lastDay = new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(new Date(`${plusDays(7)}T00:00:00.000Z`));

    const envelope = envelopeOf(
      await tool('reschedule', secret).send({
        callerNumber: phone,
        appointmentId,
        date: plusDays(10),
        time: '11:00',
      }),
    );

    expect(envelope).toMatchObject({ ok: false, data: null });
    expect(envelope.message).toBe(
      `The appointment has not been moved yet. As per the clinic policy, I can move this appointment to any day up to ${lastDay}. I will not be able to move it after that date. If you like, I can move it to another day up to ${lastDay}.`,
    );
    expect(envelope.message).not.toMatch(/refund/i);
  });

  it('does not move an appointment to a time the clinic cannot take, and offers what it can', async () => {
    const phone = '+919812300766';
    const appointmentId = await bookFor(phone);
    const before = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findUniqueOrThrow({ where: { id: appointmentId }, select: { startAt: true } }),
    );

    const when = nextBookableLocal();
    const envelope = envelopeOf(
      await tool('reschedule', secret).send({
        callerNumber: phone,
        date: when.date,
        time: '18:00',
      }),
    );
    const after = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findUniqueOrThrow({
        where: { id: appointmentId },
        select: { startAt: true, status: true },
      }),
    );

    expect(envelope).toMatchObject({ ok: false, data: null });
    expect(envelope.message).toMatch(/^The appointment has not been moved yet\. /);
    expect(envelope.message).toContain(`On ${spokenDay(when.date)} there are free times`);
    expect(after.startAt).toEqual(before.startAt);
    expect(after.status).not.toBe('RESCHEDULED');
  });

  it('cancels, and says so without needing an id from the caller', async () => {
    const phone = '+919812300333';
    const appointmentId = await bookFor(phone);

    const response = await tool('cancel', secret).send({
      callerNumber: phone,
      reason: 'Cannot make it',
    });

    expect(envelopeOf(response).ok).toBe(true);

    const row = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findFirst({ where: { id: appointmentId }, select: { status: true } }),
    );

    expect(row?.status).toBe('CANCELLED');
  });

  // The clinic, 2026-12-14 (D-036 amended): a confirmed visit is not cancelled on a call.
  it('does not cancel a confirmed appointment, and offers a move up to the last day', async () => {
    const phone = '+919812300334';
    const appointmentId = await bookFor(phone);
    const row = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.update({
        where: { id: appointmentId },
        data: { status: 'CONFIRMED' },
        select: { startAt: true },
      }),
    );
    const day = clinicDayOf(row.startAt, 'Asia/Kolkata');
    const lastDay = new Date(Date.parse(`${day}T00:00:00.000Z`) + 7 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const envelope = envelopeOf(
      await tool('cancel', secret).send({ callerNumber: phone, reason: 'Cannot make it' }),
    );

    expect(envelope).toMatchObject({ ok: false, data: null });
    expect(envelope.message).toBe(
      `Nothing has been cancelled yet. As per the clinic policy, a confirmed appointment cannot be cancelled, and the advance paid is non-refundable. If you like, I can move it to another day up to ${spokenDay(lastDay)}.`,
    );
    const after = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findFirst({ where: { id: appointmentId }, select: { status: true } }),
    );
    expect(after?.status).toBe('CONFIRMED');
  });

  it('offers a call back rather than cancelling something else', async () => {
    const response = await tool('cancel', secret).send({ callerNumber: '+919812300444' });

    expect(envelopeOf(response).ok).toBe(false);
    expect(envelopeOf(response).message).toMatch(/call you back/i);
  });
});

describe('which booking on a shared line (D-025)', () => {
  type Slot = { readonly date: string; readonly time: string };

  /** The next test slot on a different day from `after`: slots fill one Monday at a time. */
  const slotAfterDay = (after: Slot): Slot => {
    let next = nextBookableLocal();
    while (next.date === after.date) {
      next = nextBookableLocal();
    }
    return next;
  };

  const bookOn = async (
    line: string,
    fullName: string,
    when: Slot,
    newPatient = false,
  ): Promise<string> => {
    const envelope = envelopeOf(
      await tool('book', secret).send({
        callerNumber: line,
        fullName,
        ...when,
        ...(newPatient ? { newPatient: 'yes' } : {}),
      }),
    );

    if (!envelope.ok) {
      throw new Error(`could not book: ${envelope.message}`);
    }

    return String(envelope.data?.['appointmentId']);
  };

  const statusOf = async (appointmentId: string) =>
    asPlatform(ownerClient(), async (tx) =>
      tx.appointment.findUniqueOrThrow({
        where: { id: appointmentId },
        select: { status: true, startAt: true },
      }),
    );

  const lookup = async (line: string, fullName: string) =>
    envelopeOf(await tool('lookup-patient', secret).send({ callerNumber: line, fullName }));

  it('a first name two records share reads back the line’s bookings, never the names', async () => {
    const line = '+919812300811';
    const first = nextBookableLocal();
    const onlyFirstName = await bookOn(line, 'Rohit', first);
    await tool('cancel', secret).send({ callerNumber: line, appointmentId: onlyFirstName });
    const second = nextBookableLocal();
    await bookOn(line, 'Rohit Sharma', second, true);

    const envelope = await lookup(line, 'Rohit');

    expect(envelope.message).toBe(
      `Thank you. I can see an appointment on this number on ${spokenDay(second.date)} at ${spokenTime(second.time)}. Is that the one you are calling about?`,
    );
    expect(envelope.message).not.toContain('Sharma');
    // Two records share "Rohit", so neither is named in `data`.
    expect(envelope.data).toMatchObject({ onThisNumber: true, needsName: false, fullName: null });
  });

  it('a name the line does not know still hears the line’s bookings', async () => {
    const line = '+919812300812';
    const when = nextBookableLocal();
    await bookOn(line, 'Meera Shah', when);

    const envelope = await lookup(line, 'Kavita Rao');

    expect(envelope.message).toContain(
      `on this number on ${spokenDay(when.date)} at ${spokenTime(when.time)}`,
    );
    expect(envelope.message).not.toContain('Meera');
    // The name settled nobody, so nobody on the line is named in `data` either.
    expect(envelope.data).toMatchObject({ found: false, fullName: null });
  });

  it('on a family line, names only the record the caller named, never the others', async () => {
    const line = '+919812300880';
    await bookOn(line, 'Suresh Mehta', nextBookableLocal());
    await bookOn(line, 'Kiran Mehta', nextBookableLocal(), true);

    const envelope = await lookup(line, 'Kiran Mehta');

    expect(envelope.data).toMatchObject({ found: true, fullName: 'Kiran Mehta' });
    expect(JSON.stringify(envelope)).not.toContain('Suresh');
    expect(envelope.message).not.toContain('Kiran');
  });

  it('moves the booking on the day the caller names, and leaves the other', async () => {
    const line = '+919812300813';
    const firstDay = nextBookableLocal();
    const secondDay = slotAfterDay(firstDay);
    const first = await bookOn(line, 'Anil Kapoor', firstDay);
    const second = await bookOn(line, 'Anil Kapoor', secondDay);

    const target = nextBookableLocal();
    const moved = envelopeOf(
      await tool('reschedule', secret).send({
        callerNumber: line,
        currentDate: secondDay.date,
        ...target,
      }),
    );

    expect(moved.ok).toBe(true);
    expect((await statusOf(first)).status).toBe('SCHEDULED');
    // A move closes the old row and opens a new one linked to it.
    expect((await statusOf(second)).status).toBe('CANCELLED');
    expect(
      await asPlatform(ownerClient(), (tx) =>
        tx.appointment.count({ where: { rescheduledFromId: second } }),
      ),
    ).toBe(1);
  });

  it('picks one of two family bookings on one day by its time', async () => {
    const line = '+919812300814';
    const father = nextBookableLocal();
    const son = nextBookableLocal();
    const fathers = await bookOn(line, 'Suresh Patel', father);
    const sons = await bookOn(line, 'Kiran Patel', { date: father.date, time: son.time }, true);

    const cancelled = envelopeOf(
      await tool('cancel', secret).send({
        callerNumber: line,
        currentDate: father.date,
        currentTime: spokenTime(son.time),
      }),
    );

    expect(cancelled.ok).toBe(true);
    expect((await statusOf(sons)).status).toBe('CANCELLED');
    expect((await statusOf(fathers)).status).toBe('SCHEDULED');
  });

  it('acts on the day even when the name was misheard', async () => {
    const line = '+919812300815';
    const firstDay = nextBookableLocal();
    const secondDay = slotAfterDay(firstDay);
    const mothers = await bookOn(line, 'Lata Joshi', firstDay);
    const daughters = await bookOn(line, 'Pooja Joshi', secondDay, true);

    const cancelled = envelopeOf(
      await tool('cancel', secret).send({
        callerNumber: line,
        fullName: 'Puja Jyoshi Kumar',
        currentDate: secondDay.date,
      }),
    );

    expect(cancelled.ok).toBe(true);
    expect((await statusOf(daughters)).status).toBe('CANCELLED');
    expect((await statusOf(mothers)).status).toBe('SCHEDULED');
  });

  it('changes nothing for a day with no booking, and reads back the days there are', async () => {
    const line = '+919812300816';
    const when = nextBookableLocal();
    const booked = await bookOn(line, 'Nikhil Rao', when);
    const before = await statusOf(booked);
    const elsewhere = slotAfterDay(when);

    const envelope = envelopeOf(
      await tool('reschedule', secret).send({
        callerNumber: line,
        currentDate: elsewhere.date,
        ...nextBookableLocal(),
      }),
    );

    expect(envelope).toMatchObject({ ok: false, data: null });
    expect(envelope.message).toBe(
      `The appointment has not been moved yet. I cannot see an appointment on this number on ${spokenDay(elsewhere.date)}. I can see an appointment on this number on ${spokenDay(when.date)} at ${spokenTime(when.time)}. Is that the one you are calling about?`,
    );
    expect(await statusOf(booked)).toEqual(before);
  });

  it('asks which one, with the days, when nothing says which of several', async () => {
    const line = '+919812300817';
    const firstDay = nextBookableLocal();
    const secondDay = slotAfterDay(firstDay);
    await bookOn(line, 'Farah Khan', firstDay);
    await bookOn(line, 'Farah Khan', secondDay);

    const envelope = envelopeOf(
      await tool('cancel', secret).send({ callerNumber: line, fullName: 'Farah Khan' }),
    );

    expect(envelope.ok).toBe(false);
    expect(envelope.message).toBe(
      `Nothing has been cancelled yet. There is more than one appointment on this number, on ${spokenDay(firstDay.date)} at ${spokenTime(firstDay.time)} and on ${spokenDay(secondDay.date)} at ${spokenTime(secondDay.time)}. Which one should I change?`,
    );
  });
});

describe('the audit trail names the agent, since the actor column cannot', () => {
  it('records a voice cancellation with its actor in the metadata', async () => {
    const phone = '+919812300555';
    const when = nextBookableLocal();

    const booked = envelopeOf(
      await tool('book', secret).send({
        callerNumber: phone,
        fullName: 'Voice Audited',
        date: when.date,
        time: when.time,
      }),
    );
    const appointmentId = String(booked.data?.['appointmentId']);

    await tool('cancel', secret).send({
      callerNumber: phone,
      appointmentId,
      reason: 'Driven by a test.',
    });

    const row = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'appointment.cancelled', entityId: appointmentId },
        select: { actorUserId: true, actorRole: true, metadata: true, organisationId: true },
      }),
    );

    expect(row).not.toBeNull();
    /**
     * The honest shape of the gap: no actor user and no actor role, because the agent is
     * neither, and the `role` enum has six values. `actorSource` is what answers "who", and
     * a naming convention is a weaker control than a column. Recorded in docs/BACKLOG.md.
     */
    expect(row?.actorUserId).toBeNull();
    expect(row?.actorRole).toBeNull();
    expect(row?.organisationId).toBe(clinic.organisationId);
    expect(row?.metadata).toMatchObject({ actorSource: 'VOICE_AGENT' });
  });
});

/**
 * A clinic that saved "two per slot" before the cap existed (review I5).
 *
 * The database allows one live appointment per doctor at a time, so the agent offered the
 * second patient a time and then said it had just been taken. The stored value is written
 * straight to the table here, because the settings form can no longer save it.
 */
/**
 * PATIENTS PER SLOT ON A CALL (D-026, 2026-11-30). The agent books a time while fewer than the
 * clinic's patients per slot hold it, and the per-doctor lock keeps a race inside that number.
 * A clinic of its own, so the setting reaches no other test.
 */
describe('patients per slot on a call (D-026)', () => {
  let roomy: OrganisationGraph;
  let roomySecret: string;

  beforeAll(async () => {
    await asPlatform(ownerClient(), async (tx) => {
      roomy = await createOrganisationGraph(tx, 'VoiceCapacity');
      await markHoursCollected(tx, roomy.organisationId);
      roomySecret = await mintToolSecret(tx, roomy.organisationId);
      await tx.clinicBookingPolicy.update({
        where: { organisationId: roomy.organisationId },
        data: { maxPerSlot: 4 },
      });
    });
  }, 120_000);

  const offeredTimes = async (date: string): Promise<readonly string[]> => {
    const offered = envelopeOf(await tool('check-availability', roomySecret).send({ date }));
    return ((offered.data?.['slots'] ?? []) as readonly { readonly label: string }[]).map(
      (slot) => slot.label,
    );
  };

  it('offers a time until its four places are booked, then not', async () => {
    const when = bookableLocal(0);

    for (const index of [1, 2, 3]) {
      const booked = envelopeOf(
        await tool('book', roomySecret).send({
          callerNumber: `+9198124001${String(10 + index)}`,
          fullName: `Sharing Caller ${String(index)}`,
          ...when,
        }),
      );
      expect(booked.ok).toBe(true);
    }
    expect(await offeredTimes(when.date)).toContain(when.time);

    const fourth = envelopeOf(
      await tool('book', roomySecret).send({
        callerNumber: '+919812400120',
        fullName: 'Sharing Caller 4',
        ...when,
      }),
    );
    expect(fourth.ok).toBe(true);
    expect(await offeredTimes(when.date)).not.toContain(when.time);
  });

  it('ten new callers at once into four places: four booked, six told, four records', async () => {
    const when = bookableLocal(1);
    const lines = Array.from({ length: 10 }, (_, index) => `+9198124002${String(10 + index)}`);

    const responses = await Promise.all(
      lines.map((line, index) =>
        tool('book', roomySecret).send({
          callerNumber: line,
          fullName: `Crowding Caller ${String(index)}`,
          ...when,
        }),
      ),
    );

    const rows = await asPlatform(ownerClient(), async (tx) => ({
      patients: await tx.patient.count({
        where: { organisationId: roomy.organisationId, phone: { in: lines } },
      }),
      appointments: await tx.appointment.count({
        where: { organisationId: roomy.organisationId, patient: { phone: { in: lines } } },
      }),
    }));

    expect({
      statuses: [...new Set(responses.map((response) => response.status))],
      booked: responses.filter((response) => envelopeOf(response).ok).length,
      ...rows,
    }).toEqual({ statuses: [200], booked: 4, patients: 4, appointments: 4 });
  });

  it('a caller retried ten times into a roomy slot is still one booking', async () => {
    const when = bookableLocal(2);
    const line = '+919812400399';

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        tool('book', roomySecret).send({ callerNumber: line, fullName: 'Retried Roomy', ...when }),
      ),
    );

    const appointments = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.count({
        where: { organisationId: roomy.organisationId, patient: { phone: line } },
      }),
    );

    // Room for four does not make four copies of one request into four bookings.
    expect(responses.every((response) => envelopeOf(response).ok)).toBe(true);
    expect(appointments).toBe(1);
  });
});

/**
 * WHO IS CALLING is the caller's own line, never a number they say (Feature 3 review, C2 and
 * I6). Before this, any caller could say a neighbour's number, hear the neighbour's name read
 * back, learn they were a patient here, and cancel their appointment.
 */
describe('a clinic that lists several services', () => {
  // The first real calls (2026-11-23) all failed here: several services, none named, and a
  // bare "What would you like to come in for?" that the model answered with invented times.
  let several: OrganisationGraph;
  let severalSecret: string;

  beforeAll(async () => {
    await asPlatform(ownerClient(), async (tx) => {
      several = await createOrganisationGraph(tx, 'VoiceServices');
      await markHoursCollected(tx, several.organisationId);

      const serviceId = uuidV7();
      await tx.service.create({
        data: {
          id: serviceId,
          organisationId: several.organisationId,
          name: 'Follow-up review',
          durationMinutes: 15,
          priceMinor: 40000,
        },
      });
      await tx.doctorService.create({
        data: {
          id: uuidV7(),
          organisationId: several.organisationId,
          doctorId: several.ids['doctors'] ?? '',
          serviceId,
        },
      });

      severalSecret = await mintToolSecret(tx, several.organisationId);
    });
  }, 60_000);

  // The client's doctor (2026-12-09): a fee is said only when the caller asks, so the list of
  // services carries none, and the agent cannot read one out with every service.
  it('names each service with its length and no fee', async () => {
    const envelope = envelopeOf(
      await tool('clinic-info', severalSecret).send({ topic: 'services' }),
    );

    expect(envelope.message).toMatch(/^The clinic offers: /);
    expect(envelope.message).toContain('Follow-up review, 15 minutes');
    expect(envelope.message).toContain('Consultation, 30 minutes');
    expect(envelope.message).not.toMatch(/₹|fee/i);
    // One doctor is no choice, so no doctor is named.
    expect(envelope.message).not.toContain(', with ');
  });

  // Sarvam hands the model only `message` (2026-11-24): fees in `data`, in paise, never
  // reached it, and a raw 40000 read aloud is ₹40,000.
  it('says each service’s fee in rupees when the fees are asked for', async () => {
    const envelope = envelopeOf(await tool('clinic-info', severalSecret).send({ topic: 'fees' }));

    expect(envelope.ok).toBe(true);
    expect(envelope.message).toMatch(/^The fees are: /);
    expect(envelope.message).toContain('Follow-up review, ₹400');
    // A price nobody set is not "free".
    expect(envelope.message).toContain('Consultation, fee not listed');
    expect(envelope.message).not.toContain('40000');
    expect(envelope.message).not.toContain('minutes');
  });

  it('answers a general question with the services, the address and every FAQ', async () => {
    const envelope = envelopeOf(await tool('clinic-info', severalSecret).send({}));

    expect(envelope.message).toMatch(/^This is Test Clinic VoiceServices\. The clinic offers: /);
    expect(envelope.message).toContain('Follow-up review, 15 minutes');
    expect(envelope.message).not.toContain('₹');
    expect(envelope.message).toContain('Do you have parking? Yes, behind the building.');
    expect(envelope.message).toMatch(/Today is \w+ \d{1,2} \w+ and the time now is /);
  });

  it('names the choices, and the day, when no service was given', async () => {
    const envelope = envelopeOf(
      await tool('check-availability', severalSecret).send({ date: 'tomorrow' }),
    );

    expect(envelope.ok).toBe(false);
    expect(envelope.message).toMatch(
      /^Which is the visit for: Consultation or Follow-up review\? \(Today is \w+ \d{1,2} \w+, and the time now is \d{1,2}:\d\d [AP]M\.\)$/,
    );
  });

  it('matches the caller’s words to a service, hyphen or not', async () => {
    const when = nextBookableLocal();
    const envelope = envelopeOf(
      await tool('check-availability', severalSecret).send({
        date: when.date,
        serviceName: 'follow up review',
      }),
    );

    expect(envelope.ok).toBe(true);
    expect((envelope.data?.['slots'] as readonly unknown[]).length).toBeGreaterThan(0);
  });

  it('books nothing, and says so first, when the service is still open', async () => {
    const when = nextBookableLocal();
    const envelope = envelopeOf(
      await tool('book', severalSecret).send({
        callerNumber: several.patientPhone,
        date: when.date,
        time: when.time,
      }),
    );

    expect(envelope).toMatchObject({ ok: false, data: null });
    expect(envelope.message).toMatch(
      /^Nothing has been booked yet\. Which is the visit for: Consultation or Follow-up review\?$/,
    );
  });

  // 2026-12-29: "I could not find that treatment" was spoken as "nothing free tomorrow".
  it('says the clinic does not offer a service it has not got, and names what it has', async () => {
    const envelope = envelopeOf(
      await tool('check-availability', severalSecret).send({
        date: 'tomorrow',
        serviceName: 'ECG',
      }),
    );

    expect(envelope.ok).toBe(false);
    expect(envelope.message).toMatch(
      /^The clinic does not offer ECG\. The clinic offers: Consultation or Follow-up review\. Which would you like\? \(Today is /,
    );
    expect(envelope.message).not.toContain('could not find');
  });

  it('books nothing for a service the clinic has not got, and says it is not offered', async () => {
    // Nothing is booked, so this takes no share of the file's slot counter.
    const when = bookableLocal(0);
    const phone = '+919812300791';
    const envelope = envelopeOf(
      await tool('book', severalSecret).send({
        callerNumber: phone,
        fullName: 'Ecg Asker',
        date: when.date,
        time: when.time,
        serviceName: 'ECG',
      }),
    );

    expect(envelope).toMatchObject({ ok: false, data: null });
    expect(envelope.message).toMatch(
      /^Nothing has been booked yet\. The clinic does not offer ECG\. The clinic offers: /,
    );
    const booked = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.count({
        where: { organisationId: several.organisationId, patient: { phone } },
      }),
    );
    expect(booked).toBe(0);
  });
});

describe('which doctor, when the clinic has several (client feedback, 2026-12-11)', () => {
  // The fixture's own doctor offers only the fixture's Consultation. Asha offers ECG and Echo,
  // Vikram only Echo, and nobody offers Holter.
  let doctors: OrganisationGraph;
  let doctorsSecret: string;
  let ashaId: string;

  beforeAll(async () => {
    await asPlatform(ownerClient(), async (tx) => {
      doctors = await createOrganisationGraph(tx, 'VoiceDoctors');
      await markHoursCollected(tx, doctors.organisationId);
      const organisationId = doctors.organisationId;

      const service = async (name: string): Promise<string> => {
        const id = uuidV7();
        await tx.service.create({ data: { id, organisationId, name, durationMinutes: 15 } });
        return id;
      };
      const doctor = async (fullName: string, serviceIds: readonly string[]): Promise<string> => {
        const id = uuidV7();
        await tx.doctor.create({ data: { id, organisationId, fullName } });
        await tx.doctorWorkingHours.create({
          data: {
            id: uuidV7(),
            organisationId,
            doctorId: id,
            weekday: 'MONDAY',
            startAtMinute: 9 * 60,
            endAtMinute: 17 * 60,
          },
        });
        for (const serviceId of serviceIds) {
          await tx.doctorService.create({
            data: { id: uuidV7(), organisationId, doctorId: id, serviceId },
          });
        }
        return id;
      };

      const ecg = await service('ECG');
      const echo = await service('Echo');
      await service('Holter');
      ashaId = await doctor('Dr Asha Rao', [ecg, echo]);
      await doctor('Dr Vikram Shah', [echo]);

      doctorsSecret = await mintToolSecret(tx, organisationId);
    });
  }, 60_000);

  // "Which doctors do you have?" had no answer on a real call (2026-12-11): the services did not
  // say who offers them, so the agent could not name a doctor until a booking asked.
  it('names who offers each service when the caller asks what the clinic offers', async () => {
    const envelope = envelopeOf(
      await tool('clinic-info', doctorsSecret).send({ topic: 'services' }),
    );

    expect(envelope.ok).toBe(true);
    expect(envelope.message).toContain('ECG, 15 minutes, with Dr Asha Rao;');
    expect(envelope.message).toContain('Echo, 15 minutes, with Dr Asha Rao or Dr Vikram Shah;');
    expect(envelope.message).toContain('Holter, 15 minutes, with no doctor at the moment');
    expect(envelope.message).not.toMatch(/₹|fee/i);
  });

  it('books the one doctor who offers the service, without asking', async () => {
    const envelope = envelopeOf(
      await tool('check-availability', doctorsSecret).send({
        date: bookableLocal(0).date,
        serviceName: 'ECG',
      }),
    );

    expect(envelope.ok).toBe(true);
    expect((envelope.data?.['slots'] as readonly unknown[]).length).toBeGreaterThan(0);
  });

  it('asks only among the doctors who offer the service', async () => {
    const envelope = envelopeOf(
      await tool('check-availability', doctorsSecret).send({
        date: bookableLocal(0).date,
        serviceName: 'Echo',
      }),
    );

    expect(envelope.ok).toBe(false);
    expect(envelope.message).toMatch(
      /^Which doctor would you like to see for Echo: Dr Asha Rao or Dr Vikram Shah\? \(Today is /,
    );
    expect(envelope.message).not.toContain('Doctor VoiceDoctors');
  });

  it('takes the doctor the caller chose', async () => {
    const envelope = envelopeOf(
      await tool('check-availability', doctorsSecret).send({
        date: bookableLocal(0).date,
        serviceName: 'Echo',
        doctorName: 'Vikram Shah',
      }),
    );

    expect(envelope.ok).toBe(true);
  });

  it('says so when no doctor offers the service, and offers a call back', async () => {
    const envelope = envelopeOf(
      await tool('check-availability', doctorsSecret).send({
        date: bookableLocal(0).date,
        serviceName: 'Holter',
      }),
    );

    expect(envelope.ok).toBe(false);
    expect(envelope.message).toMatch(
      /^None of the doctors offers Holter at the moment\. I can have the clinic call you back\./,
    );
  });

  it('asks for the service first when neither the service nor the doctor is named', async () => {
    const envelope = envelopeOf(
      await tool('check-availability', doctorsSecret).send({ date: bookableLocal(0).date }),
    );

    expect(envelope.ok).toBe(false);
    expect(envelope.message).toMatch(/^Which is the visit for: /);
  });

  it('books the doctor who offers the service when the caller named none', async () => {
    const when = bookableLocal(1);
    const envelope = envelopeOf(
      await tool('book', doctorsSecret).send({
        callerNumber: '+919812300744',
        fullName: 'Meera Joshi',
        date: when.date,
        time: when.time,
        serviceName: 'ECG',
      }),
    );

    expect(envelope.ok).toBe(true);
    // The fixture brings an appointment of its own, so this one is found by its patient.
    const booked = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findMany({
        where: { organisationId: doctors.organisationId, patient: { fullName: 'Meera Joshi' } },
        select: { doctorId: true },
      }),
    );
    expect(booked).toEqual([{ doctorId: ashaId }]);
  });
});

describe('the caller is identified by their own line', () => {
  it('reads a key typed with a stray space, as Sarvam sent " callerNumber" (2026-11-25)', async () => {
    const line = '+919812300888';
    const first = envelopeOf(
      await tool('book', secret).send({
        ' callerNumber': line,
        fullName: 'Space Key',
        phone: '',
        newPatient: 'yes',
        ...nextBookableLocal(),
      }),
    );

    expect(first.ok).toBe(true);
    expect(
      await asPlatform(ownerClient(), (tx) =>
        tx.patient.count({ where: { organisationId: clinic.organisationId, phone: line } }),
      ),
    ).toBe(1);
  });

  it('logs an unreadable caller number by its shape, never its digits', async () => {
    const warn = vi.spyOn(logger, 'warn');

    const envelope = envelopeOf(
      await tool('book', secret).send({
        callerNumber: 'user_9876543',
        fullName: 'Shape Check',
        ...nextBookableLocal(),
      }),
    );

    expect(envelope.message).toContain('Could I take a number the clinic can reach you on?');
    const logged = warn.mock.calls.find(
      ([, message]) => message === 'voice tool got a caller number it could not read',
    );
    expect(logged?.[0]).toEqual({
      callerNumberShape: { length: 12, digits: 7, leadingPlus: false, letters: true },
    });
    expect(JSON.stringify(logged)).not.toContain('9876543');
    warn.mockRestore();
  });

  const storedName = async (patientId: string): Promise<string> =>
    (
      await asPlatform(ownerClient(), (tx) =>
        tx.patient.findUniqueOrThrow({ where: { id: patientId }, select: { fullName: true } }),
      )
    ).fullName;

  it('a registered line proceeds, and the stored name is handed over in data, never said', async () => {
    const name = await storedName(clinic.ids.patients ?? '');
    const lookup = await tool('lookup-patient', secret).send({ callerNumber: clinic.patientPhone });

    // D-025 amended 2026-12-07: the one matched record's name goes to the agent in `data`.
    expect(envelopeOf(lookup).data).toMatchObject({ found: true, fullName: name });
    expect(envelopeOf(lookup).message).not.toContain(name);

    const when = nextBookableLocal();
    const booked = await tool('book', secret).send({ callerNumber: clinic.patientPhone, ...when });

    expect(envelopeOf(booked).ok).toBe(true);
    expect(JSON.stringify(booked.body)).not.toContain(name);
  });

  it('an unknown line is a new caller, and nothing says whether a record exists', async () => {
    const unknownLine = '+919812300601';
    const lookup = envelopeOf(
      await tool('lookup-patient', secret).send({ callerNumber: unknownLine }),
    );
    // The same answer a line with no caller number at all gets: nothing was searched.
    const withheld = envelopeOf(await tool('lookup-patient', secret).send({}));

    expect(lookup.data).toMatchObject({ found: false, needsName: true, fullName: null });
    expect(lookup.message).toBe(withheld.message);
    expect(lookup.data).toEqual(withheld.data);
  });

  describe('a caller who speaks somebody else’s number', () => {
    const strangerLine = '+919812300602';

    it('is not looked up by it: the spoken number is ignored', async () => {
      const name = await storedName(clinic.ids.patients ?? '');
      const response = await tool('lookup-patient', secret).send({
        callerNumber: strangerLine,
        phone: clinic.patientPhone,
      });

      expect(envelopeOf(response).data).toMatchObject({ found: false, fullName: null });
      expect(JSON.stringify(response.body)).not.toContain(name);
    });

    it('cannot cancel or move that number’s appointment, by number or by id', async () => {
      const when = nextBookableLocal();
      const theirs = envelopeOf(
        await tool('book', secret).send({ callerNumber: clinic.patientPhone, ...when }),
      );
      const appointmentId = String(theirs.data?.['appointmentId']);
      const later = nextBookableLocal();

      const attempts = [
        await tool('cancel', secret).send({
          callerNumber: strangerLine,
          phone: clinic.patientPhone,
        }),
        await tool('cancel', secret).send({ callerNumber: strangerLine, appointmentId }),
        await tool('cancel', secret).send({ appointmentId }),
        await tool('reschedule', secret).send({
          callerNumber: strangerLine,
          appointmentId,
          ...later,
        }),
      ];

      for (const attempt of attempts) {
        expect(attempt.status).toBe(200);
        expect(envelopeOf(attempt).ok).toBe(false);
        expect(envelopeOf(attempt).message).toMatch(/call you back/i);
      }

      const row = await asPlatform(ownerClient(), (tx) =>
        tx.appointment.findUniqueOrThrow({
          where: { id: appointmentId },
          select: { status: true, startAt: true },
        }),
      );
      expect(row.status).toBe('SCHEDULED');
    });

    it('books as a NEW patient when their own line is withheld, never as the owner of the number', async () => {
      const when = nextBookableLocal();
      const before = await asPlatform(ownerClient(), (tx) =>
        tx.patient.count({
          where: { organisationId: clinic.organisationId, phone: clinic.patientPhone },
        }),
      );

      const booked = envelopeOf(
        await tool('book', secret).send({
          phone: clinic.patientPhone,
          fullName: 'Withheld Line Caller',
          ...when,
        }),
      );

      expect(booked.ok).toBe(true);

      const appointment = await asPlatform(ownerClient(), (tx) =>
        tx.appointment.findUniqueOrThrow({
          where: { id: String(booked.data?.['appointmentId']) },
          select: { patient: { select: { id: true, fullName: true } } },
        }),
      );

      // Not attached to the record the spoken number belongs to.
      expect(appointment.patient.id).not.toBe(clinic.ids.patients);
      expect(appointment.patient.fullName).toBe('Withheld Line Caller');
      expect(
        await asPlatform(ownerClient(), (tx) =>
          tx.patient.count({
            where: { organisationId: clinic.organisationId, phone: clinic.patientPhone },
          }),
        ),
      ).toBe(before + 1);
    });
  });

  it('a withheld line with no number spoken is asked for one, so the booking is not lost', async () => {
    const when = nextBookableLocal();
    const response = envelopeOf(
      await tool('book', secret).send({ fullName: 'No Number Yet', ...when }),
    );

    expect(response.ok).toBe(false);
    expect(response.message).toMatch(/number the clinic can reach you on/i);
  });
});

/**
 * A new caller's record and their booking commit or roll back together (Feature 3 review,
 * I4). They used to be two transactions, so every refused booking left a patient behind.
 */
describe('ten callers racing for one slot', () => {
  type RaceResponse = { readonly status: number; readonly body: unknown };

  const raceOutcome = (
    responses: readonly RaceResponse[],
    rows: { readonly patients: number; readonly appointments: number },
  ) => ({
    statuses: [...new Set(responses.map((response) => response.status))],
    booked: responses.filter((response) => envelopeOf(response).ok).length,
    refusals: [
      ...new Set(
        responses
          .filter((response) => !envelopeOf(response).ok)
          .map((response) => envelopeOf(response).message)
          // Both wordings of a taken slot are one outcome. Anything else, such as the neutral
          // sentence a server error becomes, appears verbatim and fails the comparison.
          .map((message) => (/taken|no longer available/i.test(message) ? 'slot taken' : message)),
      ),
    ].sort(),
    ...rows,
  });

  const ONE_WINNER = {
    statuses: [200],
    booked: 1,
    refusals: ['slot taken'],
    patients: 1,
    appointments: 1,
  };

  it('ten NEW callers: one booking, nine spoken refusals, and exactly one new record', async () => {
    const when = nextBookableLocal();
    const lines = Array.from({ length: 10 }, (_, index) => `+9198123007${String(10 + index)}`);

    const responses = await Promise.all(
      lines.map((line, index) =>
        tool('book', secret).send({
          callerNumber: line,
          fullName: `Racing Caller ${String(index)}`,
          ...when,
        }),
      ),
    );

    const rows = await asPlatform(ownerClient(), async (tx) => ({
      patients: await tx.patient.count({
        where: { organisationId: clinic.organisationId, phone: { in: lines } },
      }),
      appointments: await tx.appointment.count({
        where: { organisationId: clinic.organisationId, patient: { phone: { in: lines } } },
      }),
    }));

    // One comparison of the whole picture, so a failure says what every caller was told.
    expect(raceOutcome(responses, rows)).toEqual(ONE_WINNER);
  });

  it('one NEW caller whose booking is retried ten times without a key: one record, all told booked', async () => {
    const when = nextBookableLocal();
    const line = '+919812300799';

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        tool('book', secret).send({ callerNumber: line, fullName: 'Retried Caller', ...when }),
      ),
    );

    const rows = await asPlatform(ownerClient(), async (tx) => ({
      patients: await tx.patient.count({
        where: { organisationId: clinic.organisationId, phone: line },
      }),
      appointments: await tx.appointment.count({
        where: { organisationId: clinic.organisationId, patient: { phone: line } },
      }),
    }));

    // Every copy is the same request, so every copy is told it is booked: a copy refused by
    // its own twin is how a caller came to be told their slot had gone (2026-11-25).
    expect(raceOutcome(responses, rows)).toEqual({
      statuses: [200],
      booked: 10,
      refusals: [],
      patients: 1,
      appointments: 1,
    });
  });

  it('a replayed booking from a withheld line creates no second record', async () => {
    const when = nextBookableLocal();
    const body = {
      phone: '+919812300798',
      fullName: 'Withheld Replay',
      ...when,
      callId: `call-${uuidV7()}`,
      toolCallId: 'book-replay',
    };

    const first = envelopeOf(await tool('book', secret).send(body));
    const second = envelopeOf(await tool('book', secret).send(body));

    expect(second.data?.['appointmentId']).toBe(first.data?.['appointmentId']);
    expect(second.data?.['replayed']).toBe(true);
    expect(
      await asPlatform(ownerClient(), (tx) =>
        tx.patient.count({
          where: { organisationId: clinic.organisationId, phone: '+919812300798' },
        }),
      ),
    ).toBe(1);
  });
});

describe('what the agent is told about a returning caller (D-025, second amendment)', () => {
  const DAY_MS = 86_400_000;

  /**
   * A past visit `daysAgo` at 11:30 in the clinic, which is 06:00 UTC, so the clinic's day
   * and the UTC day are the same. Written directly because no tool closes a visit (D-024).
   */
  const pastVisit = async (
    patientId: string,
    daysAgo: number,
    status: 'COMPLETED' | 'CANCELLED' | 'NO_SHOW',
  ): Promise<Date> => {
    const day = new Date(Date.now() - daysAgo * DAY_MS);
    const startAt = new Date(`${day.toISOString().slice(0, 10)}T06:00:00.000Z`);

    await asPlatform(ownerClient(), (tx) =>
      tx.appointment.create({
        data: {
          id: uuidV7(),
          organisationId: clinic.organisationId,
          patientId,
          doctorId: clinic.ids['doctors'] ?? '',
          serviceId: clinic.ids['services'] ?? '',
          startAt,
          endAt: new Date(startAt.getTime() + 30 * 60_000),
          status,
          source: 'DASHBOARD',
        },
      }),
    );

    return startAt;
  };

  /** A record with every field the summary must never carry filled in. */
  const patientOn = async (line: string, fullName: string): Promise<string> => {
    const id = uuidV7();
    await asPlatform(ownerClient(), (tx) =>
      tx.patient.create({
        data: {
          id,
          organisationId: clinic.organisationId,
          fullName,
          phone: line,
          email: 'never.said@test.invalid',
          contactPhone: '+919812399999',
          notes: 'Known asthmatic, on salbutamol',
        },
      }),
    );
    return id;
  };

  /** How the summary says a past day: the year is added only when it is not this year's. */
  const pastDay = (startAt: Date): string => {
    const day = clinicDayOf(startAt, 'Asia/Kolkata');
    const thisYear = clinicDayOf(new Date(), 'Asia/Kolkata').slice(0, 4);
    return day.startsWith(thisYear) ? spokenDay(day) : `${spokenDay(day)} ${day.slice(0, 4)}`;
  };

  const lookup = async (body: Record<string, unknown>) => {
    const response = await tool('lookup-patient', secret).send(body);
    // The documented schema and what the endpoint sends must not drift apart.
    expect(lookupPatientResponseSchema.safeParse(response.body).success).toBe(true);
    return envelopeOf(response);
  };

  const NEVER_IN_CONTEXT = [
    'asthmatic',
    'salbutamol',
    'never.said',
    '9812399999',
    'prescription',
    'diagnos',
  ];

  // With the doctor on each (D-025, third amendment), so "book me with my previous doctor" can
  // be done without asking (client feedback, 2026-12-11).
  it('sums up one matched caller: name, visits, the last one, and what is booked', async () => {
    const line = '+919812300890';
    const patientId = await patientOn(line, 'Lalit Varma');
    await pastVisit(patientId, 40, 'COMPLETED');
    const last = await pastVisit(patientId, 9, 'COMPLETED');
    // Neither of these happened, so neither is a visit.
    await pastVisit(patientId, 5, 'CANCELLED');
    await pastVisit(patientId, 3, 'NO_SHOW');
    const when = nextBookableLocal();
    const booked = envelopeOf(await tool('book', secret).send({ callerNumber: line, ...when }));
    expect(booked.ok).toBe(true);

    const envelope = await lookup({ callerNumber: line });

    expect(envelope.data).toMatchObject({ found: true, fullName: 'Lalit Varma' });
    expect(envelope.data?.['patientContext']).toBe(
      `Name: Lalit Varma. Past visits: 2. Last visit: Consultation on ${pastDay(last)} with Doctor VoiceTools. Upcoming: ${spokenDay(when.date)} at ${spokenTime(when.time)} for Consultation with Doctor VoiceTools (awaiting the clinic’s confirmation).`,
    );
    // The doctor is the caller's own summary only, never the per-booking list said back.
    expect(envelope.data?.['upcoming']).not.toContainEqual(
      expect.objectContaining({ doctorName: expect.anything() as unknown }),
    );
    expect(envelope.data?.['upcoming']).toEqual([
      expect.objectContaining({ date: when.date, service: 'Consultation' }),
    ]);
    const context = String(envelope.data?.['patientContext']);
    expect(context.length).toBeLessThan(400);
    for (const excluded of NEVER_IN_CONTEXT) {
      expect(context.toLowerCase()).not.toContain(excluded);
    }
    // The spoken sentence is unchanged by the summary: no name, no history.
    expect(envelope.message).not.toContain('Lalit');
    expect(envelope.message).not.toContain('Past visits');

    // Once reception confirms it, the summary says so.
    await asPlatform(ownerClient(), (tx) =>
      tx.appointment.updateMany({
        where: { patientId, status: 'SCHEDULED' },
        data: { status: 'CONFIRMED' },
      }),
    );
    const confirmed = await lookup({ callerNumber: line });
    expect(String(confirmed.data?.['patientContext'])).toContain(
      'Past visits: 2. Last visit: Consultation',
    );
    expect(String(confirmed.data?.['patientContext'])).toContain(
      'for Consultation with Doctor VoiceTools (confirmed).',
    );
  });

  it('says plainly when a matched caller has no visits and nothing booked', async () => {
    const line = '+919812300891';
    await patientOn(line, 'Nisha Rao');

    const envelope = await lookup({ callerNumber: line });

    expect(envelope.data).toEqual({
      found: true,
      needsName: false,
      fullName: 'Nisha Rao',
      patientContext: 'Name: Nisha Rao. Past visits: 0. No upcoming appointments.',
      upcoming: [],
    });
  });

  it('tells only the names on a family line until one record is named', async () => {
    const line = '+919812300892';
    const fathers = await patientOn(line, 'Ramesh Iyer');
    await patientOn(line, 'Divya Iyer');
    await pastVisit(fathers, 12, 'COMPLETED');
    const when = nextBookableLocal();
    await tool('book', secret).send({ callerNumber: line, fullName: 'Ramesh Iyer', ...when });

    const unnamed = await lookup({ callerNumber: line });

    // Only the names on the line, never a visit, a count or what anybody is seen for.
    expect(unnamed.data).toMatchObject({
      found: false,
      fullName: null,
      patientContext:
        'Patients registered on this number: Divya Iyer; Ramesh Iyer. The caller has not said which of them this call is about.',
    });
    expect(String(unnamed.data?.['patientContext'])).not.toContain('Past visits');
    // The father's booking is read back by day and time, never by what it is for.
    expect(unnamed.data?.['upcoming']).toEqual([
      expect.objectContaining({ date: when.date, service: null }),
    ]);

    // The daughter is named: her own summary, and still nothing of her father's.
    const daughter = await lookup({ callerNumber: line, fullName: 'Divya Iyer' });

    expect(daughter.data).toMatchObject({
      found: true,
      fullName: 'Divya Iyer',
      onThisNumber: true,
      patientContext: 'Name: Divya Iyer. Past visits: 0. No upcoming appointments.',
    });
    expect(daughter.data?.['upcoming']).toEqual([expect.objectContaining({ service: null })]);
    expect(JSON.stringify(daughter.data)).not.toContain('Ramesh');
    expect(JSON.stringify(daughter.data)).not.toContain('Consultation');
  });

  it('several records and no bookings: the names, and no summary of anybody', async () => {
    const line = '+919812300893';
    await patientOn(line, 'Arun Nair');
    await patientOn(line, 'Latha Nair');

    const envelope = await lookup({ callerNumber: line });

    expect(envelope.data).toEqual({
      found: false,
      needsName: true,
      fullName: null,
      patientContext:
        'Patients registered on this number: Arun Nair; Latha Nair. The caller has not said which of them this call is about.',
    });
  });

  it('a number with more than four records is never read out: it is not one family’s phone', async () => {
    // The imported register has numbers shared by up to nine unrelated patients.
    const line = '+919812300896';
    for (const name of ['Crowd One', 'Crowd Two', 'Crowd Three', 'Crowd Four', 'Crowd Five']) {
      await patientOn(line, name);
    }

    const envelope = await lookup({ callerNumber: line });

    expect(envelope.message).toBe('Could I take the full name of the patient, please?');
    expect(envelope.data).toEqual({
      found: false,
      needsName: true,
      fullName: null,
      patientContext: '',
    });
    expect(JSON.stringify(envelope)).not.toContain('Crowd');
  });

  it('an unknown line, a withheld line and an empty body all get an empty summary', async () => {
    for (const body of [{ callerNumber: '+919812300894' }, { callerNumber: null }, {}]) {
      const envelope = await lookup(body);
      expect(envelope.data).toMatchObject({ found: false, fullName: null, patientContext: '' });
    }
  });

  it('logs the outcome and its timing, and never the number or the name', async () => {
    const line = '+919812300895';
    await patientOn(line, 'Gopal Menon');
    const info = vi.spyOn(logger, 'info');

    await lookup({ callerNumber: line });

    const logged = info.mock.calls.find(
      ([, message]) => message === 'voice tool looked up the caller',
    );
    expect(logged?.[0]).toEqual({
      tool: '/lookup-patient',
      organisationId: clinic.organisationId,
      found: true,
      needsName: false,
      hasName: true,
      contextLength: 'Name: Gopal Menon. Past visits: 0. No upcoming appointments.'.length,
      ms: expect.any(Number) as number,
    });
    expect(JSON.stringify(logged)).not.toContain('9812300895');
    expect(JSON.stringify(logged)).not.toContain('Gopal');
    info.mockRestore();
  });
});

describe('a consultation the server chooses (client requirements, 2026-12-10)', () => {
  let consulting: OrganisationGraph;
  let consultingSecret: string;
  const service: Record<string, string> = {};
  /** A patient whose last completed visit was about six months ago. */
  const returningPhone = '+919812355501';
  const sharedPhone = '+919812355577';

  beforeAll(async () => {
    await asPlatform(ownerClient(), async (tx) => {
      consulting = await createOrganisationGraph(tx, 'VoiceConsult');
      await markHoursCollected(tx, consulting.organisationId);
      consultingSecret = await mintToolSecret(tx, consulting.organisationId);

      const organisationId = consulting.organisationId;
      const doctorId = consulting.ids['doctors'] ?? '';
      const firstVisit = consulting.ids['services'] ?? '';

      // The fixture's own service becomes the first visit, so the doctor offers only these.
      await tx.service.update({
        where: { id: firstVisit },
        data: {
          name: 'First visit',
          visitRule: 'FIRST_VISIT',
          priceMinor: 600_000,
          advanceMinor: 60_000,
        },
      });
      service['FIRST_VISIT'] = firstVisit;

      const added = [
        {
          key: 'FIRST_VISIT_ANGIOGRAPHY',
          name: 'First visit, angiography',
          visitRule: 'FIRST_VISIT_ANGIOGRAPHY',
          priceMinor: 700_000,
          advanceMinor: 60_000,
          followUpWithinMonths: null,
        },
        {
          key: 'FOLLOW_UP_18',
          name: 'Follow-up, 18 months',
          visitRule: 'FOLLOW_UP',
          priceMinor: 370_000,
          advanceMinor: null,
          followUpWithinMonths: 18,
        },
        {
          key: 'FOLLOW_UP_LATER',
          name: 'Follow-up, later',
          visitRule: 'FOLLOW_UP',
          priceMinor: 600_000,
          advanceMinor: null,
          followUpWithinMonths: null,
        },
        {
          key: 'FOLLOW_UP_ANGIOGRAPHY',
          name: 'Follow-up, angiography',
          visitRule: 'FOLLOW_UP_ANGIOGRAPHY',
          priceMinor: 700_000,
          advanceMinor: null,
          followUpWithinMonths: null,
        },
        {
          key: 'ECG',
          name: 'ECG',
          visitRule: null,
          priceMinor: 50_000,
          advanceMinor: null,
          followUpWithinMonths: null,
        },
      ] as const;

      for (const row of added) {
        const id = uuidV7();
        await tx.service.create({
          data: {
            id,
            organisationId,
            name: row.name,
            durationMinutes: 30,
            visitRule: row.visitRule,
            priceMinor: row.priceMinor,
            advanceMinor: row.advanceMinor,
            followUpWithinMonths: row.followUpWithinMonths,
          },
        });
        await tx.doctorService.create({
          data: { id: uuidV7(), organisationId, doctorId, serviceId: id },
        });
        service[row.key] = id;
      }

      // Two relatives on one number: a line the agent cannot tell apart without a name.
      for (const fullName of ['Shared Line Asha', 'Shared Line Ravi']) {
        await tx.patient.create({
          data: { id: uuidV7(), organisationId, fullName, phone: sharedPhone },
        });
      }

      const returning = uuidV7();
      await tx.patient.create({
        data: {
          id: returning,
          organisationId,
          fullName: 'Returning Caller',
          phone: returningPhone,
        },
      });
      const visited = new Date(Date.now() - 180 * 24 * 60 * 60_000);
      await tx.appointment.create({
        data: {
          id: uuidV7(),
          organisationId,
          patientId: returning,
          doctorId,
          serviceId: firstVisit,
          startAt: visited,
          endAt: new Date(visited.getTime() + 30 * 60_000),
          status: 'COMPLETED',
          source: 'DASHBOARD',
        },
      });
    });
  }, 120_000);

  const info = async (body: Record<string, unknown>): Promise<string> =>
    envelopeOf(await tool('clinic-info', consultingSecret).send(body)).message;

  const bookedRow = async (appointmentId: unknown) =>
    asPlatform(ownerClient(), (tx) =>
      tx.appointment.findFirst({
        where: { id: String(appointmentId) },
        select: {
          serviceId: true,
          bloodReport: true,
          angiography: true,
          otherReports: true,
          patient: { select: { area: true, city: true } },
        },
      }),
    );

  it('offers the consultations as one choice in the list of services, never their tiers', async () => {
    const services = await info({ topic: 'services' });

    expect(services).toContain('Consultation, for a first visit or a follow-up');
    expect(services).toContain('ECG');
    expect(services).not.toContain('18 months');

    expect(services).not.toContain('₹');
  });

  it('says every consultation fee when asked for the fees (2026-12-21, amends D-035)', async () => {
    // Callers ask what a follow-up or an angiography visit costs before they book. The whole
    // list is said from the Services page, and which one a caller pays is still the server's.
    const fees = await info({ topic: 'fees' });

    expect(fees).toContain('ECG, ₹500');
    expect(fees).toContain('The consultation fees are: first visit, ₹6,000');
    expect(fees).toContain('₹3,700');
    expect(fees).toMatch(/follow-up within \d+ months of the last visit, ₹/);
    expect(fees).toContain('never let a caller choose one');
  });

  it('quotes a new caller the first visit, both ways, with its advance', async () => {
    expect(await info({ topic: 'visit_fee', callerNumber: '+919812355599' })).toContain(
      'The consultation fee is ₹6,000, or ₹7,000 with an angiography. An advance of ₹600 is paid to confirm the booking.',
    );
  });

  it('quotes the first visit to a new caller on a number relatives already share (2026-12-21)', async () => {
    // Asked for a name instead, the agent told the caller it could not give the charges.
    const said = await info({
      topic: 'visit_fee',
      callerNumber: sharedPhone,
      newPatient: 'yes',
      angiography: 'no',
    });

    expect(said).toContain('The consultation fee is ₹6,000.');
    expect(said).not.toContain('full name');
  });

  it('asks which of the line’s patients, by name, when the caller did not say they are new (2026-12-28)', async () => {
    // Asked for "the full name", the agent put it twice to a registered patient in one call.
    expect(await info({ topic: 'visit_fee', callerNumber: sharedPhone })).toContain(
      'Which patient is this for: Shared Line Asha or Shared Line Ravi? Or is it for someone new?',
    );
  });

  it('reads a shared line’s times before the caller has said who it is for (2026-12-28)', async () => {
    const offered = envelopeOf(
      await tool('check-availability', consultingSecret).send({
        consultation: true,
        callerNumber: sharedPhone,
        date: bookableLocal(3).date,
      }),
    );

    expect(offered.ok).toBe(true);
    expect(offered.message).toContain('there are free times');
    expect(offered.message).not.toContain('Which patient');
  });

  describe('the call’s start: who is calling and the clinic’s week (2026-12-28)', () => {
    const identify = async (body: Record<string, unknown>, token = consultingSecret) => {
      const response = await tool('identify-caller', token).send(body);
      // The documented schema and what the endpoint sends must not drift apart.
      expect(identifyCallerResponseSchema.safeParse(response.body).success).toBe(true);
      return envelopeOf(response);
    };

    const contextOf = (envelope: Envelope): string => String(envelope.data?.['clinicContext']);

    it('hands over the clinic, its hours, every one of the next seven days and the fees', async () => {
      const envelope = await identify({ callerNumber: returningPhone });
      const context = contextOf(envelope);
      const today = clinicDayOf(new Date(), 'Asia/Kolkata');

      expect(envelope.data).toMatchObject({ found: true, fullName: 'Returning Caller' });
      expect(context).toContain('Clinic: Test Clinic VoiceConsult.');
      expect(context).toContain('Opening hours: Monday: open');
      expect(context).toContain('The doctor sees patients only at these times:');
      expect(context).toContain('Free consultation times for the next 7 days:');
      expect(context).toContain(`Today, ${spokenDay(today)}: `);
      for (let index = 1; index < 7; index += 1) {
        expect(context).toContain(`${spokenDay(addDays(today, index))}: `);
      }
      // The fixture's doctor sits on Mondays only, and the coming Monday is within the week.
      const monday = [0, 1, 2, 3, 4, 5, 6]
        .map((index) => addDays(today, index))
        .find((day) => weekdayOf(day) === 'MONDAY');
      if (monday !== undefined && monday !== today) {
        expect(context).toContain(`${spokenDay(monday)}: free between`);
      }
      expect(context).toContain('The consultation fees are:');
      expect(context).toContain(`Today is ${spokenDay(today)}`);
    });

    it('names nobody in the clinic’s context, on a known line or a shared one', async () => {
      for (const callerNumber of [returningPhone, sharedPhone]) {
        const context = contextOf(await identify({ callerNumber }));

        expect(context).not.toContain('Returning Caller');
        expect(context).not.toContain('Shared Line');
      }
    });

    it('on a shared line, gives the names to choose from and still the week’s free times', async () => {
      const envelope = await identify({ callerNumber: sharedPhone });

      expect(envelope.data).toMatchObject({
        found: false,
        fullName: null,
        patientContext:
          'Patients registered on this number: Shared Line Asha; Shared Line Ravi. The caller has not said which of them this call is about.',
      });
      expect(contextOf(envelope)).toContain('Free consultation times for the next 7 days:');
    });

    it('warns when a clinic has its hours but no consultation to offer free times for', async () => {
      const warn = vi.spyOn(logger, 'warn');
      const message =
        'voice context has the clinic hours but no doctor consultation to offer free times for';
      const warned = () => warn.mock.calls.filter(([, said]) => said === message);

      // The main test clinic has its hours and only an ordinary service, so no free times.
      const context = contextOf(await identify({ callerNumber: '+919812300934' }, secret));
      expect(context).not.toContain('Free consultation times');
      expect(warned()).toEqual([[{ organisationId: clinic.organisationId }, message]]);

      // Free times, or hours never asked: nothing to warn about.
      warn.mockClear();
      await identify({ callerNumber: returningPhone });
      await identify({}, unaskedSecret);
      expect(warned()).toEqual([]);
      warn.mockRestore();
    });

    it('gives no free times, and announces no closure, for a clinic nobody has asked its hours', async () => {
      const context = contextOf(await identify({}, unaskedSecret));

      expect(context).not.toContain('Free consultation times');
      expect(context).not.toMatch(/closed/i);
      expect(context).toMatch(/call you back/i);
    });
  });

  it('quotes a returning patient the follow-up their gap allows', async () => {
    const said = await info({
      topic: 'visit_fee',
      callerNumber: returningPhone,
      angiography: 'no',
    });

    expect(said).toContain('The consultation fee is ₹3,700.');
    // A follow-up has no advance, and the stored name is never said.
    expect(said).not.toContain('advance');
    expect(said).not.toContain('Returning Caller');
  });

  it('leaves the fee to reception for a patient with no completed visit', async () => {
    // The fixture's patient has only a booking that has not happened: no completed visit.
    expect(await info({ topic: 'visit_fee', callerNumber: consulting.patientPhone })).toContain(
      'The reception will confirm the fee for this visit when they call.',
    );
  });

  it('books a new caller’s first visit with an angiography, and keeps their answers', async () => {
    const booked = envelopeOf(
      await tool('book', consultingSecret).send({
        callerNumber: '+919812355502',
        fullName: 'Consult New Caller',
        consultation: true,
        angiography: 'yes',
        bloodReport: 'no',
        otherReports: 'Echo report',
        area: 'Satellite',
        city: 'Ahmedabad',
        ...bookableLocal(0),
      }),
    );
    expect(booked.ok).toBe(true);

    expect(await bookedRow(booked.data?.['appointmentId'])).toEqual({
      serviceId: service['FIRST_VISIT_ANGIOGRAPHY'],
      bloodReport: false,
      angiography: true,
      otherReports: 'Echo report',
      patient: { area: 'Satellite', city: 'Ahmedabad' },
    });
  });

  it('books a returning patient the follow-up for their gap, and stores no answer not asked', async () => {
    const booked = envelopeOf(
      await tool('book', consultingSecret).send({
        callerNumber: returningPhone,
        serviceName: 'follow up',
        ...bookableLocal(1),
      }),
    );
    expect(booked.ok).toBe(true);

    expect(await bookedRow(booked.data?.['appointmentId'])).toMatchObject({
      serviceId: service['FOLLOW_UP_18'],
      bloodReport: null,
      angiography: null,
      otherReports: null,
    });
  });

  it('checks a consultation’s times without asking which tier', async () => {
    const offered = envelopeOf(
      await tool('check-availability', consultingSecret).send({
        consultation: true,
        callerNumber: returningPhone,
        date: bookableLocal(2).date,
      }),
    );

    expect(offered.ok).toBe(true);
    expect(offered.message).not.toContain('Which is the visit for');
  });
});
