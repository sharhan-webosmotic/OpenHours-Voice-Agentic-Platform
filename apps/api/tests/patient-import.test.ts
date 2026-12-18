import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { PATIENT_IMPORT_MAX_ROWS } from '@clinicai/shared';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { importPatients, patientWorkbook } from './support/import-requests.js';

/**
 * Importing patients from Excel (D-030) against a real database: the dry run writes nothing,
 * the import creates through the same path as the form, and duplicates are skipped by name
 * and phone together. All data is synthetic.
 */

const PASSWORD = 'correct-horse-battery-staple';
const app = createApp({ readiness: () => Promise.resolve() });

let clinic: OrganisationGraph;
let other: OrganisationGraph;
const emails = new Map<string, string>();

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'Import Clinic');
    other = await createOrganisationGraph(tx, 'Import Other');

    const users = [
      ['owner', 'CLINIC_OWNER', clinic.organisationId],
      ['doctor', 'DOCTOR', clinic.organisationId],
      ['other-owner', 'CLINIC_OWNER', other.organisationId],
    ] as const;

    for (const [label, role, organisationId] of users) {
      const id = uuidV7();
      const email = `import.${label}.${id.slice(-8)}@test.invalid`;
      await tx.user.create({
        data: {
          id,
          organisationId,
          email,
          passwordHash,
          fullName: `Import ${label}`,
          role,
          status: 'ACTIVE',
        },
      });
      emails.set(label, email);
    }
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

type Summary = {
  readonly dryRun: boolean;
  readonly totalRows: number;
  readonly toCreate: number;
  readonly created: number;
  readonly skipped: readonly { row: number; reason: string }[];
  readonly invalid: readonly { row: number; errors: readonly { field: string }[] }[];
};

const countNamed = (prefix: string) =>
  asPlatform(ownerClient(), (tx) =>
    tx.patient.count({
      where: { organisationId: clinic.organisationId, fullName: { startsWith: prefix } },
    }),
  );

