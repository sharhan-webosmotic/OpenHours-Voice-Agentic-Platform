import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';

/**
 * Reports (D-029) against a real database: the clinic owner only, one clinic's rows only, the
 * first-visit rule over the patient's whole history, the PDF, and the audit row.
 */

const PASSWORD = 'correct-horse-battery-staple';
const app = createApp({ readiness: () => Promise.resolve() });

let clinic: OrganisationGraph;
let other: OrganisationGraph;
const emails = new Map<string, string>();
/** A patient with three bookings: a cancelled one, then the first visit, then a follow-up. */
let historyPatientId = '';
/** The report has no id column, so rows are told apart by these synthetic names. */
const HISTORY_PATIENT = 'Synthetic History Patient';
const OTHER_CLINIC_PATIENT = 'Synthetic Other Clinic Patient';

const day = (offset: number): string => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'Reports Clinic');
    other = await createOrganisationGraph(tx, 'Reports Other');

    const users = [
      ['owner', 'CLINIC_OWNER', clinic.organisationId],
      ['manager', 'CLINIC_MANAGER', clinic.organisationId],
      ['staff', 'STAFF', clinic.organisationId],
      ['admin', 'SUPER_ADMIN', null],
    ] as const;

    for (const [label, role, organisationId] of users) {
      const id = uuidV7();
      const email = `reports.${label}.${id.slice(-8)}@test.invalid`;
      await tx.user.create({
        data: {
          id,
          organisationId,
          email,
          passwordHash,
          fullName: `Reports ${label}`,
          role,
          status: 'ACTIVE',
        },
      });
      emails.set(label, email);
    }

    historyPatientId = uuidV7();
    await tx.patient.create({
      data: {
        id: historyPatientId,
        organisationId: clinic.organisationId,
        fullName: HISTORY_PATIENT,
        phone: '+919811100001',
      },
    });
    await tx.patient.create({
      data: {
        id: uuidV7(),
        organisationId: other.organisationId,
        fullName: OTHER_CLINIC_PATIENT,
        phone: '+919811100002',
      },
    });

    // Midday UTC on days well apart, so no booking overlaps the fixture's own.
    const book = (
      offset: number,
      status: 'CANCELLED' | 'COMPLETED' | 'CONFIRMED',
      source: 'DASHBOARD' | 'VOICE_AGENT' = 'DASHBOARD',
    ) => {
      const start = new Date(`${day(offset)}T06:30:00.000Z`);
      return tx.appointment.create({
        data: {
          id: uuidV7(),
          organisationId: clinic.organisationId,
          patientId: historyPatientId,
          doctorId: clinic.ids.doctors ?? '',
          startAt: start,
          endAt: new Date(start.getTime() + 15 * 60_000),
          status,
          source,
          ...(status === 'CANCELLED' ? { cancelledAt: new Date() } : {}),
        },
      });
    };
    await book(-20, 'CANCELLED');
    await book(-10, 'COMPLETED');
    await book(-5, 'CONFIRMED', 'VOICE_AGENT');
  });
}, 180_000);

afterAll(async () => {
  await disconnectAll();
});

const tokenFor = async (label: string): Promise<string> => {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: emails.get(label), password: PASSWORD });
  expect(response.status).toBe(200);
  return jsonBody<{ accessToken: string }>(response).accessToken;
};

type Document = {
  readonly title: string;
  readonly rows: readonly Record<string, string>[];
  readonly rowIds?: readonly string[];
  readonly summary: readonly { label: string; value: string }[];
  readonly truncated: boolean;
};

const report = async (token: string, type: string, from = day(-30), to = day(1)) =>
  request(app)
    .get(`/api/v1/reports/${type}?from=${from}&to=${to}`)
    .set('Authorization', `Bearer ${token}`);

