import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgBoss } from 'pg-boss';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import type { Mailer, OutgoingEmail } from '../src/email/mailer.js';
import { WEEKLY_REPORT_CRON } from '../src/jobs/queue.js';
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
      .send({ enabled: false, recipients: [], sendDay: 'MONDAY', sendTime: '09:00' });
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
      sendDay: 'MONDAY',
      sendTime: '09:00',
      timeZone: 'Asia/Kolkata',
      nextSend: null,
      lastSentWeek: null,
    });
  }, 120_000);

  it('takes only a real weekday, and a time the schedule runs at', async () => {
    const token = await tokenFor(adminEmail);
    for (const wrong of [{ sendDay: 'FUNDAY' }, { sendTime: '09:10' }, { sendTime: '24:00' }]) {
      const response = await request(app)
        .put(path())
        .set('Authorization', `Bearer ${token}`)
        .send({ enabled: false, recipients: [], sendDay: 'MONDAY', sendTime: '09:00', ...wrong });
      expect(response.status).toBe(400);
    }
  }, 120_000);

  it('cannot be switched on with nobody to send to', async () => {
    const token = await tokenFor(adminEmail);
    const response = await request(app)
      .put(path())
      .set('Authorization', `Bearer ${token}`)
      .send({ enabled: true, recipients: [], sendDay: 'MONDAY', sendTime: '09:00' });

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
        sendDay: 'THURSDAY',
        sendTime: '18:15',
      });
    expect(saved.status).toBe(204);

    const read = await request(app).get(path()).set('Authorization', `Bearer ${token}`);
    expect(jsonBody(read)).toMatchObject({
      enabled: true,
      recipients: ['owner@clinic.test', 'doctor@clinic.test'],
      sendDay: 'THURSDAY',
      sendTime: '18:15',
    });
    // The next Thursday at 18:15 in Kolkata, and never sooner: switching it on sends nothing.
    const next = jsonBody<{ nextSend: { at: string } }>(read).nextSend.at;
    expect(new Date(next).getTime()).toBeGreaterThan(Date.now());
    expect(new Date(next).getUTCDay()).toBe(4);
    expect(next).toMatch(/T12:45:00\.000Z$/);

    const { settings, audit } = await asPlatform(ownerClient(), async (tx) => ({
      settings: (await tx.organisation.findUnique({ where: { id: clinic.organisationId } }))
        ?.settings,
      audit: await tx.auditLog.findFirst({
        where: { action: 'weekly_report.settings.updated', entityId: clinic.organisationId },
        select: { metadata: true },
      }),
    }));
    expect(settings).toMatchObject({ recordings_visible_to_staff: true });
    expect(audit?.metadata).toEqual({
      enabled: true,
      recipients: 2,
      sendDay: 'THURSDAY',
      sendTime: '18:15',
    });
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