describe('importing patients', () => {
  it('checks a file on a dry run and writes nothing', async () => {
    const response = await importPatients(
      app,
      await tokenFor('owner'),
      await patientWorkbook([
        ['Dry Synthetic One', '9811100001'],
        ['Dry Synthetic Two', '9811100002'],
      ]),
    );

    expect(response.status).toBe(200);
    expect(jsonBody<Summary>(response)).toMatchObject({ dryRun: true, toCreate: 2, created: 0 });
    expect(await countNamed('Dry Synthetic')).toBe(0);
  }, 120_000);

  it('creates the patients, skips a repeat within the file, and keeps a relative on the same phone', async () => {
    const response = await importPatients(
      app,
      await tokenFor('owner'),
      await patientWorkbook([
        ['Family Synthetic Asha', '9811100010'],
        ['family synthetic  asha', '+91 98111 00010'],
        ['Family Synthetic Ravi', '9811100010'],
        ['', 'not a number'],
      ]),
      false,
    );

    expect(response.status).toBe(201);
    const summary = jsonBody<Summary>(response);
    expect(summary).toMatchObject({ dryRun: false, totalRows: 4, created: 2 });
    expect(summary.skipped).toEqual([{ row: 3, reason: 'DUPLICATE_IN_FILE' }]);
    expect(summary.invalid.map((row) => row.row)).toEqual([5]);
    expect(await countNamed('Family Synthetic')).toBe(2);
  }, 120_000);

  it('skips a patient already registered on a second import of the same file', async () => {
    const token = await tokenFor('owner');
    const file = await patientWorkbook([['Again Synthetic', '9811100020']]);

    expect(jsonBody<Summary>(await importPatients(app, token, file, false)).created).toBe(1);
    const second = jsonBody<Summary>(await importPatients(app, token, file, false));

    expect(second).toMatchObject({
      created: 0,
      skipped: [{ row: 2, reason: 'ALREADY_REGISTERED' }],
    });
    expect(await countNamed('Again Synthetic')).toBe(1);
  }, 120_000);

  it('does not count another clinic’s patient as a duplicate', async () => {
    const file = await patientWorkbook([['Shared Synthetic', '9811100030']]);
    await importPatients(app, await tokenFor('other-owner'), file, false);

    const response = await importPatients(app, await tokenFor('owner'), file, false);

    expect(jsonBody<Summary>(response)).toMatchObject({ created: 1, skipped: [] });
  }, 120_000);

  it('audits the import with counts and no patient value', async () => {
    await importPatients(
      app,
      await tokenFor('owner'),
      await patientWorkbook([['Audit Synthetic Import', '9811100040']]),
      false,
    );

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { organisationId: clinic.organisationId, action: 'patient.imported' },
        orderBy: { createdAt: 'desc' },
        select: { metadata: true },
      }),
    );
    expect(audited?.metadata).toMatchObject({ dryRun: false, createdCount: 1 });
    expect(JSON.stringify(audited?.metadata)).not.toContain('Audit Synthetic Import');
    expect(JSON.stringify(audited?.metadata)).not.toContain('9811100040');
  }, 120_000);

  it('imports a full file of 1,000 patients in one transaction (2026-12-18)', async () => {
    // A full file once ran 5,002 ms against the 5-second default and was rolled back whole.
    // The import now has its own limit, and reads the clinic's date once, not once per row.
    const rows = Array.from(
      { length: PATIENT_IMPORT_MAX_ROWS },
      (_, i) => [`Bulk Synthetic ${String(i).padStart(4, '0')}`, String(9812000000 + i)] as const,
    );

    const response = await importPatients(
      app,
      await tokenFor('owner'),
      await patientWorkbook(rows),
      false,
    );

    expect(response.status).toBe(201);
    expect(jsonBody<Summary>(response)).toMatchObject({
      totalRows: PATIENT_IMPORT_MAX_ROWS,
      created: PATIENT_IMPORT_MAX_ROWS,
      skipped: [],
      invalid: [],
    });
    expect(await countNamed('Bulk Synthetic')).toBe(PATIENT_IMPORT_MAX_ROWS);
  }, 180_000);

  it('still refuses a patient under 18 with no guardian, and saves none of the file', async () => {
    // The clinic's date is now read once per file: the minor check must still use it.
    const tenYearsAgo = new Date();
    tenYearsAgo.setUTCFullYear(tenYearsAgo.getUTCFullYear() - 10);
    const minor = [
      String(tenYearsAgo.getUTCDate()).padStart(2, '0'),
      String(tenYearsAgo.getUTCMonth() + 1).padStart(2, '0'),
      String(tenYearsAgo.getUTCFullYear()),
    ].join('/');

    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Patients');
    sheet.addRow(['Full name', 'Phone', 'Date of birth']);
    sheet.addRow(['Minor Synthetic Adult', '9811100050', '14/05/1990']);
    sheet.addRow(['Minor Synthetic Child', '9811100051', minor]);
    const file = Buffer.from(await book.xlsx.writeBuffer());

    const response = await importPatients(app, await tokenFor('owner'), file, false);

    expect(response.status).toBe(400);
    expect(await countNamed('Minor Synthetic')).toBe(0);
  }, 120_000);
});

describe('who may import', () => {
  it('refuses a role that may not write patients', async () => {
    const response = await importPatients(
      app,
      await tokenFor('doctor'),
      await patientWorkbook([['Doctor Synthetic', '9811100050']]),
    );
    expect(response.status).toBe(403);
  });

  it('refuses a file that is not a workbook', async () => {
    const response = await importPatients(
      app,
      await tokenFor('owner'),
      Buffer.from('name,phone\nSomeone,9811100060\n'),
    );
    expect(response.status).toBe(400);
  });

  it('hands the template to the owner', async () => {
    const response = await request(app)
      .get('/api/v1/patients/import-template')
      .set('Authorization', `Bearer ${await tokenFor('owner')}`);

    expect(response.status).toBe(200);
    expect(jsonBody<{ fileName: string }>(response).fileName).toBe('patient-import-template.xlsx');
  });
});
