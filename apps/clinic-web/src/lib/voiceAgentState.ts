import {
  VOICE_AGENT_REQUIREMENT_LABELS,
  aiHoursActiveAt,
  type AiHoursWindow,
  type VoiceAgentState,
  type VoiceAgentStatus,
} from '@clinicai/shared';
import type { BadgeKind } from '../components/ui/Table';

/**
 * What the screen shows: the server's state, plus OFFLINE for an agent that is set up but
 * outside every AI hours window, when the phone keeps calls at the clinic (2026-12-16).
 */
export type ShownAgentState = VoiceAgentState | 'OFFLINE';

/**
 * How the AI receptionist's state reads on screen. The set-up state is the server's
 * (`clinic.voiceAgent`); this only words it, so the Overview and Call History cannot disagree.
 */
export const VOICE_AGENT_BADGE: Record<
  ShownAgentState,
  { readonly label: string; readonly kind: BadgeKind }
> = {
  LIVE: { label: 'Live', kind: 'success' },
  OFFLINE: { label: 'Offline', kind: 'neutral' },
  PARTLY_CONFIGURED: { label: 'Partly configured', kind: 'warning' },
  NOT_CONFIGURED: { label: 'Not configured', kind: 'neutral' },
};

/** `the tool secret and the webhook secret`, for "It still needs …". */
export const missingSentence = (status: VoiceAgentStatus): string => {
  const parts = status.missing.map((requirement) => VOICE_AGENT_REQUIREMENT_LABELS[requirement]);
  return parts.length <= 1
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1) ?? ''}`;
};

export type ShownAgent = {
  readonly state: ShownAgentState;
  readonly label: string;
  readonly kind: BadgeKind;
  /** One sentence for the clinic: what the agent is doing, or what it still needs. */
  readonly sentence: string;
};

const sentenceFor = (
  state: ShownAgentState,
  status: VoiceAgentStatus,
  aiHours: readonly AiHoursWindow[],
): string => {
  switch (state) {
    case 'LIVE':
      return 'Your AI receptionist is answering calls and booking appointments.';
    case 'OFFLINE':
      return aiHours.length === 0
        ? 'Your AI receptionist is offline. No AI hours are set on a clinic phone yet.'
        : 'Your AI receptionist is offline right now. It answers calls only during the AI hours set on your clinic phones.';
    case 'PARTLY_CONFIGURED':
      return `Your AI receptionist is not taking calls yet. It still needs ${missingSentence(status)}.`;
    case 'NOT_CONFIGURED':
      return 'Your AI receptionist has not been connected to Sarvam yet.';
  }
};

/**
 * Live only when the agent is set up AND the clinic's clock is inside an AI hours window the
 * phone actually forwards (the server sends only those). Worked out when the page renders.
 */
export const shownAgent = (
  status: VoiceAgentStatus,
  aiHours: readonly AiHoursWindow[],
  now: Date,
  timeZone: string,
): ShownAgent => {
  const state: ShownAgentState =
    status.state === 'LIVE' && !aiHoursActiveAt(aiHours, now, timeZone) ? 'OFFLINE' : status.state;

  return { state, ...VOICE_AGENT_BADGE[state], sentence: sentenceFor(state, status, aiHours) };
};
