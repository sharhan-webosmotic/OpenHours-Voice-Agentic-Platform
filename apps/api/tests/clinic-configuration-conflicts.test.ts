import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody, problemBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import {
  PROFILE_BODY,
  SARVAM_MAPPING_BODY,
  uniquePhone,
  uniqueSuffix,
} from './support/clinic-bodies.js';

/**
 * Saves that collide with something that already exists.
 *
 * Each of these used to fail badly: a rename onto an existing name answered 500, the create
 * refusal named the phone number when the clash was the name, and saving the clinic's own
 * number as the agent number silently deleted the clinic line. The expected answers come from
 * what an operator needs to read, not from what the code happened to say.
 */

const PASSWORD = 'correct-horse-battery-staple';
const app = createApp({ readiness: () => Promise.resolve() });

let token: string;

beforeAll(async () => {
  const email = `conflicts.${uniqueSuffix()}@test.invalid`;
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), (tx) =>
    tx.user.create({
      data: {
        id: uuidV7(),
        organisationId: null,
        email,
        passwordHash,
        fullName: 'Conflicts Super',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      },
    }),
  );

  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: PASSWORD });
  token = jsonBody<{ accessToken: string }>(response).accessToken;
}, 180_000);

afterAll(async () => {
  await disconnectAll();
});

const send = (method: 'post' | 'put' | 'patch' | 'get', path: string, body?: object) =>
  request(app)
    [method](`/api/v1/organisations${path}`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);

const createClinic = async (name: string, clinicPhone = uniquePhone()): Promise<string> => {
  const response = await send('post', '', { name, timezone: 'Asia/Kolkata', clinicPhone });
  expect(response.status).toBe(201);
  return jsonBody<{ organisationId: string }>(response).organisationId;
};

const detail = async (organisationId: string) =>
  jsonBody<{
    organisation: { name: string; clinicPhone: string | null };
    sarvamMapping: { agentPhone: string | null } | null;
    services: readonly { id: string; name: string }[];
  }>(await send('get', `/${organisationId}`));

describe('duplicate names', () => {
  it('refuses a duplicate clinic name with a 409 that names the name, not the phone', async () => {
    const name = `Conflict Clinic ${uniqueSuffix()}`;
    await createClinic(name);

    const response = await send('post', '', {
      name,
      timezone: 'Asia/Kolkata',
      clinicPhone: uniquePhone(),
    });

    expect(response.status).toBe(409);
    expect(problemBody(response).detail).toMatch(/with that name already exists/);
    expect(problemBody(response).detail).not.toMatch(/phone/i);
  });

  it('answers 409, not 500, when a clinic is renamed to another clinic’s name', async () => {
    const taken = `Taken Name ${uniqueSuffix()}`;
    await createClinic(taken);
    const other = await createClinic(`Other Name ${uniqueSuffix()}`);

    const response = await send('patch', `/${other}`, { name: taken.toUpperCase() });

    expect(response.status).toBe(409);
    expect(problemBody(response).detail).toMatch(/with that name already exists/);
    expect((await detail(other)).organisation.name).not.toBe(taken.toUpperCase());
  });

  it('rejects a duplicate name from Clinic profile and leaves the public number unchanged', async () => {
    const taken = `Taken Profile Name ${uniqueSuffix()}`;
    await createClinic(taken);
    const currentName = `Current Profile Name ${uniqueSuffix()}`;
    const currentNumber = uniquePhone();
    const other = await createClinic(currentName, currentNumber);

    const response = await send('put', `/${other}/profile`, {
      ...PROFILE_BODY,
      name: taken.toUpperCase(),
      contactPhone: uniquePhone(),
    });

    expect(response.status).toBe(409);
    expect(problemBody(response).detail).toMatch(/with that name already exists/);
    expect((await detail(other)).organisation).toMatchObject({
      name: currentName,
      clinicPhone: currentNumber,
    });
  });

  it('answers 409, not 500, when a service is renamed to a sibling’s name', async () => {
    const organisationId = await createClinic(`Service Clash ${uniqueSuffix()}`);
    const service = { durationMinutes: 30, priceMinor: 50_000, active: true };

    expect(
      (await send('post', `/${organisationId}/services`, { ...service, name: 'Cleaning' })).status,
    ).toBe(201);
    const filling = await send('post', `/${organisationId}/services`, {
      ...service,
      name: 'Filling',
    });
    const { serviceId } = jsonBody<{ serviceId: string }>(filling);

    const response = await send('patch', `/${organisationId}/services/${serviceId}`, {
      name: 'Cleaning',
    });

    expect(response.status).toBe(409);
    expect(problemBody(response).detail).toBe(
      'A service with that name already exists at this clinic.',
    );
    expect((await detail(organisationId)).services.map((row) => row.name).sort()).toEqual([
      'Cleaning',
      'Filling',
    ]);
  });
});

