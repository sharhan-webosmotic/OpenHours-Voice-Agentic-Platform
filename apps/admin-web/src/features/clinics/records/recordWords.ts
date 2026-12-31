import type { AppointmentSource, AppointmentStatus } from '@clinicai/shared';
import type { CallView } from '@clinicai/api-client';
import type { BadgeKind } from '../../../components/ui/Table';

/**
 * How a visit and a call are described, in the clinic dashboard's own words, so that somebody on
 * the telephone with a clinic says what the clinic is reading.
 */

type Label = { readonly text: string; readonly kind: BadgeKind };

export const VISIT_STATUS: Readonly<Record<AppointmentStatus, Label>> = {
  SCHEDULED: { text: 'Pending', kind: 'warning' },
  CONFIRMED: { text: 'Confirmed', kind: 'success' },
  COMPLETED: { text: 'Completed', kind: 'done' },
  CANCELLED: { text: 'Cancelled', kind: 'neutral' },
  NO_SHOW: { text: 'Not visited', kind: 'danger' },
};

export const BOOKED_BY: Readonly<Record<AppointmentSource, string>> = {
  VOICE_AGENT: 'AI receptionist',
  DASHBOARD: 'Front desk',
  IMPORT: 'Imported',
};

const OUTCOMES: Readonly<Record<string, Label>> = {
  BOOKED: { text: 'Booked', kind: 'success' },
  RESCHEDULED: { text: 'Rescheduled', kind: 'info' },
  CANCELLED: { text: 'Cancelled', kind: 'neutral' },
  INFORMATION: { text: 'Information', kind: 'neutral' },
  TRANSFERRED: { text: 'Transferred', kind: 'warning' },
};

/**
 * What came of a call. One that did not complete says how it ended. One that did says what the
 * agent did on it, and "Not classified" when nothing recorded says so (D-049).
 */
export const callResult = ({ status, outcome }: Pick<CallView, 'status' | 'outcome'>): Label => {
  switch (status) {
    case 'RINGING':
      return { text: 'Ringing', kind: 'neutral' };
    case 'IN_PROGRESS':
      return { text: 'In progress', kind: 'neutral' };
    case 'MISSED':
      return { text: 'Missed', kind: 'warning' };
    case 'ABANDONED':
      return { text: 'Abandoned', kind: 'danger' };
    case 'FAILED':
      return { text: 'Failed', kind: 'danger' };
    case 'COMPLETED':
      return OUTCOMES[outcome] ?? { text: 'Not classified', kind: 'neutral' };
  }
};

/** `3 min 20 s`, or `45 s` for a call shorter than a minute. */
export const durationText = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes === 0 ? `${String(rest)} s` : `${String(minutes)} min ${String(rest)} s`;
};
