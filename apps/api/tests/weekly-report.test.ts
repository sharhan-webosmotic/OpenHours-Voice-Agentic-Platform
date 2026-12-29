import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import type { Mailer, OutgoingEmail } from '../src/email/mailer.js';
import { sendDueReports } from '../src/modules/weekly-report/weekly-report.service.js';
import { jsonBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';

/**
 * The weekly report (D-048) through the API and the scheduled run, on a real database.
 *
 * Nothing is emailed: the run is handed a mailer that keeps what it was given, and the HTTP
 * test send meets a server with no mailbox configured, which is its own case to prove.
 */

const PASSWORD = 'correct-horse-battery-staple';
const app = createApp({ readiness: () => Promise.resolve() });

let clinic: OrganisationGraph;
let ownerEmail: string;
let adminEmail: string;

const createUser = async (
  tx: Parameters<Parameters<typeof asPlatform>[1]>[0],
  organisationId: string | null,
  role: 'CLINIC_OWNER' | 'SUPER_ADMIN',
  label: string,
  passwordHash: string,
): Promise<string> => {
  const id = uuidV7();
  const email = `weekly.${label}.${Date.now()}.${id.slice(-6)}@test.invalid`;
  await tx.user.create({
    data: {
      id,
      organisationId,
      email,
      passwordHash,
      fullName: `Weekly ${label}`,
      role,
      status: 'ACTIVE',
    },
  });
  return email;
};

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);
  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'WeeklyReport');
    // Another clinic setting in the same document, which saving the report must keep.
    await tx.organisation.update({
      where: { id: clinic.organisationId },
      data: { settings: { recordings_visible_to_staff: true } },
    });
    ownerEmail = await createUser(tx, clinic.organisationId, 'CLINIC_OWNER', 'owner', passwordHash);
    adminEmail = await createUser(tx, null, 'SUPER_ADMIN', 'admin', passwordHash);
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

const path = () => `/api/v1/organisations/${clinic.organisationId}/weekly-report`;

describe('the weekly report settings (D-048)', () => {
  it('are changed by the platform team only: a clinic owner can see them and not change them', async () => {
    const token = await tokenFor(ownerEmail);

    // Their own clinic: the owner reads it as they read the clinic itself (organisations: read).
    expect((await request(app).get(path()).set('Authorization', `Bearer ${token}`)).status).toBe(
      200,
    );
    const write = await request(app)
      .put(path())
      .set('Authorization', `Bearer ${token}`)
      .send({ enabled: false, recipients: [] });
    expect(write.status).toBe(403);
    const test = await request(app).post(`${path()}/test`).set('Authorization', `Bearer ${token}`);
    expect(test.status).toBe(403);
  }, 120_000);

  it('start switched off, with nobody to send to', async () => {
    const token = await tokenFor(adminEmail);
    const response = await request(app).get(path()).set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(jsonBody(response)).toMatchObject({
      enabled: false,
      recipients: [],
      lastSentWeek: null,
    });
  }, 120_000);

  it('cannot be switched on with nobody to send to', async () => {
    const token = await tokenFor(adminEmail);
    const response = await request(app)
      .put(path())
      .set('Authorization', `Bearer ${token}`)
      .send({ enabled: true, recipients: [] });

    expect(response.status).toBe(400);
  }, 120_000);

  it('saves the addresses once each, keeps the clinic’s other settings, and audits a count', async () => {
    const token = await tokenFor(adminEmail);
    const saved = await request(app)
      .put(path())
      .set('Authorization', `Bearer ${token}`)
      .send({
        enabled: true,
        recipients: ['Owner@Clinic.test', 'owner@clinic.test', 'doctor@clinic.test'],
      });
    expect(saved.status).toBe(204);

    const read = await request(app).get(path()).set('Authorization', `Bearer ${token}`);
    expect(jsonBody(read)).toMatchObject({
      enabled: true,
      recipients: ['owner@clinic.test', 'doctor@clinic.test'],
    });

    const { settings, audit } = await asPlatform(ownerClient(), async (tx) => ({
      settings: (await tx.organisation.findUnique({ where: { id: clinic.organisationId } }))
        ?.settings,
      audit: await tx.auditLog.findFirst({
        where: { action: 'weekly_report.settings.updated', entityId: clinic.organisationId },
        select: { metadata: true },
      }),
    }));
    expect(settings).toMatchObject({ recordings_visible_to_staff: true });
    expect(audit?.metadata).toEqual({ enabled: true, recipients: 2 });
  }, 120_000);

  it('sends a test to the saved recipients, for last week, and audits a count', async () => {
    const token = await tokenFor(adminEmail);
    const response = await request(app)
      .post(`${path()}/test`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(jsonBody<{ sentTo: number }>(response).sentTo).toBe(2);
    const audit = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'weekly_report.sent', entityId: clinic.organisationId },
        select: { metadata: true },
      }),
    );
    expect(audit?.metadata).toMatchObject({ recipients: 2, test: true });
  }, 120_000);
});

