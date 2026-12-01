import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody, problemBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { PDF_BYTES, stored } from './support/storage-stub.js';
import { addReport, uploadReport } from './support/report-requests.js';

/**
 * A patient's previous medical reports (D-028): uploaded and read exactly as a prescription
 * file is (D-024), by any clinic role, a Doctor only for their own patients.
 */

// No S3 server in this suite: storage is stubbed, and the real client has its own test.
vi.mock(import('../src/storage/object-storage.js'), async (importOriginal) => {
  const { storageStub } = await import('./support/storage-stub.js');
  return { ...(await importOriginal()), createObjectStorage: () => storageStub };
});

const PASSWORD = 'correct-horse-battery-staple';
const app = createApp({ readiness: () => Promise.resolve() });

let clinic: OrganisationGraph;
let other: OrganisationGraph;
const emails = new Map<string, string>();

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'Reports');
    other = await createOrganisationGraph(tx, 'ReportsOther');

    const users = [
      ['owner', 'CLINIC_OWNER', clinic.organisationId],
      ['staff', 'STAFF', clinic.organisationId],
      ['own-doctor', 'DOCTOR', clinic.organisationId],
      ['other-doctor', 'DOCTOR', clinic.organisationId],
      ['admin', 'SUPER_ADMIN', null],
      ['other-owner', 'CLINIC_OWNER', other.organisationId],
    ] as const;

    const ids = new Map<string, string>();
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
      ids.set(label, id);
    }

    // The fixture's doctor has an appointment with the fixture's patient: that one is "own".
    await tx.doctor.update({
      where: { id: clinic.ids.doctors ?? '' },
      data: { userId: ids.get('own-doctor') ?? null },
    });
    // A second doctor in the same clinic, who has never seen that patient.
    await tx.doctor.create({
      data: {
        id: uuidV7(),
        organisationId: clinic.organisationId,
        fullName: 'Doctor Stranger',
        userId: ids.get('other-doctor') ?? null,
      },
    });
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

const patientId = (): string => clinic.ids.patients ?? '';

const list = async (token: string, id = patientId()) =>
  request(app).get(`/api/v1/patients/${id}/reports`).set('Authorization', `Bearer ${token}`);

const fileUrl = async (token: string, reportId: string) =>
  request(app)
    .get(`/api/v1/patient-reports/${reportId}/file-url`)
    .set('Authorization', `Bearer ${token}`);

describe('uploading a previous report', () => {
  it('stores a photo for the patient, under a key that names no one, and audits it', async () => {
    const token = await tokenFor('staff');

    const response = await uploadReport(app, token, patientId());

    expect(response.status).toBe(201);
    const { reportId } = jsonBody<{ reportId: string }>(response);
    expect(stored.at(-1)).toEqual({
      key: `patient-reports/${clinic.organisationId}/${reportId}`,
      contentType: 'image/jpeg',
      size: expect.any(Number) as number,
    });

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'patient_report.uploaded', entityId: reportId },
        select: { metadata: true },
      }),
    );
    expect(audited?.metadata).toMatchObject({ contentType: 'image/jpeg' });
    expect(JSON.stringify(audited?.metadata)).not.toContain('patient-reports/');
  }, 120_000);

  it('takes a PDF too, and lists both newest first with who added them', async () => {
    const token = await tokenFor('owner');
    const first = await addReport(app, token, patientId());
    const pdf = await request(app)
      .post(`/api/v1/patients/${patientId()}/reports`)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/pdf')
      .send(PDF_BYTES);
    expect(pdf.status).toBe(201);
    const second = jsonBody<{ reportId: string }>(pdf).reportId;

    const response = await list(token);

    expect(response.status).toBe(200);
    const items = jsonBody<{
      items: { id: string; contentType: string; uploadedBy: string | null; sizeBytes: number }[];
    }>(response).items;
    const ids = items.map((item) => item.id);
    expect(ids.indexOf(second)).toBeLessThan(ids.indexOf(first));
    expect(items.find((item) => item.id === second)).toMatchObject({
      contentType: 'application/pdf',
      uploadedBy: 'Reports owner',
      sizeBytes: PDF_BYTES.length,
    });
  }, 120_000);

  it('refuses a file that only claims to be a photo', async () => {
    const response = await request(app)
      .post(`/api/v1/patients/${patientId()}/reports`)
      .set('Authorization', `Bearer ${await tokenFor('owner')}`)
      .set('Content-Type', 'image/jpeg')
      .send(Buffer.from('<html>not a photo</html>'));

    expect(response.status).toBe(400);
    expect(problemBody(response).detail).toBe('A report must be a photo (JPEG or PNG) or a PDF.');
  });

  it('refuses a type it does not take before reading it', async () => {
    const response = await request(app)
      .post(`/api/v1/patients/${patientId()}/reports`)
      .set('Authorization', `Bearer ${await tokenFor('owner')}`)
      .set('Content-Type', 'text/plain')
      .send('a note');

    expect(response.status).toBe(400);
  });

  it('answers 404 for a patient that does not exist', async () => {
    const response = await uploadReport(app, await tokenFor('owner'), uuidV7());
    expect(response.status).toBe(404);
  });
});

describe('reading a report back', () => {
  it('serves the file as a short-lived signed URL, and audits the access without the key', async () => {
    const token = await tokenFor('staff');
    const reportId = await addReport(app, token, patientId());

    const response = await fileUrl(token, reportId);

    expect(response.status).toBe(200);
    expect(jsonBody<{ url: string }>(response).url).toContain(reportId);

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'patient_report.file_accessed', entityId: reportId },
        select: { metadata: true },
      }),
    );
    expect(audited).not.toBeNull();
    expect(JSON.stringify(audited?.metadata)).not.toContain('patient-reports/');
  }, 120_000);
});

describe('who may reach a patient’s reports', () => {
  it('lets a Doctor upload and read for their own patient', async () => {
    const token = await tokenFor('own-doctor');
    const reportId = await addReport(app, token, patientId());

    expect((await list(token)).status).toBe(200);
    expect((await fileUrl(token, reportId)).status).toBe(200);
  }, 120_000);

  it('answers a Doctor 404 for a patient they have never seen, never 403', async () => {
    const token = await tokenFor('other-doctor');
    const reportId = await addReport(app, await tokenFor('owner'), patientId());

    expect((await uploadReport(app, token, patientId())).status).toBe(404);
    expect((await list(token)).status).toBe(404);
    expect((await fileUrl(token, reportId)).status).toBe(404);
  }, 120_000);

  it('refuses a platform role outright', async () => {
    const token = await tokenFor('admin');
    expect((await uploadReport(app, token, patientId())).status).toBe(403);
    expect((await list(token)).status).toBe(403);
  });

  it('answers another clinic as if the patient and the report did not exist', async () => {
    const reportId = await addReport(app, await tokenFor('owner'), patientId());
    const stranger = await tokenFor('other-owner');

    expect((await uploadReport(app, stranger, patientId())).status).toBe(404);
    expect((await list(stranger)).status).toBe(404);
    expect((await fileUrl(stranger, reportId)).status).toBe(404);
  }, 120_000);
});
