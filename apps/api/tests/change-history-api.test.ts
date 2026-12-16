import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody } from '../src/test-support/http.js';
import type { ChangeListResponse } from '../src/modules/change-history/change-history.schemas.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { WEEKDAYS } from '@clinicai/shared';

/**
 * The Activity log's API (D-044): the clinic owner reads their own clinic's change history
 * through `history.clinic_changes`, records added and edited only, newest first.
 */

const PASSWORD = 'correct-horse-battery-staple';
const USER_AGENT = 'activity-log-test/1.0';
const app = createApp({ readiness: () => Promise.resolve() });

let clinic: OrganisationGraph;
let otherClinic: OrganisationGraph;
let ownerId: string;
let ownerEmail: string;
let managerEmail: string;

const addUser = async (
  organisationId: string,
  role: 'CLINIC_OWNER' | 'CLINIC_MANAGER',
  passwordHash: string,
): Promise<{ id: string; email: string }> => {
  const id = uuidV7();
  const email = `activity.${role.toLowerCase()}.${Date.now()}.${id.slice(-6)}@test.invalid`;
  await asPlatform(ownerClient(), (tx) =>
    tx.user.create({
      data: {
        id,
        organisationId,
        email,
        passwordHash,
        fullName: `Activity ${role === 'CLINIC_OWNER' ? 'Owner' : 'Manager'}`,
        role,
        status: 'ACTIVE',
      },
    }),
  );
  return { id, email };
};

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'ActivityLog');
    otherClinic = await createOrganisationGraph(tx, 'ActivityLogOther');
  });

  const owner = await addUser(clinic.organisationId, 'CLINIC_OWNER', passwordHash);
  ownerId = owner.id;
  ownerEmail = owner.email;
  managerEmail = (await addUser(clinic.organisationId, 'CLINIC_MANAGER', passwordHash)).email;
}, 60_000);

afterAll(async () => {
  await disconnectAll();
});

const signIn = async (email: string): Promise<string> => {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: PASSWORD });
  expect(response.status).toBe(200);
  return jsonBody<{ accessToken: string }>(response).accessToken;
};

const activity = async (token: string, query = ''): Promise<ChangeListResponse> => {
  const response = await request(app)
    .get(`/api/v1/change-history${query}`)
    .set('Authorization', `Bearer ${token}`);
  expect(response.status).toBe(200);
  return jsonBody<ChangeListResponse>(response);
};

