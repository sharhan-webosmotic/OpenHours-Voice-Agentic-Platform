import type { AppointmentSource, AppointmentStatus } from '@clinicai/shared';
import type { BadgeKind } from '../../components/ui/Table';

/**
 * How an appointment's status is shown, in one place.
 *
 * ─── THE PROTOTYPE'S LABELS ARE NOT THE API'S STATUSES, AND THAT IS DELIBERATE ──
 *
 * The prototype shows "AI Booking" as though it were a status. It is not: it is the SOURCE
 * of a booking whose status is `SCHEDULED`, and conflating them would mean an appointment
 * stopped being an AI booking the moment somebody confirmed it. So the label is derived from
 * both fields, which keeps the prototype's wording and the API's model intact:
 *
 *   SCHEDULED + VOICE_AGENT  ->  "AI Booking"
 *   SCHEDULED + anything else ->  "Pending"
 *   CONFIRMED                 ->  "Confirmed"
 *   COMPLETED                 ->  "Completed"
 *   CANCELLED                 ->  "Cancelled"
 *   NO_SHOW                   ->  "Not visited"
 *
 * The prototype's "Reschedule Requested" has no equivalent and is not shown: nothing in the
 * platform can produce it, because a reschedule is a request a patient makes to the agent
 * and the agent either moves the appointment or does not.
 *
 * COLOUR ONLY REINFORCES THE TEXT. Every badge says what it means in words, because a green
 * dot and a red dot are the same dot to a colour-blind reader, and the status of a clinical
 * appointment is not something to guess at.
 */

export const statusLabel = (status: AppointmentStatus, source: AppointmentSource): string => {
  switch (status) {
    case 'SCHEDULED':
      return source === 'VOICE_AGENT' ? 'AI Booking' : 'Pending';
    case 'CONFIRMED':
      return 'Confirmed';
    case 'COMPLETED':
      return 'Completed';
    case 'CANCELLED':
      return 'Cancelled';
    case 'NO_SHOW':
      // In the clinic's words (2026-11-30), as the row's "Not visited" button records it.
      return 'Not visited';
  }
};

/**
 * The badge colour, from the status AND the source, because the label is.
 *
 * An AI booking awaiting confirmation is blue in the reference and a dashboard booking
 * awaiting confirmation is orange, though both are `SCHEDULED`. Reading only the status made
 * every AI booking orange, the colour of the pending one beside it, so the one thing the
 * badge exists to distinguish was not distinguished.
 */
export const statusBadge = (status: AppointmentStatus, source?: AppointmentSource): BadgeKind => {
  switch (status) {
    case 'CONFIRMED':
      return 'success';
    case 'COMPLETED':
      return 'done';
    case 'SCHEDULED':
      return source === 'VOICE_AGENT' ? 'info' : 'warning';
    case 'CANCELLED':
    case 'NO_SHOW':
      return 'danger';
  }
};

/** Where a booking came from, for the detail panel's "Booking source" row. */
export const sourceLabel = (source: AppointmentSource): string => {
  switch (source) {
    case 'VOICE_AGENT':
      return 'AI receptionist';
    case 'DASHBOARD':
      return 'Clinic dashboard';
    case 'IMPORT':
      return 'Imported';
  }
};

/**
 * A minor's open booking whose guardian has not agreed yet (2026-12-15): the row says so, so
 * the call back is not missed. A past or closed visit is not chased.
 */
export const guardianOutstanding = (appointment: {
  readonly status: AppointmentStatus;
  readonly guardian: { readonly needed: boolean; readonly consentAt: string | null } | null;
}): boolean =>
  (appointment.status === 'SCHEDULED' || appointment.status === 'CONFIRMED') &&
  appointment.guardian !== null &&
  appointment.guardian.needed &&
  appointment.guardian.consentAt === null;