describe('the Monday run', () => {
  const sent: OutgoingEmail[] = [];
  const mailer: Mailer = {
    configured: true,
    send: (email) => {
      sent.push(email);
      return Promise.resolve();
    },
  };
  /** Monday 21 December 2026, 10:00 in Kolkata, the fixture clinic's zone. */
  const monday = new Date('2026-12-21T04:30:00.000Z');

  /** A visit completed and billed in the reported week (14 to 20 December). */
  const billedVisit = async (
    source: 'VOICE_AGENT' | 'DASHBOARD',
    startAt: Date,
    amountMinor: number,
  ): Promise<void> => {
    const id = uuidV7();
    const serviceId = clinic.ids.services ?? '';
    await asPlatform(ownerClient(), async (tx) => {
      await tx.appointment.create({
        data: {
          id,
          organisationId: clinic.organisationId,
          patientId: clinic.ids.patients ?? '',
          doctorId: clinic.ids.doctors ?? '',
          serviceId,
          startAt,
          endAt: new Date(startAt.getTime() + 30 * 60_000),
          status: 'COMPLETED',
          source,
          paymentMode: 'CASH',
        },
      });
      await tx.visitCharge.create({
        data: {
          id: uuidV7(),
          organisationId: clinic.organisationId,
          appointmentId: id,
          serviceId,
          name: 'Consultation',
          amountMinor,
        },
      });
    });
  };

  it('sends last week’s report to the recipients, with its PDF, once', async () => {
    await billedVisit('VOICE_AGENT', new Date('2026-12-15T05:00:00.000Z'), 30_000);
    await billedVisit('DASHBOARD', new Date('2026-12-16T05:00:00.000Z'), 70_000);
    // The Monday after the week ends: in neither figure.
    await billedVisit('DASHBOARD', new Date('2026-12-20T19:00:00.000Z'), 90_000);

    const first = await sendDueReports(mailer, monday);
    const again = await sendDueReports(mailer, new Date(monday.getTime() + 60 * 60_000));

    const ours = sent.filter((email) => email.to.includes('owner@clinic.test'));
    expect(first.sent).toBeGreaterThanOrEqual(1);
    expect(again.sent).toBe(0);
    expect(ours).toHaveLength(1);
    expect(ours[0]?.to).toEqual(['owner@clinic.test', 'doctor@clinic.test']);
    expect(ours[0]?.subject).toMatch(/^Weekly Performance Report \| .+ \| 14 to 20 December$/);
    // The clinic's whole total, and the AI receptionist's part of it.
    expect(ours[0]?.text).toContain('₹300 of ₹1,000. 30% of everything your clinic billed.');
    expect(ours[0]?.attachments?.[0]?.filename).toBe('weekly-report-2026-12-14.pdf');
    expect(ours[0]?.attachments?.[0]?.content.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    // The logo the message shows is in the message, under the name the HTML asks for.
    expect(ours[0]?.html).toContain(`cid:${String(ours[0]?.attachments?.[1]?.cid)}`);

    const record = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: {
          action: 'weekly_report.sent',
          entityId: clinic.organisationId,
          metadata: { path: ['test'], equals: false },
        },
        select: { metadata: true },
      }),
    );
    expect(record?.metadata).toEqual({ week: '2026-12-14', recipients: 2, test: false });
  }, 120_000);

  it('sends nothing before 9:00 AM on Monday', async () => {
    const before = sent.length;
    await asPlatform(ownerClient(), (tx) =>
      tx.organisation.update({
        where: { id: clinic.organisationId },
        data: {
          settings: {
            weeklyReport: { enabled: true, recipients: ['early@clinic.test'], lastSentWeek: null },
          },
        },
      }),
    );

    await sendDueReports(mailer, new Date('2026-12-21T03:00:00.000Z')); // 08:30 in Kolkata

    expect(sent.slice(before).some((email) => email.to.includes('early@clinic.test'))).toBe(false);
  }, 120_000);
});
