import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody, problemBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { bookableStart, markHoursCollected, nextBookableStart } from './support/clinic-schedule.js';
import { recordVisit } from './support/visit-requests.js';

/**
 * The patient and appointment endpoints, driven through the whole middleware chain.
 *
 * WHAT THIS FILE IS FOR, AND WHAT IT IS NOT. The slot engine's rules are tested from worked
 * examples in `src/modules/availability/availability.engine.test.ts`, where they belong: it
 * is a pure function and asserting its arithmetic through HTTP would be slower and would say
 * less. What can only be tested here is everything the database and the middleware do:
 * concurrency, tenancy, idempotency, masking, and the refusals a status machine produces.
 *
 * TWO ORGANISATIONS ARE CREATED, because half the assertions in here are about the second
 * one being invisible. A single-tenant fixture cannot fail a tenancy test.
 */

const PASSWORD = 'correct-horse-battery-staple';
// No S3 server in this suite: storage is stubbed, and the real client has its own test.
vi.mock(import('../src/storage/object-storage.js'), async (importOriginal) => {
  const { storageStub } = await import('./support/storage-stub.js');
  return { ...(await importOriginal()), createObjectStorage: () => storageStub };
});

const app = createApp({ readiness: () => Promise.resolve() });

let clinic: OrganisationGraph;
let other: OrganisationGraph;

let ownerEmail: string;
let doctorEmail: string;
let otherOwnerEmail: string;
let superAdminEmail: string;

/** The doctor row the DOCTOR-role login is linked to, for the `own` scope assertions. */
let linkedDoctorId: string;
/** A patient the linked doctor has never seen, which the `own` scope must hide. */
let strangerPatientId: string;
/**
 * A second doctor, used only by the tests that need an EMPTY day.
 *
 * The fixture's doctor fills up: every booking in this file takes another 30 minutes of the
 * same Monday, so by the time the reschedule tests run, the slot next to any given booking is
 * usually taken by an earlier test. A refusal would then be correct and would say nothing
 * about the rule under test. A doctor nobody else books gives those tests a clean day.
 */
let quietDoctorId: string;

const createUser = async (
  tx: Parameters<Parameters<typeof asPlatform>[1]>[0],
  options: {
    readonly organisationId: string | null;
    readonly role: 'CLINIC_OWNER' | 'DOCTOR' | 'SUPER_ADMIN';
    readonly label: string;
    readonly passwordHash: string;
  },
): Promise<{ readonly id: string; readonly email: string }> => {
  const id = uuidV7();
  const email = `dashboard.${options.label}.${Date.now()}.${id.slice(-6)}@test.invalid`;

  await tx.user.create({
    data: {
      id,
      organisationId: options.organisationId,
      email,
      passwordHash: options.passwordHash,
      fullName: `Dashboard ${options.label}`,
      role: options.role,
      status: 'ACTIVE',
    },
  });

  return { id, email };
};

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'Dashboard');
    other = await createOrganisationGraph(tx, 'DashboardOther');

    await markHoursCollected(tx, clinic.organisationId);
    await markHoursCollected(tx, other.organisationId);

    ownerEmail = (
      await createUser(tx, {
        organisationId: clinic.organisationId,
        role: 'CLINIC_OWNER',
        label: 'owner',
        passwordHash,
      })
    ).email;

    const doctorUser = await createUser(tx, {
      organisationId: clinic.organisationId,
      role: 'DOCTOR',
      label: 'doctor',
      passwordHash,
    });
    doctorEmail = doctorUser.email;

    /**
     * The DOCTOR login is linked to the fixture's doctor row.
     *
     * Without the link the `own` scope resolves to no doctor profile and the user sees
     * nothing, which is the fail-closed case and is asserted separately. Here the link exists,
     * so what is being tested is the filter rather than the fallback.
     */
    linkedDoctorId = clinic.ids.doctors ?? '';
    await tx.doctor.update({ where: { id: linkedDoctorId }, data: { userId: doctorUser.id } });

    otherOwnerEmail = (
      await createUser(tx, {
        organisationId: other.organisationId,
        role: 'CLINIC_OWNER',
        label: 'other-owner',
        passwordHash,
      })
    ).email;

    superAdminEmail = (
      await createUser(tx, {
        organisationId: null,
        role: 'SUPER_ADMIN',
        label: 'super',
        passwordHash,
      })
    ).email;

    quietDoctorId = uuidV7();
    await tx.doctor.create({
      data: { id: quietDoctorId, organisationId: clinic.organisationId, fullName: 'Quiet Doctor' },
    });
    await tx.doctorWorkingHours.create({
      data: {
        id: uuidV7(),
        organisationId: clinic.organisationId,
        doctorId: quietDoctorId,
        weekday: 'MONDAY',
        startAtMinute: 9 * 60,
        endAtMinute: 17 * 60,
      },
    });
    await tx.doctorService.create({
      data: {
        id: uuidV7(),
        organisationId: clinic.organisationId,
        doctorId: quietDoctorId,
        serviceId: clinic.ids.services ?? '',
      },
    });

    // A patient with no appointments, so the doctor's `own` scope has something to exclude.
    strangerPatientId = uuidV7();
    await tx.patient.create({
      data: {
        id: strangerPatientId,
        organisationId: clinic.organisationId,
        fullName: 'Unseen Patient',
        phone: `+9166${String(Date.now()).slice(-8)}`,
      },
    });
  });
}, 240_000);

afterAll(async () => {
  await disconnectAll();
});

const tokenFor = async (email: string): Promise<string> => {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: PASSWORD });

  expect(response.status).toBe(200);
  return jsonBody<{ accessToken: string }>(response).accessToken;
};

type Booking = { readonly appointmentId: string; readonly startAt: string; readonly endAt: string };

const book = async (
  token: string,
  options: {
    readonly startAt?: string;
    readonly idempotencyKey?: string;
    readonly doctorId?: string;
  } = {},
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const builder = request(app).post('/api/v1/appointments').set('Authorization', `Bearer ${token}`);

  if (options.idempotencyKey !== undefined) {
    builder.set('Idempotency-Key', options.idempotencyKey);
  }

  const response = await builder.send({
    patientId: clinic.ids.patients,
    doctorId: options.doctorId ?? clinic.ids.doctors,
    serviceId: clinic.ids.services,
    startAt: options.startAt ?? nextBookableStart(),
  });

  return { status: response.status, body: response.body };
};

