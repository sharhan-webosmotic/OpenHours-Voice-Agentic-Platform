import type { PlatformAgent } from '@clinicai/api-client';
import type { BadgeKind } from '../../components/ui/Table';

/** Whether an agent works, in one word, with the reason when it does not. */
export type Health = {
  readonly state: 'working' | 'attention' | 'unlinked' | 'unknown';
  readonly text: string;
  readonly kind: BadgeKind;
  readonly reason?: string;
};

export const healthOf = ({ clinic, state }: PlatformAgent): Health => {
  if (clinic === null) {
    return { state: 'unlinked', text: 'Not linked', kind: 'neutral' };
  }
  if (state === 'NOT_IN_SARVAM') {
    return {
      state: 'attention',
      text: 'Not found in Sarvam',
      kind: 'danger',
      reason: 'Check the ids saved for this clinic',
    };
  }
  if (state === 'PAUSED') {
    return { state: 'attention', text: 'Paused in Sarvam', kind: 'warning' };
  }
  if (!clinic.toolSecretSet) {
    return {
      state: 'attention',
      text: 'Cannot book',
      kind: 'danger',
      reason: 'No tool secret has been created',
    };
  }
  if (state === 'UNKNOWN') {
    return { state: 'unknown', text: 'Not checked', kind: 'neutral' };
  }
  if (clinic.lastCallAt === null) {
    return { state: 'attention', text: 'Waiting for a call', kind: 'info' };
  }
  return { state: 'working', text: 'Working', kind: 'success' };
};

/**
 * What our own record of the agent gets wrong, or nothing when it matches Sarvam.
 *
 * `undefined` when there is nothing to compare: no clinic, or no answer from Sarvam.
 */
export const recordDifferences = (agent: PlatformAgent): readonly string[] | undefined => {
  const { clinic, version, numbers } = agent;
  if (clinic === null || version === null) {
    return undefined;
  }
  const { recordedVersion, recordedNumber } = clinic;

  return [
    ...(recordedVersion === version
      ? []
      : [recordedVersion === null ? 'No version saved' : `Says version ${recordedVersion}`]),
    ...(recordedNumber !== null && numbers.includes(recordedNumber)
      ? []
      : [recordedNumber === null ? 'No number saved' : `Says ${recordedNumber}`]),
  ];
};

export const AGENT_FILTERS = [
  { value: 'all', label: 'All agents' },
  { value: 'working', label: 'Working' },
  { value: 'attention', label: 'Needs a look' },
  { value: 'unlinked', label: 'Without a clinic' },
] as const;

export type AgentFilter = (typeof AGENT_FILTERS)[number]['value'];

/** Sarvam's numbers, or the one on our record when Sarvam gave none. */
export const numbersOf = ({ numbers, clinic }: PlatformAgent): readonly string[] =>
  numbers.length > 0 || clinic === null || clinic.recordedNumber === null
    ? numbers
    : [clinic.recordedNumber];

export const matches = (agent: PlatformAgent, search: string, filter: AgentFilter): boolean => {
  const words = search.trim().toLowerCase();
  const digits = words.replace(/\D/g, '');

  return (
    (filter === 'all' || healthOf(agent).state === filter) &&
    (words === '' ||
      [agent.name, agent.clinic?.name].some((name) => name?.toLowerCase().includes(words)) ||
      (digits !== '' && numbersOf(agent).some((number) => number.includes(digits))))
  );
};