describe('the Activity log API', () => {
  it('shows a patient added and edited, with who, from where, and before and after', async () => {
    const token = await signIn(ownerEmail);

    const created = await request(app)
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .set('User-Agent', USER_AGENT)
      .send({ fullName: 'Activity Patient', phone: '+919812300881', dateOfBirth: '', notes: '' });
    expect(created.status).toBe(201);
    const patientId = jsonBody<{ patientId: string }>(created).patientId;

    const edited = await request(app)
      .patch(`/api/v1/patients/${patientId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('User-Agent', USER_AGENT)
      .send({ phone: '+919812300882' });
    expect(edited.status).toBe(204);

    const { items } = await activity(token, '?section=patients');
    const forPatient = items.filter((item) => item.recordId === patientId);

    // Newest first: the edit, then the add.
    expect(forPatient.map((item) => item.operation)).toEqual(['UPDATE', 'INSERT']);

    const [update, insert] = forPatient;
    expect(update).toMatchObject({
      section: 'patients',
      recordLabel: 'Activity Patient',
      changes: [{ field: 'phone', before: '+919812300881', after: '+919812300882' }],
      actor: {
        kind: 'USER',
        userId: ownerId,
        name: 'Activity Owner',
        email: ownerEmail,
        role: 'CLINIC_OWNER',
      },
      userAgent: USER_AGENT,
    });
    expect(update?.ipAddress).toMatch(/^[0-9a-f.:]+$/i);

    // An add lists what the record was created with, without its keys and timestamps.
    const fields = insert?.changes.map((change) => change.field) ?? [];
    expect(fields).toContain('full_name');
    expect(fields).not.toContain('id');
    expect(fields).not.toContain('organisation_id');
    expect(fields).not.toContain('created_at');
  }, 60_000);

  it('shows a record removed, with what it held', async () => {
    const faqId = uuidV7();
    await asPlatform(ownerClient(), async (tx) => {
      await tx.clinicFaq.create({
        data: {
          id: faqId,
          organisationId: clinic.organisationId,
          question: 'Is there parking?',
          answer: 'Yes, behind the clinic.',
          sortOrder: 1,
        },
      });
    });
    await asPlatform(ownerClient(), (tx) => tx.clinicFaq.delete({ where: { id: faqId } }));

    const { items } = await activity(await signIn(ownerEmail), '?section=clinic_faqs');
    const removed = items.find((item) => item.operation === 'DELETE');

    // Two separate saves, each a set of one: the question added, then removed.
    expect(removed?.grouped).toBe(true);
    expect(removed?.changes).toEqual([
      { field: 'removed', before: 'Is there parking?', after: null },
    ]);
  }, 60_000);

  it("reads a doctor's hours saved again as the days that moved, in one entry", async () => {
    const token = await signIn(ownerEmail);
    const doctorId = clinic.ids.doctors ?? '';
    const path = `/api/v1/organisations/${clinic.organisationId}/doctors/${doctorId}/hours`;
    const week = (mondayEnd: number) => ({
      days: WEEKDAYS.map((weekday) => ({
        weekday,
        segments:
          weekday === 'SUNDAY'
            ? []
            : [
                {
                  opensAtMinute: 9 * 60,
                  closesAtMinute: weekday === 'MONDAY' ? mondayEnd : 13 * 60,
                },
              ],
      })),
    });

    const first = await request(app)
      .put(path)
      .set('Authorization', `Bearer ${token}`)
      .send(week(13 * 60));
    expect(first.status).toBeLessThan(300);
    const second = await request(app)
      .put(path)
      .set('Authorization', `Bearer ${token}`)
      .send(week(14 * 60));
    expect(second.status).toBeLessThan(300);

    const { items } = await activity(token, '?section=doctor_working_hours');
    const latest = items[0];

    expect(latest).toMatchObject({
      operation: 'UPDATE',
      grouped: true,
      recordId: doctorId,
      changes: [{ field: 'monday', before: '9:00 am to 1:00 pm', after: '9:00 am to 2:00 pm' }],
      actor: { userId: ownerId },
    });
    expect(latest?.recordLabel).not.toBeNull();
  }, 60_000);

  it('shows only its own clinic', async () => {
    const { items } = await activity(await signIn(ownerEmail), '?limit=100');
    const otherIds = new Set(Object.values(otherClinic.ids));

    expect(items.length).toBeGreaterThan(0);
    expect(items.filter((item) => item.recordId !== null && otherIds.has(item.recordId))).toEqual(
      [],
    );
  }, 60_000);

  it('pages with a cursor, without repeating an entry', async () => {
    const token = await signIn(ownerEmail);
    const first = await activity(token, '?limit=2');
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();

    const second = await activity(token, `?limit=2&cursor=${first.nextCursor ?? ''}`);
    const firstIds = new Set(first.items.map((item) => item.id));

    expect(second.items.length).toBeGreaterThan(0);
    expect(second.items.filter((item) => firstIds.has(item.id))).toEqual([]);
    expect(BigInt(second.items[0]?.id ?? '0')).toBeLessThan(BigInt(first.items[1]?.id ?? '0'));
  }, 60_000);

  it('filters by day in the clinic time zone', async () => {
    const token = await signIn(ownerEmail);
    const { items } = await activity(token, '?from=2001-01-01&to=2001-01-02');

    expect(items).toEqual([]);
  }, 60_000);

  it('refuses everyone but the clinic owner', async () => {
    const response = await request(app)
      .get('/api/v1/change-history')
      .set('Authorization', `Bearer ${await signIn(managerEmail)}`);

    expect(response.status).toBe(403);
  }, 60_000);

  it('rejects a malformed filter', async () => {
    const response = await request(app)
      .get('/api/v1/change-history?section=patients;drop&cursor=abc')
      .set('Authorization', `Bearer ${await signIn(ownerEmail)}`);

    expect(response.status).toBe(400);
  }, 60_000);

  it('audits the read with a count, never a value', async () => {
    await activity(await signIn(ownerEmail));

    const row = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'change_history.read', actorUserId: ownerId },
        orderBy: { createdAt: 'desc' },
        select: { metadata: true },
      }),
    );

    expect(Object.keys((row?.metadata ?? {}) as object).toSorted()).toEqual(['count', 'filtered']);
  }, 60_000);
});