describe('the reports', () => {
  it('marks a patient’s earliest booking that was not cancelled as their first visit', async () => {
    const response = await report(await tokenFor('owner'), 'appointments');

    expect(response.status).toBe(200);
    const rows = jsonBody<Document>(response).rows.filter(
      (row) => row.patient === 'Synthetic History Patient',
    );
    // Newest first, so the history reads from the follow-up back to the cancelled booking.
    expect(rows.map((row) => [row.status, row.visitType])).toEqual([
      ['Confirmed', 'Follow-up'],
      ['Visited', 'First visit'],
      ['Cancelled', 'First visit'],
    ]);
  }, 120_000);

  it('lists appointments and patients newest first, as every history in the app does', async () => {
    const token = await tokenFor('owner');
    const appointments = jsonBody<Document>(await report(token, 'appointments'));
    const starts = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findMany({
        where: { id: { in: [...(appointments.rowIds ?? [])] } },
        select: { id: true, startAt: true },
      }),
    );
    const startOf = new Map(starts.map((row) => [row.id, row.startAt.getTime()]));
    const inReportOrder = (appointments.rowIds ?? []).map((id) => startOf.get(id) ?? 0);

    expect(inReportOrder.length).toBeGreaterThan(1);
    expect(inReportOrder).toEqual([...inReportOrder].sort((a, b) => b - a));

    const patients = jsonBody<Document>(await report(token, 'patients'));
    const registered = await asPlatform(ownerClient(), (tx) =>
      tx.patient.findMany({
        where: { organisationId: clinic.organisationId, deletedAt: null },
        select: { fullName: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );

    expect(patients.rows.map((row) => row.name)).toEqual(registered.map((row) => row.fullName));
  }, 120_000);

  it('gives each appointment row its appointment id, and nothing else, to link it by', async () => {
    const response = await report(await tokenFor('owner'), 'appointments');
    const body = jsonBody<Document>(response);

    expect(body.rowIds).toHaveLength(body.rows.length);
    const ids = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findMany({
        where: { organisationId: clinic.organisationId },
        select: { id: true },
      }),
    );
    // Every id is one of this clinic's appointments: never another clinic's.
    const clinicIds = new Set(ids.map((row) => row.id));
    expect(body.rowIds?.length).toBeGreaterThanOrEqual(3);
    expect(body.rowIds?.filter((id) => !clinicIds.has(id))).toEqual([]);
    // The rows carry no link of their own: the id is the only thing a link is built from.
    expect(JSON.stringify(body.rows)).not.toMatch(/https?:|appointments\?open/);
  }, 120_000);

  it('gives no row ids to a report that is not about appointments', async () => {
    const response = await report(await tokenFor('owner'), 'patients');
    expect(jsonBody<Document>(response).rowIds).toBeUndefined();
  }, 120_000);

  it('lists the patients registered in the period with their visit history', async () => {
    const response = await report(await tokenFor('owner'), 'patients');

    expect(response.status).toBe(200);
    const row = jsonBody<Document>(response).rows.find(
      (candidate) => candidate.name === HISTORY_PATIENT,
    );
    expect(row).toMatchObject({ phone: '+91 98111 00001', bookings: '2', visits: '1' });
  }, 120_000);

  it('reads calls for the period', async () => {
    const response = await report(await tokenFor('owner'), 'calls');
    expect(response.status).toBe(200);
    expect(jsonBody<Document>(response).title).toBe('Call logs report');
  }, 120_000);

  it('never includes another clinic’s rows', async () => {
    const response = await report(await tokenFor('owner'), 'patients');
    const names = jsonBody<Document>(response).rows.map((row) => row.name);
    expect(names).toContain(HISTORY_PATIENT);
    expect(names).not.toContain(OTHER_CLINIC_PATIENT);
  }, 120_000);

  it('returns the PDF itself when no storage is configured, and audits the export', async () => {
    const response = await request(app)
      .get(`/api/v1/reports/appointments/pdf?from=${day(-30)}&to=${day(1)}`)
      .set('Authorization', `Bearer ${await tokenFor('owner')}`);

    expect(response.status).toBe(200);
    const body = jsonBody<{ delivery: string; fileName: string; contentBase64: string }>(response);
    expect(body.delivery).toBe('inline');
    expect(body.fileName).toBe(`appointments-report-${day(-30)}-to-${day(1)}.pdf`);
    expect(Buffer.from(body.contentBase64, 'base64').subarray(0, 5).toString('latin1')).toBe(
      '%PDF-',
    );
    // Each appointment row links to that appointment in the dashboard, by its id alone.
    const links = [
      ...Buffer.from(body.contentBase64, 'base64')
        .toString('latin1')
        .matchAll(/\/URI \(([^)]*)\)/g),
    ].map((match) => match[1] ?? '');
    expect(links.length).toBeGreaterThanOrEqual(3);
    for (const link of links) {
      expect(link).toMatch(/^https?:\/\/[^/]+\/appointments\?open=[0-9a-f-]{36}$/);
    }

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { organisationId: clinic.organisationId, action: 'report.exported' },
        orderBy: { createdAt: 'desc' },
        select: { metadata: true },
      }),
    );
    expect(audited?.metadata).toMatchObject({ reportType: 'appointments', format: 'pdf' });
    expect(JSON.stringify(audited?.metadata)).not.toContain('Synthetic History Patient');
  }, 120_000);

  it('holds only the appointments booked by whoever was asked for, and says so', async () => {
    const token = await tokenFor('owner');
    const read = async (bookedBy: string) =>
      jsonBody<Document>(
        await request(app)
          .get(`/api/v1/reports/appointments?from=${day(-30)}&to=${day(1)}${bookedBy}`)
          .set('Authorization', `Bearer ${token}`),
      );
    const [everyone, agent, desk] = await Promise.all([
      read(''),
      read('&bookedBy=VOICE_AGENT'),
      read('&bookedBy=DASHBOARD'),
    ]);
    const bookers = (document: Document) => [...new Set(document.rows.map((row) => row.bookedBy))];

    expect(everyone.title).toBe('Appointments report');
    expect(agent.title).toBe('Appointments booked by the AI receptionist');
    expect(bookers(agent)).toEqual(['AI receptionist']);
    expect(desk.title).toBe('Appointments booked by the clinic desk');
    expect(bookers(desk)).toEqual(['Clinic desk']);
    expect(agent.rows.length + desk.rows.length).toBe(everyone.rows.length);
    // The figures are the filtered rows' own, not the whole period's.
    expect(agent.summary.find((item) => item.label === 'Appointments')?.value).toBe(
      String(agent.rows.length),
    );
    // Still a follow-up: the visit before it is counted although this report does not hold it.
    expect(agent.rows.find((row) => row.patient === HISTORY_PATIENT)?.visitType).toBe('Follow-up');
  }, 120_000);

  it('names a filtered file for its filter, and audits which it was', async () => {
    const response = await request(app)
      .get(`/api/v1/reports/appointments/xlsx?from=${day(-30)}&to=${day(1)}&bookedBy=VOICE_AGENT`)
      .set('Authorization', `Bearer ${await tokenFor('owner')}`);

    expect(response.status).toBe(200);
    const body = jsonBody<{ fileName: string; contentBase64: string }>(response);
    expect(body.fileName).toBe(`appointments-report-ai-receptionist-${day(-30)}-to-${day(1)}.xlsx`);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(new Uint8Array(Buffer.from(body.contentBase64, 'base64')).buffer);
    expect(workbook.getWorksheet('Report')?.getCell(1, 1).value).toContain(
      'Appointments booked by the AI receptionist',
    );

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { organisationId: clinic.organisationId, action: 'report.exported' },
        orderBy: { createdAt: 'desc' },
        select: { metadata: true },
      }),
    );
    expect(audited?.metadata).toMatchObject({ bookedBy: 'VOICE_AGENT', format: 'xlsx' });
  }, 120_000);

  it('returns the Excel workbook, one value per column, and audits the export', async () => {
    const response = await request(app)
      .get(`/api/v1/reports/patients/xlsx?from=${day(-30)}&to=${day(1)}`)
      .set('Authorization', `Bearer ${await tokenFor('owner')}`);

    expect(response.status).toBe(200);
    const body = jsonBody<{ delivery: string; fileName: string; contentBase64: string }>(response);
    expect(body.delivery).toBe('inline');
    expect(body.fileName).toBe(`patients-report-${day(-30)}-to-${day(1)}.xlsx`);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(new Uint8Array(Buffer.from(body.contentBase64, 'base64')).buffer);
    const sheet = workbook.getWorksheet('Report');
    const values: unknown[] = [];
    sheet?.eachRow((row) => {
      values.push(row.getCell(1).value, row.getCell(2).value);
    });
    // The name and the phone the preview shares one cell between are two columns here.
    expect(values).toContain(HISTORY_PATIENT);
    expect(values).toContain('+91 98111 00001');
    expect(values).not.toContain(OTHER_CLINIC_PATIENT);

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { organisationId: clinic.organisationId, action: 'report.exported' },
        orderBy: { createdAt: 'desc' },
        select: { metadata: true },
      }),
    );
    expect(audited?.metadata).toMatchObject({ reportType: 'patients', format: 'xlsx' });
    expect(JSON.stringify(audited?.metadata)).not.toContain(HISTORY_PATIENT);
  }, 120_000);
});

describe('who may read a report', () => {
  it.each(['manager', 'staff', 'admin'])('refuses %s: reports are the owner’s', async (label) => {
    expect((await report(await tokenFor(label), 'patients')).status).toBe(403);
  });

  it('refuses a range that ends before it starts, or runs past a year', async () => {
    const token = await tokenFor('owner');
    expect((await report(token, 'patients', day(0), day(-1))).status).toBe(400);
    expect((await report(token, 'patients', day(-400), day(0))).status).toBe(400);
  });

  it('refuses a booker it does not know, and one for a report nobody books', async () => {
    const token = await tokenFor('owner');
    const ask = (path: string) =>
      request(app)
        .get(`/api/v1/reports/${path}&from=${day(-30)}&to=${day(1)}`)
        .set('Authorization', `Bearer ${token}`);

    expect((await ask('appointments?bookedBy=SOMEBODY')).status).toBe(400);
    expect((await ask('calls?bookedBy=VOICE_AGENT')).status).toBe(400);
    expect((await ask('patients/pdf?bookedBy=DASHBOARD')).status).toBe(400);
  });

  it('refuses a report type that does not exist', async () => {
    expect((await report(await tokenFor('owner'), 'prescriptions')).status).toBe(400);
  });
});