describe('the scheduled run', () => {
  // As a clinic is before anybody chooses a day: Monday at 9:00 AM.
  beforeAll(async () => {
    await asPlatform(ownerClient(), (tx) =>
      tx.organisation.update({
        where: { id: clinic.organisationId },
        data: {
          settings: {
            weeklyReport: {
              enabled: true,
              recipients: ['owner@clinic.test', 'doctor@clinic.test'],
              lastSentWeek: null,
            },
          },
        },
      }),
    );
  });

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

    // A server told not to send them sends none, and leaves the week for one that does.
    expect(await sendDueReports(mailer, monday, false)).toEqual({ sent: 0, failed: 0 });
    expect(sent).toHaveLength(0);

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

  it('shows the same appointments, money and calls as the Reports page for the same dates', async () => {
    // Booked in the reported week for a visit after it: in neither. The first version counted it.
    const later = uuidV7();
    await asPlatform(ownerClient(), (tx) =>
      tx.appointment.create({
        data: {
          id: later,
          organisationId: clinic.organisationId,
          patientId: clinic.ids.patients ?? '',
          doctorId: clinic.ids.doctors ?? '',
          serviceId: clinic.ids.services ?? '',
          startAt: new Date('2026-12-30T05:00:00.000Z'),
          endAt: new Date('2026-12-30T05:30:00.000Z'),
          createdAt: new Date('2026-12-16T05:00:00.000Z'),
          status: 'CONFIRMED',
          source: 'VOICE_AGENT',
        },
      }),
    );
    // A cancelled visit in the week: the Reports page lists it, so both count it.
    await asPlatform(ownerClient(), (tx) =>
      tx.appointment.create({
        data: {
          id: uuidV7(),
          organisationId: clinic.organisationId,
          patientId: clinic.ids.patients ?? '',
          doctorId: clinic.ids.doctors ?? '',
          serviceId: clinic.ids.services ?? '',
          startAt: new Date('2026-12-17T05:00:00.000Z'),
          endAt: new Date('2026-12-17T05:30:00.000Z'),
          status: 'CANCELLED',
          source: 'DASHBOARD',
        },
      }),
    );
    await asPlatform(ownerClient(), (tx) =>
      tx.organisation.update({
        where: { id: clinic.organisationId },
        data: {
          settings: {
            weeklyReport: { enabled: true, recipients: ['same@clinic.test'], lastSentWeek: null },
          },
        },
      }),
    );

    const calls = [
      { status: 'COMPLETED', direction: 'INBOUND' },
      { status: 'COMPLETED', direction: 'OUTBOUND' },
      { status: 'MISSED', direction: 'INBOUND' },
    ] as const;
    await asPlatform(ownerClient(), async (tx) => {
      for (const call of calls) {
        const startedAt = new Date('2026-12-18T14:00:00.000Z');
        await tx.call.create({
          data: {
            id: uuidV7(),
            organisationId: clinic.organisationId,
            externalCallId: `weekly-${uuidV7()}`,
            fromE164: '+919900000001',
            toE164: '+919900000002',
            startedAt,
            ...call,
          },
        });
      }
    });

    await sendDueReports(mailer, monday);
    const text = sent.find((email) => email.to.includes('same@clinic.test'))?.text ?? '';
    const token = await tokenFor(ownerEmail);
    const summary: { label: string; value: string }[] = [];
    for (const type of ['appointments', 'calls']) {
      const page = await request(app)
        .get(`/api/v1/reports/${type}?from=2026-12-14&to=2026-12-20`)
        .set('Authorization', `Bearer ${token}`);
      summary.push(...jsonBody<{ summary: typeof summary }>(page).summary);
    }
    const onPage = (label: string): string =>
      summary.find((item) => item.label === label)?.value ?? 'missing';

    expect(onPage('Appointments')).toBe('3');
    expect(onPage('Booked by the AI receptionist')).toBe('1');
    expect(text).toContain(
      `${onPage('Booked by the AI receptionist')} of ${onPage('Appointments')}.`,
    );
    expect(onPage('Amount charged').replace('Rs ', '₹')).toBe('₹1,000');
    expect(text).toContain('₹300 of ₹1,000.');
    expect(onPage('Answered')).toBe('2');
    expect(text).toContain(`Calls answered by AI: ${onPage('Answered')} calls`);
  }, 120_000);

  it('sends nothing before 9:00 AM on Monday', async () => {
    const before = sent.length;
    await asPlatform(ownerClient(), (tx) =>
      tx.organisation.update({
        where: { id: clinic.organisationId },
        data: {
          settings: {
            weeklyReport: {
              enabled: true,
              recipients: ['early@clinic.test'],
              scheduledSince: '2026-12-20T06:00:00.000Z',
              lastSentWeek: null,
            },
          },
        },
      }),
    );

    await sendDueReports(mailer, new Date('2026-12-21T03:00:00.000Z')); // 08:30 in Kolkata

    expect(sent.slice(before).some((email) => email.to.includes('early@clinic.test'))).toBe(false);
  }, 120_000);
});

/**
 * Whole weeks, at the times the scheduler itself says it fires. The run times come from pg-boss,
 * so a schedule that misses 9:00 AM in the clinic's zone fails here.
 */