describe('booking an appointment', () => {
  it('books a slot the availability endpoint offered, and then stops offering it', async () => {
    const token = await tokenFor(ownerEmail);
    const startAt = nextBookableStart();
    const date = startAt.slice(0, 10);

    const before = await request(app)
      .get(
        `/api/v1/appointments/availability?doctorId=${clinic.ids.doctors ?? ''}&serviceId=${clinic.ids.services ?? ''}&date=${date}`,
      )
      .set('Authorization', `Bearer ${token}`);

    expect(before.status).toBe(200);
    expect(
      jsonBody<{ slots: readonly { startAt: string }[] }>(before).slots.map((slot) => slot.startAt),
    ).toContain(startAt);

    const created = await book(token, { startAt });
    expect(created.status).toBe(201);

    const after = await request(app)
      .get(
        `/api/v1/appointments/availability?doctorId=${clinic.ids.doctors ?? ''}&serviceId=${clinic.ids.services ?? ''}&date=${date}`,
      )
      .set('Authorization', `Bearer ${token}`);

    // The engine and the database now agree: the slot is gone from the offer.
    expect(
      jsonBody<{ slots: readonly { startAt: string }[] }>(after).slots.map((slot) => slot.startAt),
    ).not.toContain(startAt);
  }, 120_000);

  /**
   * THE DESK MAY BOOK ANY TIME (D-026, 2026-11-30). A walk-in seen now, at a minute off the
   * grid, or a patient seen in an emergency and recorded afterwards. What keeps a slot within
   * its patients per slot is the voice agent's path, proved in voice-tools.test.ts.
   */
  it('books a walk-in at a minute off the grid, as the desk', async () => {
    const token = await tokenFor(ownerEmail);
    const onGrid = new Date(nextBookableStart());
    const offGrid = new Date(onGrid.getTime() + 60_000).toISOString();

    const response = await book(token, { startAt: offGrid });

    expect(response.status).toBe(201);
    expect((response.body as Booking).startAt).toBe(offGrid);
  }, 120_000);

  it('books outside the clinic hours, as the desk', async () => {
    const token = await tokenFor(ownerEmail);
    // 01:30 Kolkata on a working day: the clinic opens at 09:00.
    const lateNight = `${nextBookableStart().slice(0, 10)}T20:00:00.000Z`;

    expect((await book(token, { startAt: lateNight })).status).toBe(201);
  }, 120_000);

  it('records a visit at a time already past, on an earlier date', async () => {
    const token = await tokenFor(ownerEmail);
    const lastMonth = new Date(Date.now() - 30 * 24 * 60 * 60_000);
    lastMonth.setUTCHours(5, 7, 0, 0);

    const response = await book(token, { startAt: lastMonth.toISOString() });

    expect(response.status).toBe(201);
  }, 120_000);

  it('lets the desk add patients to a full slot, all at once, and never answers 500', async () => {
    const token = await tokenFor(ownerEmail);
    const startAt = nextBookableStart();

    const results = await Promise.all(Array.from({ length: 3 }, () => book(token, { startAt })));

    expect(results.map((result) => result.status)).toEqual([201, 201, 201]);
  }, 120_000);

  it('refuses a desk booking further ahead than anything may be booked', async () => {
    const token = await tokenFor(ownerEmail);
    const tooFar = new Date(Date.now() + 400 * 24 * 60 * 60_000).toISOString();

    const response = await book(token, { startAt: tooFar });

    expect(response.status).toBe(409);
    expect((response.body as { detail?: string }).detail).toMatch(/further ahead|too far/i);
  }, 120_000);

  it('returns the original booking when an Idempotency-Key is replayed', async () => {
    const token = await tokenFor(ownerEmail);
    const startAt = nextBookableStart();
    const key = `dashboard-test-${uuidV7()}`;

    const first = await book(token, { startAt, idempotencyKey: key });
    const replay = await book(token, { startAt, idempotencyKey: key });

    expect(first.status).toBe(201);
    // 200, not 201: the booking already existed, and the client can tell the difference.
    expect(replay.status).toBe(200);
    expect((replay.body as Booking).appointmentId).toBe((first.body as Booking).appointmentId);
    expect((replay.body as { replayed: boolean }).replayed).toBe(true);
  }, 120_000);

  it('refuses an Idempotency-Key that is not printable text', async () => {
    const token = await tokenFor(ownerEmail);
    const response = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'x'.repeat(300))
      .send({
        patientId: clinic.ids.patients,
        doctorId: clinic.ids.doctors,
        serviceId: clinic.ids.services,
        startAt: nextBookableStart(),
      });

    expect(response.status).toBe(400);
  }, 120_000);
});

