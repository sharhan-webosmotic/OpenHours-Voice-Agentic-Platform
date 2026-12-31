import { isPlatformRole } from '@clinicai/shared';
import { NotFoundError } from '../../common/errors.js';
import { logger } from '../../common/logger.js';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { asSystem } from '../../db/tenant-client.js';
import { ProviderNotConfiguredError, type ProviderAgent } from '../../voice/provider.js';
import { listSarvamAgents } from '../../voice/providers/sarvam-agents.js';
import { record } from '../audit/audit.service.js';
import * as repository from './agents.repository.js';

/** `NOT_IN_SARVAM`: a clinic's record names it and Sarvam's list does not. */
export type AgentState = ProviderAgent['state'] | 'NOT_IN_SARVAM';

/** One agent, with what Sarvam says and what our own records say kept apart. */
export type ListedAgent = {
  readonly deploymentId: string | null;
  readonly appId: string | null;
  readonly name: string | null;
  readonly numbers: readonly string[];
  readonly version: string | null;
  readonly state: AgentState;
  /** Null for an agent no clinic is recorded against. */
  readonly clinic: {
    readonly id: string;
    readonly name: string;
    readonly recordedVersion: string | null;
    readonly recordedNumber: string | null;
    readonly toolSecretSet: boolean;
    readonly lastCallAt: Date | null;
  } | null;
};

export type AgentList = {
  readonly items: readonly ListedAgent[];
  /** Why Sarvam could not be asked. The items are then our own records alone. */
  readonly problem: 'NOT_CONFIGURED' | 'UNREACHABLE' | null;
};

type FromSarvam = {
  readonly agents: readonly ProviderAgent[];
  readonly problem: AgentList['problem'];
};

/** A failure is an answer here: what we have on record is still worth showing. */
const askSarvam = async (): Promise<FromSarvam> => {
  try {
    return { agents: await listSarvamAgents(), problem: null };
  } catch (error) {
    if (error instanceof ProviderNotConfiguredError) {
      logger.warn({ err: error }, 'sarvam agents not read');
      return { agents: [], problem: 'NOT_CONFIGURED' };
    }
    // Already logged, with its reason, by `timedExternalCall`.
    return { agents: [], problem: 'UNREACHABLE' };
  }
};

/** By deployment. By app only for a clinic whose deployment has not been recorded yet. */
const isSameAgent = (agent: ProviderAgent, recorded: repository.RecordedAgent): boolean =>
  recorded.deploymentId === null
    ? recorded.appId === agent.appId
    : recorded.deploymentId === agent.deploymentId;

const merge = (
  { agents, problem }: FromSarvam,
  recorded: readonly repository.RecordedAgent[],
  lastCalls: ReadonlyMap<string, Date>,
): readonly ListedAgent[] => {
  const clinicOf = (row: repository.RecordedAgent): NonNullable<ListedAgent['clinic']> => ({
    ...row.clinic,
    recordedVersion: row.version,
    recordedNumber: row.number,
    toolSecretSet: row.toolSecretSet,
    lastCallAt: lastCalls.get(row.clinic.id) ?? null,
  });

  const inSarvam = agents.flatMap((agent): ListedAgent[] => {
    // Two clinics recorded against one agent is a mistake somebody has to see, so both are listed.
    const clinics = recorded.filter((row) => isSameAgent(agent, row)).map(clinicOf);
    return clinics.length === 0
      ? [{ ...agent, clinic: null }]
      : clinics.map((clinic) => ({ ...agent, clinic }));
  });

  const onlyRecorded = recorded
    .filter((row) => !agents.some((agent) => isSameAgent(agent, row)))
    .map((row): ListedAgent => ({
      deploymentId: row.deploymentId,
      appId: row.appId,
      name: null,
      numbers: [],
      version: null,
      state: problem === null ? 'NOT_IN_SARVAM' : 'UNKNOWN',
      clinic: clinicOf(row),
    }));

  return [...inSarvam, ...onlyRecorded];
};

/**
 * Every agent on the Sarvam account, and the clinic each one answers for.
 *
 * READ FROM SARVAM EACH TIME AND STORED NOWHERE, so the page cannot show yesterday's answer as
 * today's. Nothing is ever changed there from here.
 *
 * PLATFORM ROLES ONLY. A clinic owner holds this matrix cell for their own clinic's agent, and
 * this list is every clinic's, so for a clinic role it does not exist.
 */
export const listAgents = async (principal: Principal): Promise<AgentList> => {
  requirePermission('phone_voice_mapping', 'read', principal, 'agent:read');
  if (!isPlatformRole(principal.role)) {
    throw new NotFoundError('a clinic role asked for every agent', 'That page was not found.');
  }

  // Before the transaction opens: it would otherwise be held while Sarvam answers.
  const fromSarvam = await askSarvam();

  return asSystem('agents.list', async (db) => {
    const recorded = await repository.listRecordedAgents(db);
    const lastCalls = await repository.lastCallByClinic(
      db,
      recorded.map(({ clinic }) => clinic.id),
    );
    const items = merge(fromSarvam, recorded, lastCalls);

    await record(db, {
      action: 'phone_voice_mapping.listed',
      entityType: 'voice_agent',
      metadata: { returned: items.length, askedSarvam: fromSarvam.problem === null },
    });

    return { items, problem: fromSarvam.problem };
  });
};
