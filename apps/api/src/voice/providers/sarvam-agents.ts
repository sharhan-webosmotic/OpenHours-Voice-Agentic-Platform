import { z } from 'zod';
import { normalisePhone } from '@clinicai/shared';
import { config } from '../../config.js';
import { timedExternalCall } from '../../common/external-call.js';
import {
  ProviderContractError,
  ProviderNotConfiguredError,
  type ProviderAgent,
} from '../provider.js';
import { sarvamHeaders } from './sarvam.js';

/**
 * Every agent on the Sarvam account, from its deployments list (read 2026-12-31 from
 * `docs.sarvam.ai/openapi/voice-agents.json`, `DeploymentRecord`).
 *
 * READ ONLY. Only a GET is ever sent from here: an agent, its number and its version are changed
 * on the Sarvam website.
 *
 * ONLY THE FIELDS BELOW ARE KEPT. The same record can carry `webhook_config`, whose address holds
 * a clinic's webhook secret. It is dropped by the parse, so it is never logged or answered.
 */

const deploymentSchema = z.object({
  deployment_id: z.string().min(1).max(200),
  app_id: z.string().min(1).max(200),
  app_version: z.union([z.number().int().nonnegative(), z.string().max(50)]),
  name: z.string().max(200).nullish(),
  status: z.string().max(50).nullish(),
  phone_numbers: z.array(z.string().max(50)).max(100).nullish(),
});

const pageSchema = z.object({
  items: z.array(deploymentSchema),
  total: z.number().int().nonnegative(),
});

/** The documented maximum. */
const PAGE_SIZE = 100;
/** One agent per clinic (D-004), so this is a thousand clinics. It bounds a loop on their count. */
const MAX_PAGES = 10;
/** Somebody is waiting on the page this fills. */
const TIMEOUT_MS = 10_000;

const deploymentsUrl = (): string => {
  const { SARVAM_ORG_ID: org, SARVAM_WORKSPACE_ID: workspace } = config;
  if (org === undefined) {
    throw new ProviderNotConfiguredError('SARVAM_ORG_ID');
  }
  if (workspace === undefined) {
    throw new ProviderNotConfiguredError('SARVAM_WORKSPACE_ID');
  }
  return `${config.SARVAM_AUTHORING_BASE_URL}/v1/orgs/${encodeURIComponent(org)}/workspaces/${encodeURIComponent(workspace)}/deployments`;
};

const toAgent = (row: z.infer<typeof deploymentSchema>): ProviderAgent => ({
  deploymentId: row.deployment_id,
  appId: row.app_id,
  name: row.name ?? null,
  version: String(row.app_version),
  // A word they add later is not read as answering calls.
  state: row.status === 'active' ? 'ACTIVE' : row.status === 'paused' ? 'PAUSED' : 'UNKNOWN',
  numbers: (row.phone_numbers ?? []).map((number) => {
    const phone = normalisePhone(number);
    return phone.ok ? phone.e164 : number;
  }),
});

const readPage = async (offset: number) => {
  const url = new URL(deploymentsUrl());
  url.searchParams.set('limit', String(PAGE_SIZE));
  url.searchParams.set('offset', String(offset));
  const response = await fetch(url, {
    headers: sarvamHeaders(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!response.ok) {
    // The status only: their error body is not ours to log.
    throw new ProviderContractError(`sarvam deployments answered ${String(response.status)}`);
  }
  const page = pageSchema.safeParse(await response.json());
  if (!page.success) {
    throw new ProviderContractError('sarvam deployments list did not match its documented shape');
  }
  return page.data;
};

export const listSarvamAgents = async (): Promise<readonly ProviderAgent[]> =>
  timedExternalCall({ service: 'sarvam', operation: 'deployments-list' }, async () => {
    const agents: ProviderAgent[] = [];

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const { items, total } = await readPage(page * PAGE_SIZE);
      agents.push(...items.map(toAgent));
      if (items.length === 0 || agents.length >= total) {
        break;
      }
    }
    return agents;
  });
