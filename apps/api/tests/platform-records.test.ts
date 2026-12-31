import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';

/**
 * A clinic's records, read by the platform team and by the clinic itself.
 *
 * THE SAME ROWS, IN THE SAME ORDER, WITHOUT WHO THEY ARE ABOUT. Somebody on the telephone with a
 * clinic reads the admin console while the clinic reads its dashboard, so a row in one and not in
 * the other would be believed. Another clinic with rows of its own is here to be left out.
 */

const PASSWORD = 'correct-horse-battery-staple';
const NAME = 'Records Synthetic';
const PHONE = '+919812300077';
const app = createApp({ readiness: () => Promise.resolve() });
const HOUR = 60 * 60_000;

let clinic: OrganisationGraph;
let ownerToken: string;
let adminToken: string;

type Row = Readonly<Record<string, unknown>>;

const tokenFor = async (email: string): Promise<string> => {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: PASSWORD });
  expect(response.status).toBe(200);
  return jsonBody<{ accessToken: string }>(response).accessToken;
};

const read = async (token: string, path: string, query: Row = {}): Promise<readonly Row[]> => {
  const response = await request(app)
    .get(`/api/v1/${path}`)
    .query({ limit: 100, ...query })
    .set('Authorization', `Bearer ${token}`);
  expect(response.status).toBe(200);
  return jsonBody<{ items: readonly Row[] }>(response).items;
};

const asAdmin = (path: string, query: Row = {}): Promise<readonly Row[]> =>
  read(adminToken, path, { ...query, organisationId: clinic.organisationId });

/** The columns the console shows, and none of who the row is about. */
const shown = (rows: readonly Row[], fields: readonly string[]): readonly Row[] =>
  rows.map((row) => Object.fromEntries(['id', ...fields].map((field) => [field, row[field]])));

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);
  const email = (label: string): string => `records.${label}.${uuidV7()}@test.invalid`;
  const [ownerEmail, adminEmail] = [email('owner'), email('admin')];

  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'Records');
    await createOrganisationGraph(tx, 'RecordsOther');

    const patientId = uuidV7();
    await tx.patient.create({
      data: { id: patientId, organisationId: clinic.organisationId, fullName: NAME, phone: PHONE },
    });

    // Two visits that have been and two to come, days apart from the fixture's own.
    const visits = [
      [-240, 'COMPLETED', 'VOICE_AGENT'],
      [-216, 'NO_SHOW', 'DASHBOARD'],
      [240, 'CONFIRMED', 'VOICE_AGENT'],
      [264, 'SCHEDULED', 'DASHBOARD'],
    ] as const;
    for (const [hours, status, source] of visits) {
      const startAt = new Date(Date.now() + hours * HOUR);
      await tx.appointment.create({
        data: {
          id: uuidV7(),
          organisationId: clinic.organisationId,
          patientId,
          doctorId: clinic.ids.doctors ?? '',
          serviceId: clinic.ids.services ?? '',
          startAt,
          endAt: new Date(startAt.getTime() + HOUR / 2),
          status,
          source,
        },
      });
    }

    for (const [status, durationSeconds] of [
      ['COMPLETED', 95],
      ['MISSED', null],
    ] as const) {
      await tx.call.create({
        data: {
          id: uuidV7(),
          organisationId: clinic.organisationId,
          externalCallId: `records_${uuidV7()}`,
          direction: 'INBOUND',
          status,
          fromE164: PHONE,
          toE164: '+918000000077',
          startedAt: new Date(Date.now() - HOUR),
          durationSeconds,
        },
      });
    }

    for (const [address, role, organisationId] of [
      [ownerEmail, 'CLINIC_OWNER', clinic.organisationId],
      [adminEmail, 'SUPER_ADMIN', null],
    ] as const) {
      await tx.user.create({
        data: {
          id: uuidV7(),
          organisationId,
          email: address,
          passwordHash,
          fullName: 'Records Tester',
          role,
          status: 'ACTIVE',
        },
      });
    }
  });

  ownerToken = await tokenFor(ownerEmail);
  adminToken = await tokenFor(adminEmail);
}, 240_000);

afterAll(async () => {
  await disconnectAll();
});

describe("a clinic's records in the admin console", () => {
  it.each([
    [
      'appointments',
      { sort: 'start_desc' },
      ['startAt', 'status', 'source', 'doctor', 'service'],
      5,
    ],
    ['patients', {}, ['lastAppointmentAt', 'nextAppointmentAt', 'createdAt'], 2],
    [
      'calls',
      {},
      ['status', 'outcome', 'startedAt', 'createdAt', 'durationSeconds', 'needsAttention'],
      3,
    ],
  ])('lists the same %s as the clinic sees', async (path, query, fields, count) => {
    const theirs = await read(ownerToken, path, query);
    const ours = await asAdmin(path, query);

    // The ones written above, and the fixture's own.
    expect(theirs).toHaveLength(count);
    expect(shown(ours, fields)).toEqual(shown(theirs, fields));
  });

  it.each(['appointments', 'patients', 'calls'])('names nobody in the %s', async (path) => {
    // The clinic does see them, so their absence below is the masking and not the data.
    expect(JSON.stringify(await read(ownerToken, path))).toContain(PHONE);

    const ours = JSON.stringify(await asAdmin(path));
    expect(ours).not.toContain(PHONE);
    expect(ours).not.toContain(NAME);
  });

  it('puts every appointment in either what is coming or what has been', async () => {
    const now = new Date().toISOString();
    const ids = (rows: readonly Row[]): readonly unknown[] => rows.map(({ id }) => id);
    const coming = ids(await asAdmin('appointments', { from: now, sort: 'start_desc' }));
    const been = ids(await asAdmin('appointments', { to: now, sort: 'start_desc' }));

    expect(coming.length).toBeGreaterThanOrEqual(2);
    expect(been.length).toBeGreaterThanOrEqual(2);
    expect([...coming, ...been]).toEqual(
      ids(await asAdmin('appointments', { sort: 'start_desc' })),
    );
  });
});
