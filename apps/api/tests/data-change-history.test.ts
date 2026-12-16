import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody } from '../src/test-support/http.js';
import { appUserClient, asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';

/**
 * The change history (D-041, prisma/sql/010_data_change_history.sql).
 *
 * Every insert, update and delete on the application's tables is copied by a trigger into
 * `history.data_changes`, with the values before and after and who made the change. The API's
 * own database login can neither read nor rewrite it.
 */

const PASSWORD = 'correct-horse-battery-staple';
const USER_AGENT = 'change-history-test/1.0';
const app = createApp({ readiness: () => Promise.resolve() });

/** The tables the trigger leaves out on purpose, each with its reason in the SQL file. */
const LEFT_OUT = [
  '_openhours_sql_migrations',
  '_prisma_migrations',
  'audit_logs',
  'call_transcript_turns',
  'refresh_tokens',
  'webhook_events',
];

type Change = {
  readonly id: bigint;
  readonly organisation_id: string | null;
  readonly table_name: string;
  readonly row_id: string | null;
  readonly operation: string;
  readonly changed_fields: string[];
  readonly old_values: Record<string, unknown> | null;
  readonly new_values: Record<string, unknown> | null;
  readonly actor_kind: string;
  readonly actor_user_id: string | null;
  readonly actor_role: string | null;
  readonly request_id: string | null;
  readonly ip_address: string | null;
  readonly user_agent: string | null;
  readonly database_user: string;
};

let clinic: OrganisationGraph;
let ownerId: string;
let ownerEmail: string;

/** Read as the owner, the way a super admin reads it from psql. */
const changesOf = (table: string, rowId: string): Promise<Change[]> =>
  ownerClient().$queryRawUnsafe<Change[]>(
    `SELECT * FROM history.data_changes WHERE table_name = $1 AND row_id = $2 ORDER BY id`,
    table,
    rowId,
  );

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), async (tx) => {
    // Not 'History': clinic names are unique, and visit-charges-history.test.ts uses that one.
    clinic = await createOrganisationGraph(tx, 'ChangeHistory');

    ownerId = uuidV7();
    ownerEmail = `history.owner.${Date.now()}.${ownerId.slice(-6)}@test.invalid`;
    await tx.user.create({
      data: {
        id: ownerId,
        organisationId: clinic.organisationId,
        email: ownerEmail,
        passwordHash,
        fullName: 'History Owner',
        role: 'CLINIC_OWNER',
        status: 'ACTIVE',
      },
    });
  });
}, 60_000);

afterAll(async () => {
  await disconnectAll();
});

const signIn = async (): Promise<string> => {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: ownerEmail, password: PASSWORD });
  expect(response.status).toBe(200);
  return jsonBody<{ accessToken: string }>(response).accessToken;
};

describe('the change history', () => {
  it('records a patient created and edited from the dashboard, with who, where and what', async () => {
    const token = await signIn();

    const created = await request(app)
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .set('User-Agent', USER_AGENT)
      .send({ fullName: 'History Patient', phone: '+919812300771', dateOfBirth: '', notes: '' });
    expect(created.status).toBe(201);
    const patientId = jsonBody<{ patientId: string }>(created).patientId;

    const edited = await request(app)
      .patch(`/api/v1/patients/${patientId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('User-Agent', USER_AGENT)
      .send({ phone: '+919812300772' });
    expect(edited.status).toBe(204);

    const [insert, update, ...rest] = await changesOf('patients', patientId);
    expect(rest).toEqual([]);

    expect(insert).toMatchObject({
      operation: 'INSERT',
      organisation_id: clinic.organisationId,
      changed_fields: [],
      old_values: null,
      actor_kind: 'USER',
      actor_user_id: ownerId,
      actor_role: 'CLINIC_OWNER',
      user_agent: USER_AGENT,
      database_user: 'app_user',
    });
    expect(insert?.new_values).toMatchObject({ full_name: 'History Patient' });

    // Only what changed, before and after.
    expect(update).toMatchObject({
      operation: 'UPDATE',
      changed_fields: ['phone'],
      old_values: { phone: '+919812300771' },
      new_values: { phone: '+919812300772' },
      actor_user_id: ownerId,
      user_agent: USER_AGENT,
    });
    expect(update?.ip_address).not.toBeNull();
    expect(update?.request_id).toBe(edited.headers['x-request-id']);
  }, 60_000);

  it('records a delete with the whole row, and a change outside the API as SYSTEM', async () => {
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
      await tx.clinicFaq.delete({ where: { id: faqId } });
    });

    const changes = await changesOf('clinic_faqs', faqId);
    expect(changes.map((change) => change.operation)).toEqual(['INSERT', 'DELETE']);

    const deleted = changes[1];
    expect(deleted?.old_values).toMatchObject({ question: 'Is there parking?' });
    expect(deleted?.new_values).toBeNull();
    // No request: a script or a hand edit, told apart from the API by the database login.
    expect(deleted?.actor_kind).toBe('SYSTEM');
    expect(deleted?.actor_user_id).toBeNull();
    expect(deleted?.database_user).not.toBe('app_user');
  });

  it('shows that a password changed, never the hash', async () => {
    await asPlatform(ownerClient(), (tx) =>
      tx.user.update({ where: { id: ownerId }, data: { passwordHash: 'not-a-real-hash' } }),
    );

    const update = (await changesOf('users', ownerId)).at(-1);
    expect(update?.changed_fields).toEqual(['password_hash']);
    expect(update?.old_values).toEqual({ password_hash: '<hidden>' });
    expect(update?.new_values).toEqual({ password_hash: '<hidden>' });
  });

  it('does not record an update that only touches updated_at', async () => {
    const patientId = clinic.ids.patients ?? '';
    const before = (await changesOf('patients', patientId)).length;

    await asPlatform(ownerClient(), (tx) =>
      tx.$executeRawUnsafe(`UPDATE patients SET updated_at = now() WHERE id = $1::uuid`, patientId),
    );

    expect(await changesOf('patients', patientId)).toHaveLength(before);
  });
});

describe('the API cannot touch the history', () => {
  it.each([
    ['read', 'SELECT id FROM history.data_changes LIMIT 1'],
    ['change', `UPDATE history.data_changes SET actor_kind = 'SYSTEM'`],
    ['delete', 'DELETE FROM history.data_changes'],
    [
      'add to',
      `INSERT INTO history.data_changes (table_name, operation, actor_kind) VALUES ('patients', 'INSERT', 'SYSTEM')`,
    ],
  ])('may not %s it', async (_label, sql) => {
    await expect(appUserClient().$executeRawUnsafe(sql)).rejects.toThrow(/permission denied/);
  });
});

describe('every table is covered', () => {
  it('has the trigger on every table except the ones left out on purpose', async () => {
    const rows = await ownerClient().$queryRawUnsafe<{ table_name: string }[]>(`
      SELECT c.relname AS table_name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relkind = 'r'
         AND NOT EXISTS (
           SELECT 1 FROM pg_trigger t
            WHERE t.tgrelid = c.oid AND t.tgname = 'record_data_change'
         )
       ORDER BY c.relname
    `);

    expect(rows.map((row) => row.table_name)).toEqual(LEFT_OUT);
  });
});
