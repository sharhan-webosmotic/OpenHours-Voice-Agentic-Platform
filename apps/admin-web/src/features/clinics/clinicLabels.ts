import type { OrganisationStatus, VoiceAgentState } from '@clinicai/shared';
import type { BadgeKind } from '../../components/ui/Table';

/** The words and colours for a clinic's two states, shared by the list and the clinic page. */

type Label = { readonly text: string; readonly kind: BadgeKind };

export const STATUS_BADGE: Readonly<Record<OrganisationStatus, Label>> = {
  ACTIVE: { text: 'Active', kind: 'success' },
  SUSPENDED: { text: 'Suspended', kind: 'warning' },
  DEACTIVATED: { text: 'Deactivated', kind: 'danger' },
};

/**
 * "Connected", not "Live": this says Sarvam and our side are both set up. Whether a call
 * reaches the agent at this minute also depends on the clinic's phones and its AI hours.
 */
export const AGENT_BADGE: Readonly<Record<VoiceAgentState, Label>> = {
  LIVE: { text: 'Connected', kind: 'success' },
  PARTLY_CONFIGURED: { text: 'Partly connected', kind: 'warning' },
  NOT_CONFIGURED: { text: 'Not connected', kind: 'neutral' },
};
