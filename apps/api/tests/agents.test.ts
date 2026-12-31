import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody } from '../src/test-support/http.js';
import { ProviderNotConfiguredError, type ProviderAgent } from '../src/voice/provider.js';
import type { ListedAgent } from '../src/modules/agents/agents.service.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { uniqueSuffix } from './support/clinic-bodies.js';

/** The AI agents page: what Sarvam lists, matched to the clinic our own records name. */

const { listSarvamAgents } = vi.hoisted(() => ({
  listSarvamAgents: vi.fn<() => Promise<readonly ProviderAgent[]>>(),
}));
vi.mock('../src/voice/providers/sarvam-agents.js', () => ({ listSarvamAgents }));

const PASSWORD = 'correct-horse-battery-staple';
const AGENTS = '/api/v1/platform/agents';
const app = createApp({ readiness: () => Promise.resolve() });
const suffix = uniqueSuffix();
const DEPLOYMENT = `dep-${suffix}`;
const APP = `app-${suffix}`;

let clinic: OrganisationGraph;
let token: string;
let ownerToken: string;

const inSarvam = (over: Partial<ProviderAgent> = {}): ProviderAgent => ({
  deploymentId: DEPLOYMENT,
  appId: APP,
  name: 'Front desk',
  version: '5',
  state: 'ACTIVE',
  numbers: ['+918045550102'],
  ...over,
});

const signedIn = async (
  role: 'SUPER_ADMIN' | 'CLINIC_OWNER',
  organisationId: string | null,
): Promise<string> => {
  const email = `agents.${role.toLowerCase()}.${suffix}@test.invalid`;
  const passwordHash = await hashPassword(PASSWORD);
  await asPlatform(ownerClient(), (tx) =>
    tx.user.create({
      data: {
        id: uuidV7(),
        organisationId,
        email,
        passwordHash,
        fullName: `Agents ${role}`,
        role,
        status: 'ACTIVE',
      },
    }),
  );
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: PASSWORD });
  return jsonBody<{ accessToken: string }>(response).accessToken;
};

const recordAgent = (data: {
  sarvamAppId?: string | null;
  sarvamDeploymentId?: string | null;
  sarvamAppVersion?: string | null;
}) =>
  asPlatform(ownerClient(), (tx) =>
    tx.voiceAgent.updateMany({ where: { organisationId: clinic.organisationId }, data }),
  );

const list = async (bearer = token) => {
  const response = await request(app).get(AGENTS).set('Authorization', `Bearer ${bearer}`);
  return { response, ...jsonBody<{ items: ListedAgent[]; problem: string | null }>(response) };
};

const ofClinic = (items: readonly ListedAgent[]) =>
  items.filter((item) => item.clinic?.id === clinic.organisationId);

beforeAll(async () => {
  clinic = await asPlatform(ownerClient(), (tx) => createOrganisationGraph(tx, 'Agents'));
  token = await signedIn('SUPER_ADMIN', null);
  ownerToken = await signedIn('CLINIC_OWNER', clinic.organisationId);
});

beforeEach(async () => {
  listSarvamAgents.mockReset().mockResolvedValue([]);
  await recordAgent({
    sarvamAppId: APP,
    sarvamDeploymentId: DEPLOYMENT,
    sarvamAppVersion: '4',
  });
});

afterAll(async () => {
  await disconnectAll();
});

describe('the agents of every clinic', () => {
  it('puts the clinic, and what we have saved for it, beside what Sarvam says', async () => {
    listSarvamAgents.mockResolvedValue([inSarvam()]);
    const { response, items, problem } = await list();

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(problem).toBeNull();
    expect(ofClinic(items)).toEqual([
      expect.objectContaining({
        deploymentId: DEPLOYMENT,
        version: '5',
        state: 'ACTIVE',
        clinic: expect.objectContaining({ recordedVersion: '4' }) as unknown,
      }),
    ]);
  });

  it('answers with no secret, and with no hash of one', async () => {
    listSarvamAgents.mockResolvedValue([inSarvam()]);
    const { response } = await list();

    expect(response.text).not.toMatch(/hash/i);
    expect(response.text).toContain('toolSecretSet');
  });

  it('says when the agent last took a call', async () => {
    const startedAt = new Date('2027-01-05T06:30:00.000Z');
    await asPlatform(ownerClient(), (tx) =>
      tx.call.create({
        data: {
          id: uuidV7(),
          organisationId: clinic.organisationId,
          externalCallId: `20270105/${suffix}`,
          direction: 'INBOUND',
          status: 'COMPLETED',
          fromE164: '',
          toE164: '',
          startedAt,
        },
      }),
    );

    const { items } = await list();
    expect(ofClinic(items)[0]?.clinic?.lastCallAt).toBe(startedAt.toISOString());
  });

  it('lists an agent of no clinic, and does not match it by app when the deployment differs', async () => {
    listSarvamAgents.mockResolvedValue([inSarvam({ deploymentId: `other-${suffix}` })]);
    const { items } = await list();

    expect(items.find(({ deploymentId }) => deploymentId === `other-${suffix}`)?.clinic).toBeNull();
    expect(ofClinic(items)).toEqual([
      expect.objectContaining({ state: 'NOT_IN_SARVAM', version: null }),
    ]);
  });

  it('matches by app while a clinic has no deployment saved', async () => {
    await recordAgent({ sarvamDeploymentId: null });
    listSarvamAgents.mockResolvedValue([inSarvam()]);

    expect(ofClinic((await list()).items)).toEqual([
      expect.objectContaining({ deploymentId: DEPLOYMENT, state: 'ACTIVE' }),
    ]);
  });

  it('leaves out a clinic with no agent saved', async () => {
    await recordAgent({ sarvamAppId: null, sarvamDeploymentId: null });

    expect(ofClinic((await list()).items)).toEqual([]);
  });
});

describe('when Sarvam cannot be asked', () => {
  it.each([
    ['NOT_CONFIGURED', new ProviderNotConfiguredError('SARVAM_API_KEY')],
    ['UNREACHABLE', new Error('the network went away')],
  ])('still answers with our own records, saying %s', async (reason, error) => {
    listSarvamAgents.mockRejectedValue(error);
    const { response, items, problem } = await list();

    expect(response.status).toBe(200);
    expect(problem).toBe(reason);
    expect(ofClinic(items)).toEqual([expect.objectContaining({ state: 'UNKNOWN' })]);
  });
});

describe('who may see them', () => {
  it('tells a clinic owner there is no such page, and does not ask Sarvam', async () => {
    const { response } = await list(ownerToken);

    expect(response.status).toBe(404);
    expect(listSarvamAgents).not.toHaveBeenCalled();
  });

  it('writes who looked to the audit trail', async () => {
    const before = new Date();
    await list();

    const rows = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findMany({
        where: { action: 'phone_voice_mapping.listed', createdAt: { gte: before } },
      }),
    );
    expect(rows.length).toBeGreaterThan(0);
  });
});