describe('one live service per visit rule (client requirements, 2026-12-10)', () => {
  const consultation = { durationMinutes: 30, priceMinor: 600_000, active: true };
  const visitRuleClash =
    'Another active service already has this visit rule. Change or deactivate that one first.';

  const rules = async (organisationId: string) =>
    jsonBody<{
      services: readonly {
        name: string;
        visitRule: string | null;
        followUpWithinMonths: number | null;
        advanceMinor: number | null;
      }[];
    }>(await send('get', `/${organisationId}`)).services.map(
      // Only what the rule is about: a service carries many more fields than these.
      ({ name, visitRule, followUpWithinMonths, advanceMinor }) => ({
        name,
        visitRule,
        followUpWithinMonths,
        advanceMinor,
      }),
    );

  it('refuses a second active first visit with a 409 that names the rule', async () => {
    const organisationId = await createClinic(`Rule Clash ${uniqueSuffix()}`);
    const first = await send('post', `/${organisationId}/services`, {
      ...consultation,
      name: 'First visit',
      visitRule: 'FIRST_VISIT',
      advanceMinor: 60_000,
    });
    expect(first.status).toBe(201);

    const second = await send('post', `/${organisationId}/services`, {
      ...consultation,
      name: 'New patient visit',
      visitRule: 'FIRST_VISIT',
    });

    expect(second.status).toBe(409);
    expect(problemBody(second).detail).toBe(visitRuleClash);
    expect(await rules(organisationId)).toEqual([
      {
        name: 'First visit',
        visitRule: 'FIRST_VISIT',
        followUpWithinMonths: null,
        advanceMinor: 60_000,
      },
    ]);
  });

  it('allows follow-ups with different gaps, and refuses two with the same gap', async () => {
    const organisationId = await createClinic(`Follow-up Tiers ${uniqueSuffix()}`);
    const tier = (name: string, followUpWithinMonths: number | null) =>
      send('post', `/${organisationId}/services`, {
        ...consultation,
        name,
        visitRule: 'FOLLOW_UP',
        followUpWithinMonths,
      });

    expect((await tier('Follow-up within 1.5 years', 18)).status).toBe(201);
    expect((await tier('Follow-up within 4 years', 48)).status).toBe(201);
    expect((await tier('Follow-up after 4 years', null)).status).toBe(201);

    const clash = await tier('Another 1.5 year follow-up', 18);
    expect(clash.status).toBe(409);
    expect(problemBody(clash).detail).toBe(visitRuleClash);
  });

  it('lets an inactive service repeat a rule, so a price can be changed by replacing it', async () => {
    const organisationId = await createClinic(`Rule Replace ${uniqueSuffix()}`);
    expect(
      (
        await send('post', `/${organisationId}/services`, {
          ...consultation,
          name: 'Old first visit',
          active: false,
          visitRule: 'FIRST_VISIT',
        })
      ).status,
    ).toBe(201);

    const current = await send('post', `/${organisationId}/services`, {
      ...consultation,
      name: 'First visit',
      visitRule: 'FIRST_VISIT',
    });

    expect(current.status).toBe(201);
  });

  it('clears the gap when a follow-up is changed into another rule', async () => {
    const organisationId = await createClinic(`Rule Change ${uniqueSuffix()}`);
    const created = await send('post', `/${organisationId}/services`, {
      ...consultation,
      name: 'Follow-up',
      visitRule: 'FOLLOW_UP',
      followUpWithinMonths: 18,
    });
    const { serviceId } = jsonBody<{ serviceId: string }>(created);

    const changed = await send('patch', `/${organisationId}/services/${serviceId}`, {
      visitRule: 'FIRST_VISIT',
    });

    expect(changed.status).toBe(204);
    expect(await rules(organisationId)).toEqual([
      expect.objectContaining({ visitRule: 'FIRST_VISIT', followUpWithinMonths: null }),
    ]);
  });
});

describe("the agent number and the clinic's own line", () => {
  it('refuses an agent number equal to the clinic line, and keeps the clinic line', async () => {
    const clinicPhone = uniquePhone();
    const organisationId = await createClinic(`Same Number ${uniqueSuffix()}`, clinicPhone);

    const response = await send('put', `/${organisationId}/sarvam-mapping`, {
      mapping: { ...SARVAM_MAPPING_BODY, agentPhone: clinicPhone },
    });

    expect(response.status).toBe(409);
    expect(problemBody(response).detail).toMatch(/must be different/);

    const after = await detail(organisationId);
    expect(after.organisation.clinicPhone).toBe(clinicPhone);
    expect(after.sarvamMapping?.agentPhone).toBeNull();
  });

  it('refuses the same number for both in one save', async () => {
    const organisationId = await createClinic(`Both At Once ${uniqueSuffix()}`);
    const number = uniquePhone();

    const response = await send('put', `/${organisationId}/sarvam-mapping`, {
      mapping: { ...SARVAM_MAPPING_BODY, agentPhone: number, clinicPhone: number },
    });

    expect(response.status).toBe(409);
  });

  it('refuses a clinic line equal to the existing agent number, from either form', async () => {
    const organisationId = await createClinic(`Reverse Number ${uniqueSuffix()}`);
    const agentPhone = uniquePhone();

    expect(
      (
        await send('put', `/${organisationId}/sarvam-mapping`, {
          mapping: { ...SARVAM_MAPPING_BODY, agentPhone },
        })
      ).status,
    ).toBe(200);

    const fromMapping = await send('put', `/${organisationId}/sarvam-mapping`, {
      mapping: { ...SARVAM_MAPPING_BODY, clinicPhone: agentPhone },
    });
    const fromProfile = await send('put', `/${organisationId}/profile`, {
      ...PROFILE_BODY,
      contactPhone: agentPhone,
    });

    expect(fromMapping.status).toBe(409);
    expect(fromProfile.status).toBe(409);
    expect((await detail(organisationId)).sarvamMapping?.agentPhone).toBe(agentPhone);
  });
});
