import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody, problemBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, mintToolSecret, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { bookableLocal, markHoursCollected, nextBookableStart } from './support/clinic-schedule.js';

/**
 * A minor's guardian (2026-12-15, DPDP consent for children).
 *
 * The agent asks only whether the patient is under 18, and its booking waits for confirmation.
 * Staff call the guardian back, record them and their consent on the patient, and only then can
 * the booking be confirmed. The desk registers a minor with a guardian from the start.
 */

const PASSWORD = 'correct-horse-battery-staple';
const app = createApp({ readiness: () => Promise.resolve() });

let clinic: OrganisationGraph;
let ownerEmail: string;
let agentSecret: string;

/** A date of birth `years` years before today, as the clinic would type it. */
const bornYearsAgo = (years: number): string =>
  `${String(new Date().getUTCFullYear() - years)}-06-15`;

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'Guardian');
    await markHoursCollected(tx, clinic.organisationId);

    const id = uuidV7();
    ownerEmail = `guardian.owner.${Date.now()}.${id.slice(-6)}@test.invalid`;
    await tx.user.create({
      data: {
        id,
        organisationId: clinic.organisationId,
        email: ownerEmail,
        passwordHash,
        fullName: 'Guardian Desk Owner',
        role: 'CLINIC_OWNER',
        status: 'ACTIVE',
      },
    });

    agentSecret = await mintToolSecret(tx, clinic.organisationId);
  });
}, 60_000);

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

type PatientDetail = {
  readonly minor: boolean | null;
  readonly guardianName: string | null;
  readonly guardianRelationship: string | null;
  readonly guardianConsentAt: string | null;
  readonly guardianConsentRecordedBy: string | null;
};

type AppointmentDetail = {
  readonly status: string;
  readonly minorStated: boolean | null;
  readonly patient: { readonly id: string };
  readonly guardian: {
    readonly needed: boolean;
    readonly name: string | null;
    readonly consentAt: string | null;
  } | null;
};

const createPatient = (token: string, body: Record<string, unknown>) =>
  request(app)
    .post('/api/v1/patients')
    .set('Authorization', `Bearer ${token}`)
    .send({ fullName: 'Test Minor Patient', phone: '+919812300901', notes: null, ...body });

const readPatient = async (token: string, id: string): Promise<PatientDetail> =>
  jsonBody<PatientDetail>(
    await request(app).get(`/api/v1/patients/${id}`).set('Authorization', `Bearer ${token}`),
  );

const patchPatient = (token: string, id: string, body: Record<string, unknown>) =>
  request(app).patch(`/api/v1/patients/${id}`).set('Authorization', `Bearer ${token}`).send(body);

const readAppointment = async (token: string, id: string): Promise<AppointmentDetail> =>
  jsonBody<AppointmentDetail>(
    await request(app).get(`/api/v1/appointments/${id}`).set('Authorization', `Bearer ${token}`),
  );

const confirm = (token: string, id: string) =>
  request(app)
    .post(`/api/v1/appointments/${id}/status`)
    .set('Authorization', `Bearer ${token}`)
    .send({ status: 'CONFIRMED' });

/** An agent booking for a new caller, answering the under-18 question with `minor`. */
const agentBooks = async (line: string, index: number, minor?: 'yes' | 'no'): Promise<string> => {
  const when = bookableLocal(index);
  const response = await request(app)
    .post('/voice/tools/book')
    .set('Authorization', `Bearer ${agentSecret}`)
    .send({
      callerNumber: line,
      fullName: 'Test Agent Child',
      date: when.date,
      time: when.time,
      ...(minor === undefined ? {} : { minor }),
    });
  expect(jsonBody<{ ok: boolean }>(response).ok).toBe(true);

  const booked = await asPlatform(ownerClient(), (tx) =>
    tx.appointment.findFirst({
      where: { organisationId: clinic.organisationId, patient: { phone: line } },
      select: { id: true },
    }),
  );
  return booked?.id ?? '';
};