describe('the schedule, over whole weeks', () => {
  const RECIPIENT = 'schedule@clinic.test';
  /** Every run pg-boss makes in a period. Listing them opens no connection. */
  const runsBetween = (from: string, to: string): readonly Date[] => {
    const scheduler = new PgBoss({ connectionString: 'postgresql://unused:unused@127.0.0.1:1/x' });
    const end = new Date(to);
    const runs: Date[] = [];
    let after = new Date(new Date(from).getTime() - 1);
    for (;;) {
      const [next] = scheduler.previewSchedule(WEEKLY_REPORT_CRON, { from: after, count: 1 });
      if (next === undefined || next >= end) {
        return runs;
      }
      runs.push(next);
      after = next;
    }
  };

  const setClinic = async (
    enabled: boolean,
    timezone = 'Asia/Kolkata',
    schedule: Readonly<Record<string, string>> = {},
  ): Promise<void> => {
    await asPlatform(ownerClient(), (tx) =>
      tx.organisation.update({
        where: { id: clinic.organisationId },
        data: {
          timezone,
          settings: {
            weeklyReport: {
              enabled,
              recipients: [RECIPIENT],
              // Switched on the Sunday before the first Monday these runs cover.
              scheduledSince: '2026-12-20T06:00:00.000Z',
              lastSentWeek: null,
              ...schedule,
            },
          },
        },
      }),
    );
  };

  /** Runs the job at each time and returns when our clinic's email left, and which week it was. */
  const sentDuring = async (
    runs: readonly Date[],
    isDown: (at: Date) => boolean = () => false,
  ): Promise<readonly string[]> => {
    const out: string[] = [];
    for (const at of runs) {
      await sendDueReports(
        {
          configured: true,
          send: (email) => {
            if (isDown(at)) {
              return Promise.reject(new Error('mailbox unavailable'));
            }
            if (email.to.includes(RECIPIENT)) {
              out.push(`${at.toISOString()} ${String(email.attachments?.[0]?.filename)}`);
            }
            return Promise.resolve();
          },
        },
        at,
      );
    }
    return out;
  };

  it('sends at exactly 9:00 AM on each Monday in India, and at no other time', async () => {
    await setClinic(true);

    // Sunday night to Monday noon in Kolkata, some of Wednesday, then the next Monday morning.
    const sent = await sentDuring([
      ...runsBetween('2026-12-20T18:30:00Z', '2026-12-21T06:30:00Z'),
      ...runsBetween('2026-12-23T03:00:00Z', '2026-12-23T04:30:00Z'),
      ...runsBetween('2026-12-28T01:30:00Z', '2026-12-28T05:30:00Z'),
    ]);

    expect(sent).toEqual([
      '2026-12-21T03:30:00.000Z weekly-report-2026-12-14.pdf',
      '2026-12-28T03:30:00.000Z weekly-report-2026-12-21.pdf',
    ]);
  }, 180_000);

  it('sends at 9:00 AM where the offset is three quarters of an hour', async () => {
    await setClinic(true, 'Asia/Kathmandu');

    const sent = await sentDuring(runsBetween('2026-12-21T00:00:00Z', '2026-12-21T06:00:00Z'));

    expect(sent).toEqual(['2026-12-21T03:15:00.000Z weekly-report-2026-12-14.pdf']);
  }, 120_000);

  it('sends on the day and at the time chosen for the clinic, for the last full week', async () => {
    await setClinic(true, 'Asia/Kolkata', { sendDay: 'FRIDAY', sendTime: '18:15' });

    // Around Monday 9:00, which is no longer the time, then Friday evening in Kolkata.
    const sent = await sentDuring([
      ...runsBetween('2026-12-21T03:00:00Z', '2026-12-21T04:15:00Z'),
      ...runsBetween('2026-12-25T12:00:00Z', '2026-12-25T14:00:00Z'),
    ]);

    expect(sent).toEqual(['2026-12-25T12:45:00.000Z weekly-report-2026-12-14.pdf']);
  }, 120_000);

  it('does not send at once when a day already past is chosen', async () => {
    await setClinic(true, 'Asia/Kolkata', {
      sendDay: 'FRIDAY',
      sendTime: '18:15',
      scheduledSince: '2026-12-22T06:00:00.000Z',
    });

    const sent = await sentDuring([
      ...runsBetween('2026-12-22T06:15:00Z', '2026-12-22T07:15:00Z'),
      ...runsBetween('2026-12-25T12:30:00Z', '2026-12-25T13:15:00Z'),
    ]);

    expect(sent).toEqual(['2026-12-25T12:45:00.000Z weekly-report-2026-12-14.pdf']);
  }, 120_000);

  it('tries again after a failed send, and then sends once', async () => {
    await setClinic(true);

    const sent = await sentDuring(
      runsBetween('2026-12-21T03:00:00Z', '2026-12-21T06:00:00Z'),
      (at) => at < new Date('2026-12-21T04:00:00Z'),
    );

    expect(sent).toEqual(['2026-12-21T04:00:00.000Z weekly-report-2026-12-14.pdf']);
  }, 120_000);

  it('sends late, once, when the API was down all Monday', async () => {
    await setClinic(true);

    const sent = await sentDuring(runsBetween('2026-12-22T05:00:00Z', '2026-12-22T08:00:00Z'));

    expect(sent).toEqual(['2026-12-22T05:00:00.000Z weekly-report-2026-12-14.pdf']);
  }, 120_000);

  it('sends nothing while switched off', async () => {
    await setClinic(false);

    const sent = await sentDuring(runsBetween('2026-12-21T03:00:00Z', '2026-12-21T05:00:00Z'));

    expect(sent).toEqual([]);
  }, 120_000);
});