describe('the appointment status machine', () => {
  const bookOne = async (token: string): Promise<string> => {
    const created = await book(token);
    expect(created.status).toBe(201);
    return (created.body as Booking).appointmentId;
  };

  it('confirms a desk booking as it is made, and completes only as a visit with its prescription', async () => {
    const token = await tokenFor(ownerEmail);
    const id = await bookOne(token);

    // D-027: staff book with the patient there, so only the AI's bookings await confirmation.
    const read = await request(app)
      .get(`/api/v1/appointments/${id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(jsonBody<{ status: string; source: string }>(read)).toMatchObject({
      status: 'CONFIRMED',
      source: 'DASHBOARD',
    });

    // D-024: the plain status route would be the way round the prescription.
    const direct = await request(app)
      .post(`/api/v1/appointments/${id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'COMPLETED' });
    expect(direct.status).toBe(400);
    expect(problemBody(direct).detail).toBe(
      'A visit is marked done with its prescription. Use Mark as visited.',
    );

    await recordVisit(app, token, id);
  }, 120_000);

  it('refuses every move out of a terminal status', async () => {
    const token = await tokenFor(ownerEmail);

    for (const terminal of ['COMPLETED', 'CANCELLED', 'NO_SHOW'] as const) {
      const id = await bookOne(token);

      if (terminal === 'COMPLETED') {
        await recordVisit(app, token, id);
      } else {
        const reach = await request(app)
          .post(`/api/v1/appointments/${id}/status`)
          .set('Authorization', `Bearer ${token}`)
          .send({ status: terminal });
        expect(reach.status).toBe(204);
      }

      for (const next of ['SCHEDULED', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] as const) {
        const response = await request(app)
          .post(`/api/v1/appointments/${id}/status`)
          .set('Authorization', `Bearer ${token}`)
          .send({ status: next });

        // 409, never 204 and never 500: the appointment's history is a record, not a draft.
        // COMPLETED is refused earlier, as a route that never completes anything (D-024).
        expect({ terminal, next, status: response.status }).toEqual({
          terminal,
          next,
          status: next === 'COMPLETED' ? 400 : 409,
        });
      }
    }
  }, 240_000);

  it('refuses to un-confirm, because a reminder would then go out twice', async () => {
    const token = await tokenFor(ownerEmail);
    const id = await bookOne(token);

    await request(app)
      .post(`/api/v1/appointments/${id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'CONFIRMED' });

    const back = await request(app)
      .post(`/api/v1/appointments/${id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'SCHEDULED' });

    expect(back.status).toBe(409);
  }, 120_000);

  it('cannot cancel an appointment twice', async () => {
    const token = await tokenFor(ownerEmail);
    const id = await bookOne(token);

    const first = await request(app)
      .post(`/api/v1/appointments/${id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Patient called.' });
    const second = await request(app)
      .post(`/api/v1/appointments/${id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Patient called again.' });

    expect(first.status).toBe(204);
    expect(second.status).toBe(409);
  }, 120_000);

  it('frees the slot again when an appointment is cancelled', async () => {
    const token = await tokenFor(ownerEmail);
    const startAt = nextBookableStart();

    const created = await book(token, { startAt });
    expect(created.status).toBe(201);

    await request(app)
      .post(`/api/v1/appointments/${(created.body as Booking).appointmentId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Freed for the next patient.' });

    // The constraint only covers SCHEDULED and CONFIRMED, so the same time books again.
    const again = await book(token, { startAt });
    expect(again.status).toBe(201);
  }, 120_000);
});

describe('rescheduling', () => {
  it('writes a new appointment, cancels the old one, and links the two', async () => {
    const token = await tokenFor(ownerEmail);
    const original = await book(token);
    expect(original.status).toBe(201);
    const originalId = (original.body as Booking).appointmentId;

    const movedTo = nextBookableStart();
    const response = await request(app)
      .post(`/api/v1/appointments/${originalId}/reschedule`)
      .set('Authorization', `Bearer ${token}`)
      .send({ startAt: movedTo, reason: 'Patient asked to move it.' });

    expect(response.status).toBe(201);
    const newId = jsonBody<Booking>(response).appointmentId;
    expect(newId).not.toBe(originalId);

    const old = await request(app)
      .get(`/api/v1/appointments/${originalId}`)
      .set('Authorization', `Bearer ${token}`);
    const fresh = await request(app)
      .get(`/api/v1/appointments/${newId}`)
      .set('Authorization', `Bearer ${token}`);

    // The history is the point: the old row stays, cancelled, and the new one names it.
    expect(jsonBody<{ status: string }>(old).status).toBe('CANCELLED');
    expect(jsonBody<{ startAt: string; rescheduledFromId: string }>(fresh)).toMatchObject({
      startAt: movedTo,
      rescheduledFromId: originalId,
    });
  }, 120_000);

  it('can move an appointment to a time that overlaps its own current slot', async () => {
    /**
     * Moving 09:00 to 09:15 is an ordinary request, and it only works because the engine is
     * asked to ignore the appointment being moved. Without that exclusion the appointment
     * would block its own new time and the clinic would be told the slot was taken by itself.
     */
    const token = await tokenFor(ownerEmail);
    /**
     * The FIRST slot of the day, 09:00, not the next one off the shared counter.
     *
     * The counter walks towards closing time, and the run that caught this had reached 16:30,
     * where moving fifteen minutes later means finishing at 17:15 and the clinic shuts at
     * 17:00. The engine was right to refuse it. Nobody else books the quiet doctor, so 09:00
     * is always free for them and the test asserts the rule it means to.
     */
    const startAt = bookableStart(0);
    const created = await book(token, { startAt, doctorId: quietDoctorId });
    expect(created.status).toBe(201);

    const fifteenLater = new Date(new Date(startAt).getTime() + 15 * 60_000).toISOString();
    const response = await request(app)
      .post(`/api/v1/appointments/${(created.body as Booking).appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${token}`)
      .send({ startAt: fifteenLater, reason: '' });

    expect(response.status).toBe(201);
  }, 120_000);

  describe('a confirmed appointment moves within 7 days of its confirmed date (D-036)', () => {
    /**
     * The quiet doctor, whom nobody else books, on slots the overlap test above does not use,
     * so these moves cannot take a slot from another test or be refused by one.
     */
    const DAY_MS = 24 * 60 * 60_000;
    const later = (instant: string, ms: number): string =>
      new Date(new Date(instant).getTime() + ms).toISOString();

    const move = async (token: string, id: string, startAt: string) =>
      request(app)
        .post(`/api/v1/appointments/${id}/reschedule`)
        .set('Authorization', `Bearer ${token}`)
        .send({ startAt, reason: '' });

    const bookQuiet = async (token: string, startAt: string): Promise<string> => {
      const created = await book(token, { startAt, doctorId: quietDoctorId });
      expect(created.status).toBe(201);
      return (created.body as Booking).appointmentId;
    };

    // Widened 2026-12-11: a confirmed visit may be brought forward, down to today.
    it('allows an earlier time, refuses a day before today, and names the last day', async () => {
      const token = await tokenFor(ownerEmail);
      const startAt = bookableStart(4);
      const id = await bookQuiet(token, startAt);

      const earlier = await move(token, id, later(startAt, -2 * DAY_MS));
      expect(earlier.status).toBe(201);

      const response = await move(
        token,
        jsonBody<Booking>(earlier).appointmentId,
        new Date(Date.now() - DAY_MS).toISOString(),
      );

      expect(response.status).toBe(400);
      expect(problemBody(response).detail).toMatch(
        /^A confirmed appointment can be moved to any day from today up to \w+ \d+ \w+\.$/,
      );
    }, 120_000);

    it('refuses a day past the seventh after the confirmed one', async () => {
      const token = await tokenFor(ownerEmail);
      const startAt = bookableStart(6);
      const id = await bookQuiet(token, startAt);

      expect((await move(token, id, later(startAt, 8 * DAY_MS))).status).toBe(400);
    }, 120_000);

    it('allows the seventh day, and still counts from the first confirmation after a move', async () => {
      const token = await tokenFor(ownerEmail);
      const startAt = bookableStart(8);
      const id = await bookQuiet(token, startAt);

      const moved = await move(token, id, later(startAt, 7 * DAY_MS));
      expect(moved.status).toBe(201);

      // One more day is inside a window counted from the move, and outside the real one.
      const again = await move(
        token,
        jsonBody<Booking>(moved).appointmentId,
        later(startAt, 8 * DAY_MS),
      );
      expect(again.status).toBe(400);
    }, 120_000);

    it('lets the agent’s booking move freely until reception confirms it', async () => {
      const token = await tokenFor(ownerEmail);
      const startAt = bookableStart(12);
      const byAgent = uuidV7();
      await asPlatform(ownerClient(), (tx) =>
        tx.appointment.create({
          data: {
            id: byAgent,
            organisationId: clinic.organisationId,
            patientId: clinic.ids.patients ?? '',
            doctorId: quietDoctorId,
            serviceId: clinic.ids.services ?? '',
            startAt: new Date(startAt),
            endAt: new Date(later(startAt, 30 * 60_000)),
            status: 'SCHEDULED',
            source: 'VOICE_AGENT',
          },
        }),
      );

      // Awaiting confirmation: an earlier time is an ordinary move.
      const earlier = later(startAt, -60 * 60_000);
      const moved = await move(token, byAgent, earlier);
      expect(moved.status).toBe(201);
      const movedId = jsonBody<Booking>(moved).appointmentId;

      const confirmed = await request(app)
        .post(`/api/v1/appointments/${movedId}/status`)
        .set('Authorization', `Bearer ${token}`)
        .send({ status: 'CONFIRMED' });
      expect(confirmed.status).toBeLessThan(300);

      // Confirmed now, for the time it was moved to: the window counts from that time.
      expect((await move(token, movedId, later(earlier, 8 * DAY_MS))).status).toBe(400);
    }, 120_000);
  });

  it('refuses to reschedule an appointment that is no longer active', async () => {
    const token = await tokenFor(ownerEmail);
    const created = await book(token);
    const id = (created.body as Booking).appointmentId;

    await request(app)
      .post(`/api/v1/appointments/${id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Cancelled first.' });

    const response = await request(app)
      .post(`/api/v1/appointments/${id}/reschedule`)
      .set('Authorization', `Bearer ${token}`)
      .send({ startAt: nextBookableStart(), reason: '' });

    expect(response.status).toBe(409);
  }, 120_000);
});

describe('editing an upcoming appointment (D-046)', () => {
  const DAY_MS = 24 * 60 * 60_000;

  const editOf = async (token: string, id: string, body: Record<string, unknown>) =>
    request(app)
      .patch(`/api/v1/appointments/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const read = async (token: string, id: string) =>
    jsonBody<{
      status: string;
      startAt: string;
      notes: string | null;
      bloodReport: boolean | null;
      rescheduledFromId: string | null;
    }>(
      await request(app).get(`/api/v1/appointments/${id}`).set('Authorization', `Bearer ${token}`),
    );

  it('changes the note and answers in place, and audits the field names, never the values', async () => {
    const token = await tokenFor(ownerEmail);
    const id = ((await book(token)).body as Booking).appointmentId;

    const response = await editOf(token, id, {
      notes: 'Synthetic note: bring the old ECG.',
      bloodReport: true,
    });

    expect(response.status).toBe(200);
    expect(jsonBody(response)).toEqual({ appointmentId: id, moved: false });
    expect(await read(token, id)).toMatchObject({
      notes: 'Synthetic note: bring the old ECG.',
      bloodReport: true,
      status: 'CONFIRMED',
    });

    const audit = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'appointment.edited', entityId: id },
        select: { metadata: true },
      }),
    );
    expect(audit?.metadata).toEqual({ fields: ['notes', 'bloodReport'] });
    expect(JSON.stringify(audit?.metadata)).not.toContain('ECG');
  }, 120_000);

  it('moves it with a new time and a new note in one step, keeping the history', async () => {
    const token = await tokenFor(ownerEmail);
    const startAt = bookableStart(2);
    const created = await book(token, { startAt, doctorId: quietDoctorId });
    expect(created.status).toBe(201);
    const id = (created.body as Booking).appointmentId;

    const movedTo = new Date(new Date(startAt).getTime() + 60 * 60_000).toISOString();
    const response = await editOf(token, id, { startAt: movedTo, notes: 'Moved by phone.' });

    expect(response.status).toBe(200);
    const result = jsonBody<{ appointmentId: string; moved: boolean }>(response);
    expect(result.moved).toBe(true);
    expect(result.appointmentId).not.toBe(id);

    expect((await read(token, id)).status).toBe('CANCELLED');
    expect(await read(token, result.appointmentId)).toMatchObject({
      startAt: movedTo,
      notes: 'Moved by phone.',
      rescheduledFromId: id,
    });
  }, 120_000);

  it('holds a confirmed appointment to its 7-day window, and changes nothing when refused', async () => {
    const token = await tokenFor(ownerEmail);
    const startAt = bookableStart(10);
    const created = await book(token, { startAt, doctorId: quietDoctorId });
    expect(created.status).toBe(201);
    const id = (created.body as Booking).appointmentId;

    const tooLate = new Date(new Date(startAt).getTime() + 8 * DAY_MS).toISOString();
    const response = await editOf(token, id, { startAt: tooLate, notes: 'Should not stick.' });

    expect(response.status).toBe(400);
    // One transaction: the refused move takes the note with it.
    expect(await read(token, id)).toMatchObject({ status: 'CONFIRMED', notes: null });
  }, 120_000);

  it('refuses to edit an appointment that is no longer upcoming', async () => {
    const token = await tokenFor(ownerEmail);
    const id = ((await book(token)).body as Booking).appointmentId;

    await request(app)
      .post(`/api/v1/appointments/${id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Cancelled first.' });

    expect((await editOf(token, id, { notes: 'Too late.' })).status).toBe(409);
  }, 120_000);

  it('refuses an edit that changes no field', async () => {
    const token = await tokenFor(ownerEmail);
    const id = ((await book(token)).body as Booking).appointmentId;

    expect((await editOf(token, id, { reason: 'Nothing else.' })).status).toBe(400);
  }, 120_000);

  it('answers 404 for another clinic appointment', async () => {
    const token = await tokenFor(ownerEmail);

    const response = await editOf(token, other.ids.appointments ?? '', { notes: 'Not mine.' });

    expect(response.status).toBe(404);
  }, 120_000);
});

describe('the owner correcting an appointment after the fact (D-046, amended)', () => {
  const correctOf = async (token: string, id: string, body: Record<string, unknown>) =>
    request(app)
      .post(`/api/v1/appointments/${id}/correction`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const completedVisit = async (token: string): Promise<string> => {
    const id = ((await book(token)).body as Booking).appointmentId;
    await recordVisit(app, token, id);
    return id;
  };

  /** A patient of this clinic nobody else uses, so a move onto them disturbs no other test. */
  const sparePatient = async (): Promise<string> => {
    const id = uuidV7();
    await asPlatform(ownerClient(), (tx) =>
      tx.patient.create({
        data: {
          id,
          organisationId: clinic.organisationId,
          fullName: 'Spare Patient',
          phone: `+9177${String(Date.now()).slice(-8)}`,
        },
      }),
    );
    return id;
  };

  it('corrects a completed visit in place, and says when and why', async () => {
    const token = await tokenFor(ownerEmail);
    const id = await completedVisit(token);
    const realStart = new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString();

    const response = await correctOf(token, id, {
      startAt: realStart,
      notes: 'Synthetic: came on the earlier day.',
      reason: 'Visit was on the earlier day',
    });

    expect(response.status).toBe(200);
    expect(jsonBody(response)).toEqual({ appointmentId: id });

    const after = jsonBody<{
      status: string;
      startAt: string;
      correction: { at: string; reason: string | null } | null;
    }>(
      await request(app).get(`/api/v1/appointments/${id}`).set('Authorization', `Bearer ${token}`),
    );
    expect(after.status).toBe('COMPLETED');
    expect(after.startAt).toBe(realStart);
    expect(after.correction?.reason).toBe('Visit was on the earlier day');

    const audit = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'appointment.corrected', entityId: id },
        select: { metadata: true },
      }),
    );
    expect(audit?.metadata).toEqual({ status: 'COMPLETED', fields: ['startAt', 'notes'] });
    expect(JSON.stringify(audit?.metadata)).not.toContain('earlier day');
  }, 120_000);

  it('moves a visit to another patient, and its prescription with it', async () => {
    const token = await tokenFor(ownerEmail);
    const id = await completedVisit(token);
    const patientId = await sparePatient();

    const response = await correctOf(token, id, {
      patientId,
      reason: 'Booked under the wrong name',
    });
    expect(response.status).toBe(200);

    const moved = await asPlatform(ownerClient(), async (tx) => ({
      appointment: await tx.appointment.findUnique({ where: { id }, select: { patientId: true } }),
      prescriptions: await tx.prescription.findMany({
        where: { appointmentId: id },
        select: { patientId: true },
      }),
    }));
    expect(moved.appointment?.patientId).toBe(patientId);
    expect(moved.prescriptions.length).toBeGreaterThan(0);
    expect(moved.prescriptions.every((row) => row.patientId === patientId)).toBe(true);
  }, 120_000);

  it('is the owner’s alone: a doctor is refused with 403', async () => {
    const owner = await tokenFor(ownerEmail);
    const id = await completedVisit(owner);

    const response = await correctOf(await tokenFor(doctorEmail), id, {
      notes: 'Not theirs to change.',
      reason: 'Trying anyway',
    });

    expect(response.status).toBe(403);
  }, 120_000);

  it('takes a correction without a reason, and still marks it corrected', async () => {
    const token = await tokenFor(ownerEmail);
    const id = await completedVisit(token);

    expect((await correctOf(token, id, { notes: 'No reason given.' })).status).toBe(200);

    const after = jsonBody<{ correction: { at: string; reason: string | null } | null }>(
      await request(app).get(`/api/v1/appointments/${id}`).set('Authorization', `Bearer ${token}`),
    );
    expect(after.correction).toMatchObject({ reason: null });
  }, 120_000);

  it('sends an upcoming appointment’s move to Edit, and refuses a cancelled one', async () => {
    const token = await tokenFor(ownerEmail);
    const upcoming = ((await book(token)).body as Booking).appointmentId;

    const move = await correctOf(token, upcoming, {
      startAt: nextBookableStart(),
      reason: 'Should go through Edit',
    });
    expect(move.status).toBe(400);
    expect(problemBody(move).detail).toBe(
      'An upcoming appointment is moved with Edit, which checks the free times.',
    );

    await request(app)
      .post(`/api/v1/appointments/${upcoming}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Cancelled first.' });
    expect(
      (await correctOf(token, upcoming, { notes: 'x y z', reason: 'Too late now' })).status,
    ).toBe(409);
  }, 120_000);

  it('answers 404 for another clinic appointment', async () => {
    const token = await tokenFor(ownerEmail);

    const response = await correctOf(token, other.ids.appointments ?? '', {
      notes: 'Not mine.',
      reason: 'Wrong clinic',
    });

    expect(response.status).toBe(404);
  }, 120_000);
});

describe('tenancy', () => {
  it('answers 404, not 403, for another clinic patient', async () => {
    const token = await tokenFor(ownerEmail);

    const response = await request(app)
      .get(`/api/v1/patients/${other.ids.patients ?? ''}`)
      .set('Authorization', `Bearer ${token}`);

    // 404 and not 403: a 403 would confirm that the id exists (root CLAUDE.md rule 7).
    expect(response.status).toBe(404);
  }, 120_000);

  it('answers 404 for another clinic appointment', async () => {
    const token = await tokenFor(ownerEmail);

    const response = await request(app)
      .get(`/api/v1/appointments/${other.ids.appointments ?? ''}`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(404);
  }, 120_000);

  it('answers 404 when a clinic user names another clinic explicitly', async () => {
    const token = await tokenFor(ownerEmail);

    const response = await request(app)
      .get(`/api/v1/patients?organisationId=${other.organisationId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(404);
  }, 120_000);

  it('never returns another clinic patient in a list, even when searching for them', async () => {
    const token = await tokenFor(ownerEmail);

    const response = await request(app)
      .get('/api/v1/patients?q=Patient')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    const ids = jsonBody<{ items: readonly { id: string }[] }>(response).items.map(
      (item) => item.id,
    );

    expect(ids).not.toContain(other.ids.patients);
  }, 120_000);

  it('refuses to book into another clinic by naming its patient', async () => {
    const token = await tokenFor(otherOwnerEmail);

    const response = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        // The other clinic's owner, with THIS clinic's ids: every one of them is invisible.
        patientId: clinic.ids.patients,
        doctorId: clinic.ids.doctors,
        serviceId: clinic.ids.services,
        startAt: nextBookableStart(),
      });

    expect(response.status).toBe(404);
  }, 120_000);
});

describe('the doctor scope', () => {
  it('shows a doctor only the patients they have seen', async () => {
    const token = await tokenFor(doctorEmail);

    const response = await request(app)
      .get('/api/v1/patients')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    const ids = jsonBody<{ items: readonly { id: string }[] }>(response).items.map(
      (item) => item.id,
    );

    // The fixture patient has an appointment with this doctor; the stranger has none.
    expect(ids).toContain(clinic.ids.patients);
    expect(ids).not.toContain(strangerPatientId);
  }, 120_000);

  it('answers 404 for a patient in their own clinic they have never seen', async () => {
    const token = await tokenFor(doctorEmail);

    const response = await request(app)
      .get(`/api/v1/patients/${strangerPatientId}`)
      .set('Authorization', `Bearer ${token}`);

    // Not 403: a doctor must not be able to enumerate their clinic's patients by reading
    // which ids answer differently.
    expect(response.status).toBe(404);
  }, 120_000);
});

describe('platform roles', () => {
  it('reads a patient with the identifying fields nulled', async () => {
    const token = await tokenFor(superAdminEmail);

    const response = await request(app)
      .get(`/api/v1/patients/${clinic.ids.patients ?? ''}?organisationId=${clinic.organisationId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    const patient = jsonBody<{
      id: string;
      fullName: string | null;
      phone: string | null;
      notes: string | null;
    }>(response);

    // The row is readable, so a platform admin can see that the record exists and diagnose a
    // booking problem. Who it is for is not part of that.
    expect(patient.id).toBe(clinic.ids.patients);
    expect(patient.fullName).toBeNull();
    expect(patient.phone).toBeNull();
    expect(patient.notes).toBeNull();
  }, 120_000);

  it('must name the clinic it is asking about', async () => {
    const token = await tokenFor(superAdminEmail);

    const response = await request(app)
      .get('/api/v1/patients')
      .set('Authorization', `Bearer ${token}`);

    // 400 rather than every clinic's patients in one response: `asSystem` applies no
    // organisation filter, so "no clinic named" must never mean "no filter".
    expect(response.status).toBe(400);
  }, 120_000);

  /**
   * THE CROSS-TENANT CASES FOR THE PLATFORM PATH SPECIFICALLY.
   *
   * The clinic path has two locks: the extension injects the organisation and row-level
   * security refuses whatever slips past. The platform path runs with
   * `app.platform = 'on'`, which switches the second lock off, so the extension is the only
   * thing between a masked read of one clinic and a masked read of all of them. These assert
   * it directly rather than relying on the clinic-path tests above, which prove a different
   * mechanism.
   */
  it('scoped to one clinic, cannot read another clinic patient by id', async () => {
    const token = await tokenFor(superAdminEmail);

    const response = await request(app)
      .get(`/api/v1/patients/${other.ids.patients ?? ''}?organisationId=${clinic.organisationId}`)
      .set('Authorization', `Bearer ${token}`);

    // The id exists, and the answer is still 404: the scope names the other clinic, so the
    // row is simply not there to be found.
    expect(response.status).toBe(404);
  }, 120_000);

  it('scoped to one clinic, lists that clinic patients and no others', async () => {
    const token = await tokenFor(superAdminEmail);

    const response = await request(app)
      .get(`/api/v1/patients?organisationId=${clinic.organisationId}&limit=100`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    const ids = jsonBody<{ items: readonly { id: string }[] }>(response).items.map(
      (item) => item.id,
    );

    expect(ids).toContain(clinic.ids.patients);
    expect(ids).not.toContain(other.ids.patients);
  }, 120_000);

  it('scoped to one clinic, cannot read another clinic appointment by id', async () => {
    const token = await tokenFor(superAdminEmail);

    const response = await request(app)
      .get(
        `/api/v1/appointments/${other.ids.appointments ?? ''}?organisationId=${clinic.organisationId}`,
      )
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(404);
  }, 120_000);

  it('scoped to one clinic, sees no other clinic appointment in a list or an agenda', async () => {
    const token = await tokenFor(superAdminEmail);

    const list = await request(app)
      .get(`/api/v1/appointments?organisationId=${clinic.organisationId}&limit=100`)
      .set('Authorization', `Bearer ${token}`);
    const agenda = await request(app)
      .get(
        `/api/v1/appointments/agenda?range=month&on=2026-11-02&organisationId=${clinic.organisationId}`,
      )
      .set('Authorization', `Bearer ${token}`);

    expect(list.status).toBe(200);
    expect(agenda.status).toBe(200);

    const listed = jsonBody<{ items: readonly { id: string }[] }>(list).items.map(
      (item) => item.id,
    );
    const scheduled = jsonBody<{ appointments: readonly { id: string }[] }>(
      agenda,
    ).appointments.map((item) => item.id);

    expect(listed).not.toContain(other.ids.appointments);
    expect(scheduled).not.toContain(other.ids.appointments);
  }, 120_000);

  it('reads the clinic it names, so the confinement is a scope and not a refusal', async () => {
    // Without this, every assertion above would pass against an endpoint that returned
    // nothing to anybody, which is isolation by breakage rather than by scope.
    const token = await tokenFor(superAdminEmail);

    const response = await request(app)
      .get(`/api/v1/patients?organisationId=${other.organisationId}&limit=100`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(
      jsonBody<{ items: readonly { id: string }[] }>(response).items.map((item) => item.id),
    ).toContain(other.ids.patients);
  }, 120_000);

  it('cannot write, however the request is shaped', async () => {
    const token = await tokenFor(superAdminEmail);

    const response = await request(app)
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fullName: 'Should Not Exist',
        phone: '+919000000001',
        dateOfBirth: '',
        notes: '',
      });

    // 403 from the matrix, and specifically not the 400 that a missing organisation would
    // produce: the refusal must not read as "you forgot a parameter".
    expect(response.status).toBe(403);
  }, 120_000);
});

describe('the agenda', () => {
  it('counts by status over a week and returns the appointments in it', async () => {
    const token = await tokenFor(ownerEmail);
    const startAt = nextBookableStart();
    const created = await book(token, { startAt });
    expect(created.status).toBe(201);

    const response = await request(app)
      .get(`/api/v1/appointments/agenda?range=week&on=${startAt.slice(0, 10)}`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    const agenda = jsonBody<{
      range: string;
      timeZone: string;
      counts: Record<string, number>;
      appointments: readonly { id: string }[];
    }>(response);

    expect(agenda.range).toBe('week');
    expect(agenda.timeZone).toBe('Asia/Kolkata');
    // A desk booking is confirmed as it is made (D-027).
    expect(agenda.counts.CONFIRMED).toBeGreaterThan(0);
    expect(agenda.appointments.map((item) => item.id)).toContain(
      (created.body as Booking).appointmentId,
    );
  }, 120_000);

  it('bounds a day to the clinic calendar, not the UTC one', async () => {
    const token = await tokenFor(ownerEmail);

    const response = await request(app)
      .get('/api/v1/appointments/agenda?range=day&on=2026-11-02')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    const agenda = jsonBody<{ from: string; to: string }>(response);

    // Asia/Kolkata is UTC+05:30, so a clinic day runs 18:30 to 18:30 in UTC.
    expect(agenda.from).toBe('2026-11-01T18:30:00.000Z');
    expect(agenda.to).toBe('2026-11-02T18:30:00.000Z');
  }, 120_000);
});

describe('patients', () => {
  it('stores a typed phone number in E.164 and reads it back', async () => {
    const token = await tokenFor(ownerEmail);
    const local = `98765${String(Date.now()).slice(-5)}`;

    const created = await request(app)
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({ fullName: 'E164 Test Patient', phone: local, dateOfBirth: '', notes: '' });

    expect(created.status).toBe(201);
    const { patientId } = jsonBody<{ patientId: string }>(created);

    const read = await request(app)
      .get(`/api/v1/patients/${patientId}`)
      .set('Authorization', `Bearer ${token}`);

    // +91 is the default country code, applied by the shared helper rather than here.
    expect(jsonBody<{ phone: string }>(read).phone).toBe(`+91${local}`);
  }, 120_000);

  it('keeps a date of birth on the day it was entered', async () => {
    const token = await tokenFor(ownerEmail);

    const created = await request(app)
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fullName: 'Birthday Test Patient',
        phone: `+9195${String(Date.now()).slice(-8)}`,
        dateOfBirth: '1988-06-14',
        notes: '',
      });

    const read = await request(app)
      .get(`/api/v1/patients/${jsonBody<{ patientId: string }>(created).patientId}`)
      .set('Authorization', `Bearer ${token}`);

    // Not the 13th and not the 15th: a date of birth is a calendar day with no zone, and
    // this is the assertion that fails if it is ever stored as an instant.
    expect(jsonBody<{ dateOfBirth: string }>(read).dateOfBirth).toBe('1988-06-14');
  }, 120_000);

  it('clears a field when it is sent empty and leaves absent fields alone', async () => {
    const token = await tokenFor(ownerEmail);

    const created = await request(app)
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fullName: 'Notes Test Patient',
        phone: `+9194${String(Date.now()).slice(-8)}`,
        dateOfBirth: '1990-01-01',
        notes: 'Prefers morning appointments.',
      });
    const { patientId } = jsonBody<{ patientId: string }>(created);

    await request(app)
      .patch(`/api/v1/patients/${patientId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: '' });

    const read = await request(app)
      .get(`/api/v1/patients/${patientId}`)
      .set('Authorization', `Bearer ${token}`);
    const patient = jsonBody<{ notes: string | null; dateOfBirth: string | null }>(read);

    expect(patient.notes).toBeNull();
    // The date of birth was not in the patch, so it is untouched.
    expect(patient.dateOfBirth).toBe('1990-01-01');
  }, 120_000);

  it('finds a patient by part of their phone number', async () => {
    const token = await tokenFor(ownerEmail);
    const local = `98700${String(Date.now()).slice(-5)}`;

    await request(app)
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({ fullName: 'Searchable Patient', phone: local, dateOfBirth: '', notes: '' });

    const response = await request(app)
      .get(`/api/v1/patients?q=${local.slice(0, 7)}`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(
      jsonBody<{ items: readonly { phone: string | null }[] }>(response).items.map(
        (item) => item.phone,
      ),
    ).toContain(`+91${local}`);
  }, 120_000);

  it('filters the patient list by name rather than returning everyone', async () => {
    const token = await tokenFor(ownerEmail);
    const stamp = String(Date.now()).slice(-5);
    const name = `Zebulon Namesearch ${stamp}`;

    await request(app)
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({ fullName: name, phone: `98711${stamp}`, dateOfBirth: '', notes: '' });

    const names = async (term: string): Promise<readonly string[]> => {
      const response = await request(app)
        .get(`/api/v1/patients?q=${encodeURIComponent(term)}&limit=100`)
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(200);
      return jsonBody<{ items: readonly { fullName: string | null }[] }>(response).items.map(
        (item) => item.fullName ?? '',
      );
    };

    expect(await names(`namesearch ${stamp}`)).toEqual([name]);
    expect(await names('nobodyhasthisname')).toEqual([]);
  }, 120_000);

  it('shows a patient their appointment history, newest first', async () => {
    const token = await tokenFor(ownerEmail);
    const created = await book(token);
    expect(created.status).toBe(201);

    const response = await request(app)
      .get(`/api/v1/patients/${clinic.ids.patients ?? ''}`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    const history = jsonBody<{
      appointments: readonly { id: string; startAt: string }[];
    }>(response).appointments;

    expect(history.map((item) => item.id)).toContain((created.body as Booking).appointmentId);

    const starts = history.map((item) => item.startAt);
    expect(starts).toEqual([...starts].toSorted().toReversed());
  }, 120_000);
});

describe('the appointment list behind the overview cards', () => {
  /**
   * The overview's "AI Bookings" links here (2026-11-27), so the list must count the same rows:
   * the agent's own bookings, and not the row a reschedule writes, whoever moved it.
   */
  const ids = async (token: string, query: string): Promise<readonly string[]> => {
    const response = await request(app)
      .get(`/api/v1/appointments?${query}&limit=100`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    return jsonBody<{ items: readonly { id: string }[] }>(response).items.map((item) => item.id);
  };

  it('lists only the bookings the agent made, and not a reschedule of one', async () => {
    const token = await tokenFor(ownerEmail);
    const byAgent = ((await book(token)).body as Booking).appointmentId;
    const moved = ((await book(token)).body as Booking).appointmentId;
    const byDesk = ((await book(token)).body as Booking).appointmentId;

    // The dashboard can only book as the desk, so the agent's rows are made so directly.
    await asPlatform(ownerClient(), async (tx) => {
      await tx.appointment.update({ where: { id: byAgent }, data: { source: 'VOICE_AGENT' } });
      await tx.appointment.update({
        where: { id: moved },
        data: { source: 'VOICE_AGENT', rescheduledFromId: byAgent },
      });
    });

    const listed = await ids(token, 'bookedBy=AI');

    expect(listed).toContain(byAgent);
    expect(listed).not.toContain(moved);
    expect(listed).not.toContain(byDesk);
  }, 120_000);

  it('bounds the list by when a booking was made, not when the visit is', async () => {
    const token = await tokenFor(ownerEmail);
    const before = new Date(Date.now() - 60_000).toISOString();
    const made = ((await book(token)).body as Booking).appointmentId;
    const later = new Date(Date.now() + 60_000).toISOString();

    expect(
      await ids(
        token,
        `createdFrom=${encodeURIComponent(before)}&createdTo=${encodeURIComponent(later)}`,
      ),
    ).toContain(made);
    expect(await ids(token, `createdFrom=${encodeURIComponent(later)}`)).not.toContain(made);
  }, 120_000);

  it('refuses a booked-by it does not know, rather than ignoring it', async () => {
    const token = await tokenFor(ownerEmail);

    const response = await request(app)
      .get('/api/v1/appointments?bookedBy=DESK')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(400);
  });
});

describe('the appointments page list (2026-11-30)', () => {
  const page = async (token: string, query: string) => {
    const response = await request(app)
      .get(`/api/v1/appointments?${query}&limit=100`)
      .set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    return jsonBody<{
      items: readonly {
        id: string;
        source: string;
        createdAt: string;
        bookingCall?: { id: string; hasRecording: boolean } | null;
      }[];
    }>(response).items;
  };

  it('lists the newest booking first when asked', async () => {
    const token = await tokenFor(ownerEmail);
    const earlier = ((await book(token)).body as Booking).appointmentId;
    const later = ((await book(token)).body as Booking).appointmentId;

    const ids = (await page(token, 'sort=created_desc')).map((item) => item.id);

    expect(ids.indexOf(later)).toBeLessThan(ids.indexOf(earlier));
    const created = (await page(token, 'sort=created_desc')).map((item) => item.createdAt);
    expect(created).toEqual(created.toSorted().toReversed());
  }, 120_000);

  it('filters by who booked', async () => {
    const token = await tokenFor(ownerEmail);
    const byAgent = ((await book(token)).body as Booking).appointmentId;
    await asPlatform(ownerClient(), (tx) =>
      tx.appointment.update({ where: { id: byAgent }, data: { source: 'VOICE_AGENT' } }),
    );

    const agents = await page(token, 'source=VOICE_AGENT');
    const desk = await page(token, 'source=DASHBOARD');

    expect(agents.map((item) => item.id)).toContain(byAgent);
    expect(agents.every((item) => item.source === 'VOICE_AGENT')).toBe(true);
    expect(desk.map((item) => item.id)).not.toContain(byAgent);
  }, 120_000);

  it('links an AI booking to the call it was made on, for a role that reads calls only', async () => {
    const token = await tokenFor(ownerEmail);
    const booked = ((await book(token)).body as Booking).appointmentId;
    const callId = uuidV7();

    await asPlatform(ownerClient(), async (tx) => {
      const row = await tx.appointment.update({
        where: { id: booked },
        data: { source: 'VOICE_AGENT' },
        select: { createdAt: true, patient: { select: { phone: true } } },
      });
      // The call was running when the agent wrote the booking.
      await tx.call.create({
        data: {
          id: callId,
          organisationId: clinic.organisationId,
          externalCallId: `booking-call-${callId}`,
          direction: 'INBOUND',
          status: 'COMPLETED',
          fromE164: row.patient.phone,
          toE164: '+918000000001',
          startedAt: new Date(row.createdAt.getTime() - 60_000),
          endedAt: new Date(row.createdAt.getTime() + 30_000),
          durationSeconds: 90,
          recordingKey: `recordings/${clinic.organisationId}/${callId}.wav`,
        },
      });
    });

    const owners = (await page(token, 'source=VOICE_AGENT')).find((item) => item.id === booked);
    expect(owners?.bookingCall).toEqual({ id: callId, hasRecording: true });

    const detail = await request(app)
      .get(`/api/v1/appointments/${booked}`)
      .set('Authorization', `Bearer ${token}`);
    expect(jsonBody<{ bookingCall: unknown }>(detail).bookingCall).toEqual({
      id: callId,
      hasRecording: true,
    });

    // A doctor reads only their own calls, so an appointment tells them nothing about one.
    const doctors = await page(await tokenFor(doctorEmail), 'source=VOICE_AGENT');
    expect(doctors.every((item) => item.bookingCall === null)).toBe(true);
  }, 120_000);
});

describe('searching the appointment list', () => {
  /**
   * The search the prototype's appointment screen has and the endpoint did not.
   *
   * It matches the PATIENT, because an appointment has nothing identifying of its own, and
   * the fixture clinic has several patients so a positive result proves filtering rather
   * than an accident of there being one row.
   */
  const search = async (token: string, term: string): Promise<readonly string[]> => {
    const response = await request(app)
      .get(`/api/v1/appointments?q=${encodeURIComponent(term)}&limit=100`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    return jsonBody<{ items: readonly { patient: { fullName: string | null } }[] }>(
      response,
    ).items.map((item) => item.patient.fullName ?? '');
  };

  it('finds appointments by part of the patient name, case insensitively', async () => {
    const token = await tokenFor(ownerEmail);
    const created = await book(token);
    expect(created.status).toBe(201);

    const names = await search(token, 'patient dashboard');

    expect(names.length).toBeGreaterThan(0);
    expect(names.every((name) => name.toLowerCase().includes('patient dashboard'))).toBe(true);
  }, 120_000);

  it('finds appointments by part of the phone number, punctuation and all', async () => {
    const token = await tokenFor(ownerEmail);
    await book(token);

    const read = await request(app)
      .get(`/api/v1/patients/${clinic.ids.patients ?? ''}`)
      .set('Authorization', `Bearer ${token}`);
    const phone = jsonBody<{ phone: string }>(read).phone;

    // Typed the way somebody types it, with spaces: the digits are what is matched.
    const spaced = `${phone.slice(3, 8)} ${phone.slice(8)}`;
    const names = await search(token, spaced);

    expect(names.length).toBeGreaterThan(0);
  }, 120_000);

  it('returns nothing for a term that matches no patient, rather than everything', async () => {
    const token = await tokenFor(ownerEmail);
    await book(token);

    // The failure this guards against is a filter that is silently dropped: an ignored `q`
    // returns the whole book, which looks like a working search finding everything.
    expect(await search(token, 'nobodyhasthisname')).toEqual([]);
  }, 120_000);

  it('never reaches another clinic through the search', async () => {
    const token = await tokenFor(ownerEmail);

    const names = await search(token, 'Patient DashboardOther');

    expect(names).toEqual([]);
  }, 120_000);
});

/**
 * Notes on an appointment, added with the clinic's approval on 2026-11-03.
 *
 * A note is free text a receptionist types about a patient, so it is patient data whatever
 * it says. What is worth asserting is everywhere it must NOT go, as much as where it must.
 */
describe('appointment notes', () => {
  const NOTE = 'Synthetic note: prefers the first slot of the morning.';

  const bookWithNotes = async (token: string, notes: unknown) =>
    request(app).post('/api/v1/appointments').set('Authorization', `Bearer ${token}`).send({
      patientId: clinic.ids.patients,
      doctorId: clinic.ids.doctors,
      serviceId: clinic.ids.services,
      startAt: nextBookableStart(),
      notes,
    });

  const read = async (token: string, appointmentId: string, query = '') =>
    request(app)
      .get(`/api/v1/appointments/${appointmentId}${query}`)
      .set('Authorization', `Bearer ${token}`);

  it('stores the note and returns it to the clinic', async () => {
    const token = await tokenFor(ownerEmail);
    const booked = await bookWithNotes(token, NOTE);

    expect(booked.status).toBe(201);
    const detail = await read(token, jsonBody<Booking>(booked).appointmentId);

    expect(jsonBody<{ notes: string | null }>(detail).notes).toBe(NOTE);
  });

  it('stores a blank note as no note at all', async () => {
    const token = await tokenFor(ownerEmail);
    const booked = await bookWithNotes(token, '   ');
    const detail = await read(token, jsonBody<Booking>(booked).appointmentId);

    // An HTML textarea has no null, so an untouched box arrives as whitespace. Stored as
    // a note, it would be a note that says nothing (D-013).
    expect(jsonBody<{ notes: string | null }>(detail).notes).toBeNull();
  });

  it('books without a note when the field is not sent at all', async () => {
    const token = await tokenFor(ownerEmail);
    // `book` sends no notes key: the voice agent's bookings and older clients look like this.
    const booked = await book(token);

    expect(booked.status).toBe(201);
  });

  it('refuses a note longer than the database allows', async () => {
    const token = await tokenFor(ownerEmail);
    const booked = await bookWithNotes(token, 'x'.repeat(2001));

    expect(booked.status).toBe(400);
  });

  it('carries the note to the new row when the appointment is moved', async () => {
    const token = await tokenFor(ownerEmail);
    const booked = await bookWithNotes(token, NOTE);
    const moved = await request(app)
      .post(`/api/v1/appointments/${jsonBody<Booking>(booked).appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${token}`)
      .send({ startAt: nextBookableStart(), reason: null });

    expect(moved.status).toBe(201);
    const detail = await read(token, jsonBody<Booking>(moved).appointmentId);

    /**
     * A reschedule makes a NEW row. A note left on the cancelled one would vanish from every
     * screen that shows the appointment, lost without anybody deleting it.
     */
    expect(jsonBody<{ notes: string | null }>(detail).notes).toBe(NOTE);
  });

  it('hides the note from a platform role, as it hides the patient’s name', async () => {
    const owner = await tokenFor(ownerEmail);
    const booked = await bookWithNotes(owner, NOTE);
    const platform = await tokenFor(superAdminEmail);

    const detail = await read(
      platform,
      jsonBody<Booking>(booked).appointmentId,
      `?organisationId=${clinic.organisationId}`,
    );

    expect(detail.status).toBe(200);
    // Free text about a patient is as identifying as their name, and often more so.
    expect(jsonBody<{ notes: string | null }>(detail).notes).toBeNull();
  });

  it('records that a note was written, and never what it says', async () => {
    const token = await tokenFor(ownerEmail);
    const booked = await bookWithNotes(token, NOTE);
    const appointmentId = jsonBody<Booking>(booked).appointmentId;

    const row = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'appointment.created', entityId: appointmentId },
        select: { metadata: true },
      }),
    );

    expect(row?.metadata).toMatchObject({ hasNotes: true });
    // Rule 5: audit rows never contain patient field values.
    expect(JSON.stringify(row?.metadata)).not.toContain('first slot');
  });
});

describe('the patient directory', () => {
  type Directory = {
    items: readonly {
      id: string;
      nextAppointmentAt: string | null;
      nextAppointment: {
        startAt: string;
        status: string;
        source: string;
        serviceName: string | null;
      } | null;
    }[];
  };
  type Summary = { registered: number; upcomingVisits: number };

  const get = async (token: string, path: string) =>
    request(app).get(path).set('Authorization', `Bearer ${token}`);

  it('describes each patient next visit, the same visit the date names', async () => {
    const token = await tokenFor(ownerEmail);
    await book(token, { startAt: nextBookableStart() });

    const response = await get(token, '/api/v1/patients?limit=100');

    expect(response.status).toBe(200);
    const row = jsonBody<Directory>(response).items.find((item) => item.id === clinic.ids.patients);

    expect(row?.nextAppointment).not.toBeNull();
    expect(row?.nextAppointment?.startAt).toBe(row?.nextAppointmentAt);
    expect(['SCHEDULED', 'CONFIRMED']).toContain(row?.nextAppointment?.status);
    expect(typeof row?.nextAppointment?.serviceName).toBe('string');
  }, 120_000);

  it('counts what the clinic can see, and not the clinic next door', async () => {
    const token = await tokenFor(ownerEmail);
    const otherToken = await tokenFor(otherOwnerEmail);

    const [summary, list, otherSummary, otherList] = await Promise.all([
      get(token, '/api/v1/patients/summary'),
      get(token, '/api/v1/patients?limit=100'),
      get(otherToken, '/api/v1/patients/summary'),
      get(otherToken, '/api/v1/patients?limit=100'),
    ]);

    // 200 also proves `summary` is routed before `/:patientId`, which would refuse it.
    expect(summary.status).toBe(200);
    expect(jsonBody<Summary>(summary).registered).toBe(jsonBody<Directory>(list).items.length);
    expect(jsonBody<Summary>(summary).upcomingVisits).toBeGreaterThan(0);
    expect(jsonBody<Summary>(otherSummary).registered).toBe(
      jsonBody<Directory>(otherList).items.length,
    );
  }, 120_000);

  it('narrows a doctor counts to the patients they have seen', async () => {
    const [owner, doctor] = await Promise.all([
      tokenFor(ownerEmail).then((token) => get(token, '/api/v1/patients/summary')),
      tokenFor(doctorEmail).then((token) => get(token, '/api/v1/patients/summary')),
    ]);

    expect(doctor.status).toBe(200);
    // The stranger patient is the clinic's and never the doctor's.
    expect(jsonBody<Summary>(doctor).registered).toBeLessThan(jsonBody<Summary>(owner).registered);
  }, 120_000);

  it('makes a platform role name the clinic it is counting', async () => {
    const token = await tokenFor(superAdminEmail);

    const unnamed = await get(token, '/api/v1/patients/summary');
    const named = await get(
      token,
      `/api/v1/patients/summary?organisationId=${clinic.organisationId}`,
    );

    expect(unnamed.status).toBe(400);
    expect(named.status).toBe(200);
  }, 120_000);
});

describe('a patient sex and email', () => {
  type Stored = { id: string; sex: string | null; email: string | null };

  const createWith = async (token: string, extra: Record<string, unknown>) =>
    request(app)
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fullName: 'Synthetic Sex Email',
        phone: `+9177${String(Date.now()).slice(-8)}`,
        dateOfBirth: null,
        notes: null,
        ...extra,
      });

  it('stores both as given, and reads them back', async () => {
    const token = await tokenFor(ownerEmail);

    const created = await createWith(token, { sex: 'FEMALE', email: 'Synthetic@Example.TEST' });
    expect(created.status).toBe(201);
    const { patientId } = jsonBody<{ patientId: string }>(created);

    const read = await request(app)
      .get(`/api/v1/patients/${patientId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(jsonBody<Stored>(read)).toMatchObject({
      sex: 'FEMALE',
      email: 'synthetic@example.test',
    });
  }, 120_000);

  it('records neither when neither is sent, as the voice agent creates a patient', async () => {
    const token = await tokenFor(ownerEmail);

    const created = await createWith(token, {});
    const { patientId } = jsonBody<{ patientId: string }>(created);
    const read = await request(app)
      .get(`/api/v1/patients/${patientId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(jsonBody<Stored>(read)).toMatchObject({ sex: null, email: null });
  }, 120_000);

  it('refuses a value outside the two the clinic chose, and an address that is not one', async () => {
    const token = await tokenFor(ownerEmail);

    expect((await createWith(token, { sex: 'OTHER' })).status).toBe(400);
    expect((await createWith(token, { email: 'not-an-address' })).status).toBe(400);
  }, 120_000);

  it('nulls both for a platform role, like every other identifying field', async () => {
    const owner = await tokenFor(ownerEmail);
    const created = await createWith(owner, { sex: 'MALE', email: 'masked@example.test' });
    const { patientId } = jsonBody<{ patientId: string }>(created);

    const read = await request(app)
      .get(`/api/v1/patients/${patientId}?organisationId=${clinic.organisationId}`)
      .set('Authorization', `Bearer ${await tokenFor(superAdminEmail)}`);

    expect(read.status).toBe(200);
    expect(jsonBody<Stored>(read)).toMatchObject({ sex: null, email: null });
  }, 120_000);
});

describe("a doctor's working week", () => {
  const week = (monday: readonly { opensAtMinute: number; closesAtMinute: number }[]) => ({
    days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].map(
      (weekday) => ({ weekday, segments: weekday === 'MONDAY' ? monday : [] }),
    ),
  });
  const hoursPath = (organisationId: string, doctorId: string) =>
    `/api/v1/organisations/${organisationId}/doctors/${doctorId}/hours`;

  it('reads all seven weekdays, a day off being a day with no hours', async () => {
    const token = await tokenFor(ownerEmail);

    const response = await request(app)
      .get(hoursPath(clinic.organisationId, quietDoctorId))
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    const { days } = jsonBody<{ days: readonly { weekday: string; segments: unknown[] }[] }>(
      response,
    );
    expect(days).toHaveLength(7);
    // The fixture gives this doctor Monday 09:00 to 17:00 and nothing else.
    expect(days.find((day) => day.weekday === 'MONDAY')?.segments).toEqual([
      { opensAtMinute: 540, closesAtMinute: 1020 },
    ]);
    expect(days.find((day) => day.weekday === 'TUESDAY')?.segments).toEqual([]);
  }, 120_000);

  it('replaces the week, and the slot engine offers only inside it', async () => {
    const token = await tokenFor(ownerEmail);

    const saved = await request(app)
      .put(hoursPath(clinic.organisationId, quietDoctorId))
      .set('Authorization', `Bearer ${token}`)
      .send(week([{ opensAtMinute: 540, closesAtMinute: 600 }]));
    expect(saved.status).toBe(204);

    const read = await request(app)
      .get(hoursPath(clinic.organisationId, quietDoctorId))
      .set('Authorization', `Bearer ${token}`);
    expect(
      jsonBody<{ days: readonly { weekday: string; segments: unknown[] }[] }>(read).days.find(
        (day) => day.weekday === 'MONDAY',
      )?.segments,
    ).toEqual([{ opensAtMinute: 540, closesAtMinute: 600 }]);

    // A Monday the quiet doctor works: every slot offered now ends by 10:00 clinic time.
    const date = nextBookableStart().slice(0, 10);
    const offered = await request(app)
      .get(
        `/api/v1/appointments/availability?doctorId=${quietDoctorId}&serviceId=${clinic.ids.services ?? ''}&date=${date}`,
      )
      .set('Authorization', `Bearer ${token}`);

    expect(offered.status).toBe(200);
    const ends = jsonBody<{ slots: readonly { endAt: string }[] }>(offered).slots.map((slot) =>
      new Date(slot.endAt).getTime(),
    );
    const tenInKolkata = new Date(`${date}T04:30:00.000Z`).getTime();
    // Some, so the check below cannot pass on an empty list.
    expect(ends.length).toBeGreaterThan(0);
    expect(ends.every((end) => end <= tenInKolkata)).toBe(true);
  }, 120_000);

  it('answers 404 for another clinic doctor, and for a doctor that does not exist', async () => {
    const token = await tokenFor(ownerEmail);

    const foreign = await request(app)
      .get(hoursPath(clinic.organisationId, other.ids.doctors ?? ''))
      .set('Authorization', `Bearer ${token}`);
    const missing = await request(app)
      .put(hoursPath(clinic.organisationId, uuidV7()))
      .set('Authorization', `Bearer ${token}`)
      .send(week([]));

    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
  }, 120_000);

  it('refuses a week the shared schema refuses', async () => {
    const token = await tokenFor(ownerEmail);

    const response = await request(app)
      .put(hoursPath(clinic.organisationId, quietDoctorId))
      .set('Authorization', `Bearer ${token}`)
      .send(week([{ opensAtMinute: 600, closesAtMinute: 540 }]));

    expect(response.status).toBe(400);
  }, 120_000);
});

describe('the price an appointment was booked at', () => {
  const storedPrice = async (appointmentId: string): Promise<number | null> =>
    asPlatform(ownerClient(), async (tx) => {
      const row = await tx.appointment.findUniqueOrThrow({
        where: { id: appointmentId },
        select: { priceMinor: true },
      });
      return row.priceMinor;
    });

  const setServicePrice = (priceMinor: number | null) =>
    asPlatform(ownerClient(), (tx) =>
      tx.service.update({ where: { id: clinic.ids.services ?? '' }, data: { priceMinor } }),
    );

  it('keeps the price it was booked at when the service price changes, and on a move', async () => {
    const token = await tokenFor(ownerEmail);
    await setServicePrice(60_000);

    const booked = await book(token);
    expect(booked.status).toBe(201);
    const bookedId = (booked.body as Booking).appointmentId;
    expect(await storedPrice(bookedId)).toBe(60_000);

    // The clinic raises the price. The booking already made does not change with it.
    await setServicePrice(75_000);
    expect(await storedPrice(bookedId)).toBe(60_000);

    // Moving it to another time is the same visit, so it keeps the price it was booked at.
    const moved = await request(app)
      .post(`/api/v1/appointments/${bookedId}/reschedule`)
      .set('Authorization', `Bearer ${token}`)
      .send({ startAt: nextBookableStart(), reason: 'Patient asked to move it.' });
    expect(moved.status).toBe(201);
    expect(await storedPrice(jsonBody<Booking>(moved).appointmentId)).toBe(60_000);

    // A new booking now is made at the new price.
    const later = await book(token);
    expect(await storedPrice((later.body as Booking).appointmentId)).toBe(75_000);
  }, 120_000);

  it('stores no price for a service that has none', async () => {
    const token = await tokenFor(ownerEmail);
    await setServicePrice(null);

    const booked = await book(token);
    expect(await storedPrice((booked.body as Booking).appointmentId)).toBeNull();
  }, 120_000);
});
