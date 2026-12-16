import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { SARVAM_MAPPING_BODY, uniquePhone, uniqueSuffix } from './support/clinic-bodies.js';

/**
 * The AI receptionist's state, for a clinic made the way a real one is made: through the
 * admin console.
 *
 * WHY THROUGH THE CONSOLE. The first version of this check passed its tests against a fixture
 * with no agent row at all. The console always creates one, switched on and otherwise empty,
 * and for that shape the old check said "Live". So every assertion here starts from
 * `POST /api/v1/organisations` and reads `GET /api/v1/organisations/:id`, the endpoint every
 * screen takes the state from.
 */

const PASSWORD = 'correct-horse-battery-staple';
const app = createApp({ readiness: () => Promise.resolve() });
const base = '/api/v1/organisations';

let token: string;

type AgentStatus = { state: string; missing: readonly string[] };

const as = () => ({
  get: (path: string) => request(app).get(path).set('Authorization', `Bearer ${token}`),
  post: (path: string) => request(app).post(path).set('Authorization', `Bearer ${token}`),
  put: (path: string) => request(app).put(path).set('Authorization', `Bearer ${token}`),
});

const consoleClinic = async (): Promise<string> => {
  const created = await as()
    .post(base)
    .send({
      name: `Agent Status ${uniqueSuffix()}`,
      timezone: 'Asia/Kolkata',
      clinicPhone: uniquePhone(),
    });
  expect(created.status).toBe(201);
  return jsonBody<{ organisationId: string }>(created).organisationId;
};

const statusOf = async (organisationId: string): Promise<AgentStatus> => {
  const response = await as().get(`${base}/${organisationId}`);
  expect(response.status).toBe(200);
  return jsonBody<{ voiceAgent: AgentStatus }>(response).voiceAgent;
};

const map = async (organisationId: string, mapping: Record<string, unknown>) => {
  const response = await as()
    .put(`${base}/${organisationId}/sarvam-mapping`)
    .send({ mapping: { ...SARVAM_MAPPING_BODY, ...mapping } });
  expect(response.status).toBe(200);
};

beforeAll(async () => {
  const email = `agent.status.${uniqueSuffix()}@test.invalid`;

  await asPlatform(ownerClient(), async (tx) =>
    tx.user.create({
      data: {
        id: uuidV7(),
        organisationId: null,
        email,
        passwordHash: await hashPassword(PASSWORD),
        fullName: 'Agent Status Super',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      },
    }),
  );

  const login = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  expect(login.status).toBe(200);
  token = jsonBody<{ accessToken: string }>(login).accessToken;
}, 180_000);

afterAll(async () => {
  await disconnectAll();
});

describe('the AI receptionist state', () => {
  it('is NOT live for a clinic straight out of the console', async () => {
    const organisationId = await consoleClinic();

    // The agent row exists and is switched on: exactly the shape the old check called Live.
    expect(await statusOf(organisationId)).toEqual({
      state: 'NOT_CONFIGURED',
      missing: ['SARVAM_APP', 'SARVAM_DEPLOYMENT', 'AGENT_NUMBER', 'TOOL_SECRET', 'WEBHOOK_SECRET'],
    });
  }, 120_000);

  it('is not live while secrets exist but the agent was never configured', async () => {
    const organisationId = await consoleClinic();

    // The first mapping save mints both secrets, with no app, deployment or number given.
    await map(organisationId, { sarvamAppId: null, sarvamDeploymentId: null, agentPhone: null });

    expect(await statusOf(organisationId)).toEqual({
      state: 'PARTLY_CONFIGURED',
      missing: ['SARVAM_APP', 'SARVAM_DEPLOYMENT', 'AGENT_NUMBER'],
    });
  }, 120_000);

  it('names the one part still missing, then goes live when it is added', async () => {
    const organisationId = await consoleClinic();

    await map(organisationId, { sarvamAppId: `app-${uniqueSuffix()}`, agentPhone: null });
    expect(await statusOf(organisationId)).toEqual({
      state: 'PARTLY_CONFIGURED',
      missing: ['AGENT_NUMBER'],
    });

    await map(organisationId, { sarvamAppId: `app-${uniqueSuffix()}`, agentPhone: uniquePhone() });
    expect(await statusOf(organisationId)).toEqual({ state: 'LIVE', missing: [] });
  }, 120_000);

  it('is not live when fully configured but switched off', async () => {
    const organisationId = await consoleClinic();
    await map(organisationId, { sarvamAppId: `app-${uniqueSuffix()}`, agentPhone: uniquePhone() });

    await asPlatform(ownerClient(), (tx) =>
      tx.voiceAgent.updateMany({ where: { organisationId }, data: { status: 'SUSPENDED' } }),
    );

    expect(await statusOf(organisationId)).toEqual({
      state: 'PARTLY_CONFIGURED',
      missing: ['ACTIVE'],
    });
  }, 120_000);
});

