import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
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
