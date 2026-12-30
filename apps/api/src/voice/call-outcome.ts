import { asSystem, withTenant, type TenantDb } from '../db/tenant-client.js';
import * as appointments from '../modules/appointments/appointments.repository.js';
import * as audit from '../modules/audit/audit.repository.js';
import { record } from '../modules/audit/audit.service.js';
import * as calls from '../modules/calls/calls.repository.js';

/**
 * What a call led to: the appointment the agent booked, moved or cancelled during it.
 *
 * ─── WHY IT IS WORKED OUT AFTER THE CALL ────────────────────────────────────────
 *
 * The agent's tools change the diary DURING the call, and the call itself is only written once
 * it has ended. Whether Sarvam names the call to a tool is an open question in the contract, so
 * the two are joined by what both sides do record: the caller's line and the time.
 *
 * ─── IT IS NEVER GUESSED ────────────────────────────────────────────────────────
 *
 * The audit trail says what the AGENT did, so a change the front desk made while the patient
 * was on the phone is not counted. It must fall inside the call, and be to an appointment of a
 * patient on the caller's line. Neither the transcript nor the provider's summary is read:
 * both are a model's words, and a clinic acts on this figure. A call with no match stays NONE.
 */

/** A caller can hang up while the booking is still being saved, so it may land just after. */
const SAVED_AFTER_HANGUP_MS = 30_000;

type CallTimes = {
  readonly startedAt: Date | null;
  readonly endedAt: Date | null;
  readonly durationSeconds: number | null;
};

/** When the agent could have acted on this call, or null when its times are not known. */
export const callWindow = (call: CallTimes): { readonly from: Date; readonly to: Date } | null => {
  const lengthMs = call.durationSeconds === null ? null : call.durationSeconds * 1000;
  const start =
    call.startedAt?.getTime() ??
    (call.endedAt === null || lengthMs === null ? null : call.endedAt.getTime() - lengthMs);
  const end =
    call.endedAt?.getTime() ?? (start === null || lengthMs === null ? null : start + lengthMs);

  return start === null || end === null
    ? null
    : { from: new Date(start), to: new Date(end + SAVED_AFTER_HANGUP_MS) };
};

export type CallResult = {
  readonly outcome: 'BOOKED' | 'RESCHEDULED' | 'CANCELLED';
  readonly appointmentId: string;
};

/**
 * One result for a call, from everything the agent did on it, oldest first.
 *
 * A booking outranks a move and a move outranks a cancellation, because the report asks which
 * calls led to a booking. The appointment is the latest one the call left in the diary, so a
 * booking moved again on the same call links to where it ended up.
 */
export const resultOf = (actions: readonly audit.AgentAppointmentAction[]): CallResult | null => {
  const kept = actions.filter((action) => action.kind !== 'CANCELLED').at(-1);

  if (kept !== undefined) {
    return {
      outcome: actions.some((action) => action.kind === 'BOOKED') ? 'BOOKED' : 'RESCHEDULED',
      appointmentId: kept.appointmentId,
    };
  }

  const cancelled = actions.at(-1);
  return cancelled === undefined
    ? null
    : { outcome: 'CANCELLED', appointmentId: cancelled.appointmentId };
};

/**
 * Links one call to what the agent did on it. Answers whether it wrote anything.
 *
 * Safe to repeat: a call that already has an outcome is left alone, so a second delivery, the
 * hourly catch-up and the backfill can all run it.
 */
export const linkCallToBookings = async (
  db: TenantDb,
  organisationId: string,
  callId: string,
): Promise<boolean> => {
  const call = await calls.findById(db, organisationId, callId);
  const window = call === null ? null : callWindow(call);

  if (call === null || window === null || call.outcome !== 'NONE') {
    return false;
  }

  const actions = await audit.agentAppointmentActions(db, organisationId, window.from, window.to);

  if (actions.length === 0) {
    return false;
  }

  // Two callers can be on the line at once, so only this caller's appointments count.
  const theirs = await appointments.idsOfCaller(
    db,
    organisationId,
    actions.map((action) => action.appointmentId),
    {
      lines: [call.fromE164, call.toE164].filter((line) => line !== ''),
      patientId: call.patient?.id ?? null,
    },
  );
  const result = resultOf(actions.filter((action) => theirs.has(action.appointmentId)));

  if (result === null) {
    return false;
  }

  await calls.setOutcome(db, organisationId, callId, result);
  await record(db, {
    action: 'call.outcome_recorded',
    entityType: 'call',
    entityId: callId,
    organisationId,
    metadata: { ...result, actorSource: 'VOICE_AGENT' },
  });

  return true;
};

/**
 * Links the calls taken before this existed (2026-12-30). Each call is written in its own
 * clinic's scope. Safe to run again: only calls with no outcome are read.
 */
export const backfillCallOutcomes = async (
  take = 10_000,
): Promise<{ readonly checked: number; readonly linked: number }> => {
  const unlinked = await asSystem('voice-backfill-call-outcomes', (db) =>
    calls.withoutOutcome(db, take),
  );

  let linked = 0;

  for (const call of unlinked) {
    const wrote = await withTenant({ organisationId: call.organisationId }, (db) =>
      linkCallToBookings(db, call.organisationId, call.id),
    );
    linked += wrote ? 1 : 0;
  }

  return { checked: unlinked.length, linked };
};
