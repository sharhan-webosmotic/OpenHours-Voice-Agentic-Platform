import { afterEach, describe, expect, it, vi } from 'vitest';
import { listSarvamAgents } from './sarvam-agents.js';
import { ProviderContractError } from '../provider.js';

vi.hoisted(() => {
  // config.ts reads the environment at import, so these must exist before it is loaded.
  process.env['SARVAM_API_KEY'] = 'unit-test-sarvam-key';
  process.env['SARVAM_ORG_ID'] = 'org-test';
  process.env['SARVAM_WORKSPACE_ID'] = 'ws-test';
});

/**
 * Sarvam's deployments list, against rows built from its published `DeploymentRecord`. Synthetic:
 * these prove we read the documented shape, not that Sarvam sends it.
 */

const WEBHOOK_SECRET = 'a-webhook-secret-in-a-url';

const deployment = (over: object = {}) => ({
  deployment_id: 'dep-1',
  app_id: 'app-1',
  app_version: 5,
  name: 'Front desk',
  status: 'active',
  phone_numbers: ['+918045550102'],
  channel_direction: 'inbound',
  created_by: 'someone',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  webhook_config: { url: `https://api.test/webhooks/${WEBHOOK_SECRET}` },
  ...over,
});

const answering = (body: (offset: number) => unknown, status = 200) => {
  const fetchMock = vi.fn((url: string | URL, _init?: RequestInit) =>
    Promise.resolve(
      new Response(JSON.stringify(body(Number(new URL(url).searchParams.get('offset')))), {
        status,
      }),
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const onePage = (...items: readonly object[]) =>
  answering(() => ({ items, total: items.length, limit: 100, offset: 0 }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the agents on the Sarvam account', () => {
  it('asks with a GET, for our workspace, with the key in its header', async () => {
    const fetchMock = onePage(deployment());
    await listSarvamAgents();

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(new URL(String(url)).pathname).toMatch(
      /\/v1\/orgs\/org-test\/workspaces\/ws-test\/deployments$/,
    );
    expect(init?.method ?? 'GET').toBe('GET');
    expect(new Headers(init?.headers).get('X-API-Key')).toBe('unit-test-sarvam-key');
  });

  it('keeps what the console shows, and never the webhook address', async () => {
    onePage(deployment());
    const agents = await listSarvamAgents();

    expect(agents).toEqual([
      {
        deploymentId: 'dep-1',
        appId: 'app-1',
        name: 'Front desk',
        version: '5',
        state: 'ACTIVE',
        numbers: ['+918045550102'],
      },
    ]);
    expect(JSON.stringify(agents)).not.toContain(WEBHOOK_SECRET);
  });

  it('reads a paused agent, and does not guess at a word it does not know', async () => {
    onePage(
      deployment({ status: 'paused' }),
      deployment({ status: 'archived' }),
      deployment({ status: null, name: null, phone_numbers: null }),
    );
    const agents = await listSarvamAgents();

    expect(agents.map(({ state }) => state)).toEqual(['PAUSED', 'UNKNOWN', 'UNKNOWN']);
    expect(agents[2]).toMatchObject({ name: null, numbers: [] });
  });

  it('reads every page', async () => {
    const fetchMock = answering((offset) => ({
      items: Array.from({ length: offset === 0 ? 100 : 20 }, (_, index) =>
        deployment({ deployment_id: `dep-${String(offset + index)}` }),
      ),
      total: 120,
    }));
    const agents = await listSarvamAgents();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new Set(agents.map(({ deploymentId }) => deploymentId)).size).toBe(120);
  });

  it('stops on an empty page, whatever total it is told', async () => {
    const fetchMock = answering(() => ({ items: [], total: 500 }));

    expect(await listSarvamAgents()).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses an error or another shape, without repeating what Sarvam sent', async () => {
    answering(() => ({ detail: WEBHOOK_SECRET }), 500);
    await expect(listSarvamAgents()).rejects.toThrow(
      new ProviderContractError('sarvam deployments answered 500'),
    );

    answering(() => ({ deployments: [WEBHOOK_SECRET] }));
    await expect(listSarvamAgents()).rejects.toThrow(
      new ProviderContractError('sarvam deployments list did not match its documented shape'),
    );
  });
});