describe('the desk registers a minor with their guardian', () => {
  it('refuses a date of birth under 18 with no guardian, naming what is missing', async () => {
    const token = await tokenFor(ownerEmail);
    const response = await createPatient(token, { dateOfBirth: bornYearsAgo(10) });

    expect(response.status).toBe(400);
    expect(problemBody(response).detail).toBe(
      'This patient is under 18. Add their parent or guardian, and record that the guardian agreed.',
    );
    const fields = (jsonBody<{ errors: { field: string }[] }>(response).errors ?? []).map(
      (error) => error.field,
    );
    expect(fields).toEqual([
      'body.guardianName',
      'body.guardianRelationship',
      'body.guardianConsent',
    ]);
  });

  it('records the guardian, and who recorded the consent and when, from the session', async () => {
    const token = await tokenFor(ownerEmail);
    const response = await createPatient(token, {
      dateOfBirth: bornYearsAgo(10),
      guardianName: 'Test Guardian Parent',
      guardianRelationship: 'Mother',
      guardianConsent: true,
    });
    expect(response.status).toBe(201);
    const { patientId } = jsonBody<{ patientId: string }>(response);

    expect(await readPatient(token, patientId)).toMatchObject({
      minor: true,
      guardianName: 'Test Guardian Parent',
      guardianRelationship: 'Mother',
      guardianConsentRecordedBy: 'Guardian Desk Owner',
    });
    expect((await readPatient(token, patientId)).guardianConsentAt).not.toBeNull();

    // Rule 5: the audit row says a guardian exists, never who they are.
    const audit = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { entityId: patientId, action: 'patient.created' },
        select: { metadata: true },
      }),
    );
    expect(audit?.metadata).toMatchObject({ hasGuardian: true, guardianConsent: true });
    expect(JSON.stringify(audit?.metadata)).not.toContain('Test Guardian Parent');
  });

  it('needs no guardian for an adult, and refuses a consent with no guardian named', async () => {
    const token = await tokenFor(ownerEmail);

    const adult = await createPatient(token, {
      phone: '+919812300902',
      dateOfBirth: bornYearsAgo(40),
    });
    expect(adult.status).toBe(201);
    expect(
      await readPatient(token, jsonBody<{ patientId: string }>(adult).patientId),
    ).toMatchObject({ minor: false, guardianName: null });

    const unnamed = await createPatient(token, { phone: '+919812300903', guardianConsent: true });
    expect(unnamed.status).toBe(400);
  });

  it('clears a consent when the guardian changes, unless it is recorded again for them', async () => {
    const token = await tokenFor(ownerEmail);
    const created = await createPatient(token, {
      phone: '+919812300904',
      dateOfBirth: bornYearsAgo(12),
      guardianName: 'Test First Guardian',
      guardianRelationship: 'Father',
      guardianConsent: true,
    });
    const { patientId } = jsonBody<{ patientId: string }>(created);

    // Another field edited: the consent stands as it was recorded.
    const before = (await readPatient(token, patientId)).guardianConsentAt;
    expect((await patchPatient(token, patientId, { city: 'Test City' })).status).toBe(204);
    expect((await readPatient(token, patientId)).guardianConsentAt).toBe(before);

    // A new guardian without a fresh consent: theirs is not recorded.
    expect(
      (await patchPatient(token, patientId, { guardianName: 'Test Second Guardian' })).status,
    ).toBe(204);
    expect((await readPatient(token, patientId)).guardianConsentAt).toBeNull();

    expect((await patchPatient(token, patientId, { guardianConsent: true })).status).toBe(204);
    expect((await readPatient(token, patientId)).guardianConsentAt).not.toBeNull();

    expect((await patchPatient(token, patientId, { guardianConsent: false })).status).toBe(204);
    expect((await readPatient(token, patientId)).guardianConsentAt).toBeNull();
  });
});

describe('the agent books a minor, and staff confirm after the guardian call back', () => {
  it('holds the confirmation until the guardian and their consent are recorded', async () => {
    const token = await tokenFor(ownerEmail);
    const id = await agentBooks('+919812300911', 0, 'yes');

    const booked = await readAppointment(token, id);
    expect(booked).toMatchObject({
      status: 'SCHEDULED',
      minorStated: true,
      guardian: { needed: true, name: null, consentAt: null },
    });

    const refused = await confirm(token, id);
    expect(refused.status).toBe(409);
    expect(problemBody(refused).detail).toBe(
      'This patient is under 18. Record their parent or guardian and the guardian’s consent before confirming.',
    );

    // The call back: staff record the guardian on the patient, then confirm.
    expect(
      (
        await patchPatient(token, booked.patient.id, {
          guardianName: 'Test Called Guardian',
          guardianRelationship: 'Mother',
          guardianConsent: true,
        })
      ).status,
    ).toBe(204);
    expect((await confirm(token, id)).status).toBe(204);
    expect((await readAppointment(token, id)).status).toBe('CONFIRMED');
  });

  it('confirms as before when the caller said the patient is not a minor, or was not asked', async () => {
    const token = await tokenFor(ownerEmail);

    for (const [line, index, minor] of [
      ['+919812300912', 1, 'no'],
      ['+919812300913', 2, undefined],
    ] as const) {
      const id = await agentBooks(line, index, minor);
      expect((await readAppointment(token, id)).guardian?.needed).toBe(false);
      expect((await confirm(token, id)).status).toBe(204);
    }
  });

  it('lets a known adult date of birth outweigh the caller’s answer', async () => {
    const token = await tokenFor(ownerEmail);
    const id = await agentBooks('+919812300914', 3, 'yes');
    const { patient } = await readAppointment(token, id);

    expect((await patchPatient(token, patient.id, { dateOfBirth: bornYearsAgo(30) })).status).toBe(
      204,
    );
    expect((await readAppointment(token, id)).guardian?.needed).toBe(false);
    expect((await confirm(token, id)).status).toBe(204);
  });
});

describe('a minor registered before the rule', () => {
  it('can still be booked at the desk, which confirms as it books, with the gap shown', async () => {
    const token = await tokenFor(ownerEmail);
    const patientId = uuidV7();
    await asPlatform(ownerClient(), (tx) =>
      tx.patient.create({
        data: {
          id: patientId,
          organisationId: clinic.organisationId,
          fullName: 'Test Older Minor',
          phone: '+919812300921',
          dateOfBirth: new Date(`${bornYearsAgo(9)}T00:00:00.000Z`),
        },
      }),
    );

    const booked = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        doctorId: clinic.ids.doctors,
        serviceId: clinic.ids.services,
        startAt: nextBookableStart(),
      });
    expect(booked.status).toBe(201);

    const { appointmentId } = jsonBody<{ appointmentId: string }>(booked);
    expect(await readAppointment(token, appointmentId)).toMatchObject({
      status: 'CONFIRMED',
      guardian: { needed: true, consentAt: null },
    });

    // An edit that leaves the date of birth alone is not blocked on the old record.
    expect((await patchPatient(token, patientId, { city: 'Test City' })).status).toBe(204);
  });
});