describe('the AI hours sent with the clinic', () => {
  type Window = { daysMask: number; startMinute: number; endMinute: number };
  type Routing = 'RECEPTION' | 'AI_HOURS' | 'ALWAYS_AI';
  type Forwarding = 'NOT_SET' | 'SET_NOT_TESTED' | 'VERIFIED';

  const phone = async (
    organisationId: string,
    options: { revoked?: boolean; callRouting?: Routing } = {},
  ): Promise<string> => {
    const deviceId = uuidV7();
    await asPlatform(ownerClient(), (tx) =>
      tx.device.create({
        data: {
          id: deviceId,
          organisationId,
          label: 'Reception phone',
          tokenHash: `device-token-hash-${uniqueSuffix()}`,
          revokedAt: options.revoked === true ? new Date() : null,
          callRouting: options.callRouting ?? 'AI_HOURS',
        },
      }),
    );
    return deviceId;
  };

  const sim = async (
    organisationId: string,
    deviceId: string,
    slot: number,
    forwardingStatus: Forwarding,
    removed = false,
  ): Promise<string> => {
    const id = uuidV7();
    await asPlatform(ownerClient(), (tx) =>
      tx.deviceSim.create({
        data: {
          id,
          organisationId,
          deviceId,
          slot,
          forwardingStatus,
          verifiedAt: forwardingStatus === 'VERIFIED' ? new Date() : null,
          removedAt: removed ? new Date() : null,
        },
      }),
    );
    return id;
  };

  /** A window of the clinic's AI hours, for every phone unless phones are named. */
  const hours = async (
    organisationId: string,
    window: Window & { enabled?: boolean; phoneIds?: string[]; removedSimIds?: string[] },
  ): Promise<void> => {
    const id = uuidV7();
    await asPlatform(ownerClient(), async (tx) => {
      await tx.clinicAiHours.create({
        data: {
          id,
          organisationId,
          daysMask: window.daysMask,
          startMinute: window.startMinute,
          endMinute: window.endMinute,
          enabled: window.enabled ?? true,
          allPhones: window.phoneIds === undefined,
        },
      });
      for (const deviceId of window.phoneIds ?? []) {
        await tx.clinicAiHoursPhone.create({
          data: { id: uuidV7(), organisationId, clinicAiHoursId: id, deviceId },
        });
      }
      for (const deviceSimId of window.removedSimIds ?? []) {
        await tx.clinicAiHoursSimExclusion.create({
          data: { id: uuidV7(), organisationId, clinicAiHoursId: id, deviceSimId },
        });
      }
    });
  };

  const aiHoursOf = async (organisationId: string): Promise<Window[]> => {
    const response = await as().get(`${base}/${organisationId}`);
    expect(response.status).toBe(200);
    return jsonBody<{ aiHours: Window[] }>(response).aiHours;
  };

  const LUNCH = { daysMask: 31, startMinute: 13 * 60, endMinute: 14 * 60 };

  it('is empty for a clinic with no phone', async () => {
    expect(await aiHoursOf(await consoleClinic())).toEqual([]);
  }, 120_000);

  it('sends only switched-on hours reaching a signed-in phone with a tested SIM', async () => {
    const organisationId = await consoleClinic();
    const tested = await phone(organisationId);
    await sim(organisationId, tested, 1, 'VERIFIED');
    const untested = await phone(organisationId);
    await sim(organisationId, untested, 1, 'SET_NOT_TESTED');
    await sim(organisationId, untested, 2, 'VERIFIED', true);
    const signedOut = await phone(organisationId, { revoked: true });
    await sim(organisationId, signedOut, 1, 'VERIFIED');

    // The one window that really sends calls to the agent: every phone, so the tested one.
    await hours(organisationId, LUNCH);
    // Switched off.
    await hours(organisationId, { daysMask: 1, startMinute: 60, endMinute: 120, enabled: false });
    // Only for a phone whose forwarding is untested, or whose tested SIM was taken out.
    await hours(organisationId, {
      daysMask: 2,
      startMinute: 60,
      endMinute: 120,
      phoneIds: [untested],
    });
    // Only for a phone that was signed out.
    await hours(organisationId, {
      daysMask: 8,
      startMinute: 60,
      endMinute: 120,
      phoneIds: [signedOut],
    });

    expect(await aiHoursOf(organisationId)).toEqual([LUNCH]);
  }, 120_000);

  it('follows each phone’s call routing', async () => {
    const reception = await consoleClinic();
    const ringing = await phone(reception, { callRouting: 'RECEPTION' });
    await sim(reception, ringing, 1, 'VERIFIED');
    await hours(reception, LUNCH);

    const always = await consoleClinic();
    const allDay = await phone(always, { callRouting: 'ALWAYS_AI' });
    await sim(always, allDay, 1, 'VERIFIED');

    // Ring at reception: its AI hours never send a call to the agent.
    expect(await aiHoursOf(reception)).toEqual([]);
    // Always AI: the whole week, with no AI hours set at all.
    expect(await aiHoursOf(always)).toEqual([{ daysMask: 127, startMinute: 0, endMinute: 0 }]);
  }, 120_000);

  it('leaves out hours removed from every tested SIM of a phone, not from only one', async () => {
    const organisationId = await consoleClinic();
    const one = await phone(organisationId);
    const onlySim = await sim(organisationId, one, 1, 'VERIFIED');
    const two = await phone(organisationId);
    const first = await sim(organisationId, two, 1, 'VERIFIED');
    await sim(organisationId, two, 2, 'VERIFIED');

    await hours(organisationId, { ...LUNCH, phoneIds: [one], removedSimIds: [onlySim] });
    const evening = { daysMask: 127, startMinute: 20 * 60, endMinute: 9 * 60 };
    await hours(organisationId, { ...evening, phoneIds: [two], removedSimIds: [first] });

    expect(await aiHoursOf(organisationId)).toEqual([evening]);
  }, 120_000);
});
