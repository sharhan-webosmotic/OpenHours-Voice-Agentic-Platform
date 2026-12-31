import type { TenantDb } from '../../db/tenant-client.js';
import type {
  CallDirection,
  CallEndedBy,
  CallOutcome,
  CallStatus,
  CallTranscriptRole,
  CallVerification,
} from '../../generated/prisma/enums.js';

/**
 * How a call ends when nobody spoke to the caller. With the agent's own flag, these are what
 * "needs attention" means everywhere (D-037, amended 2026-12-11): the overview's card, its
 * figure and the Calls filter count the same calls.
 */
export const UNANSWERED_CALL_STATUSES: readonly CallStatus[] = ['MISSED', 'ABANDONED', 'FAILED'];

/**
 * The only place in the calls module that touches Prisma (apps/api/CLAUDE.md).
 *
 * It serves two callers with different shapes of need: the ingestion jobs, which write what
 * the provider told us, and the dashboard, which reads it. Both are here rather than in two
 * repositories over one table, because a second repository is how two different ideas of what
 * a call row means get built.
 */

export type CallRow = {
  readonly id: string;
  readonly externalCallId: string;
  readonly direction: CallDirection;
  readonly status: CallStatus;
  readonly outcome: string;
  readonly fromE164: string;
  readonly toE164: string;
  readonly startedAt: Date | null;
  readonly endedAt: Date | null;
  readonly durationSeconds: number | null;
  readonly recordingKey: string | null;
  /** NULL until the recording job has asked Sarvam. */
  readonly hasRecording: boolean | null;
  readonly verification: CallVerification;
  /** Who hung up, from Sarvam's interactions list. NULL until the call is verified. */
  readonly endedBy: CallEndedBy | null;
  readonly patient: { readonly id: string; readonly fullName: string } | null;
  readonly appointmentId: string | null;
  /** PHI: the provider's summary and the name the caller gave (2026-11-30). */
  readonly summary: string | null;
  readonly callerName: string | null;
  /** The agent flagged it (D-037), and why. The reason is PHI. */
  readonly needsAttention: boolean;
  readonly attentionReason: string | null;
  readonly createdAt: Date;
};

const CALL_SELECT = {
  id: true,
  externalCallId: true,
  direction: true,
  status: true,
  outcome: true,
  fromE164: true,
  toE164: true,
  startedAt: true,
  endedAt: true,
  durationSeconds: true,
  recordingKey: true,
  hasRecording: true,
  verification: true,
  endedBy: true,
  appointmentId: true,
  summary: true,
  callerName: true,
  needsAttention: true,
  attentionReason: true,
  createdAt: true,
  patient: { select: { id: true, fullName: true } },
} as const;

export type UpsertCallInput = {
  readonly id: string;
  readonly externalCallId: string;
  readonly direction: CallDirection;
  readonly status: CallStatus;
  readonly fromE164: string;
  readonly toE164: string;
  readonly startedAt: Date | null;
  readonly endedAt: Date | null;
  readonly durationSeconds: number | null;
  readonly patientId: string | null;
  /** The provider's output variables (2026-11-30). PHI. Absent from the catch-up job's rows. */
  readonly summary?: string | null;
  readonly callerName?: string | null;
  /** The agent flagged the call (D-037). A later delivery may set it, never clear it. */
  readonly needsAttention?: boolean;
  readonly attentionReason?: string | null;
  /**
   * Set by the catch-up job, which builds the call from Sarvam's own interactions list and so
   * has verified it by construction. The webhook leaves it to the recording job.
   */
  readonly verification?: CallVerification;
  /** Who hung up. Only the interactions list says, so only the catch-up job sets it here. */
  readonly endedBy?: CallEndedBy | null;
};

/**
 * Writes a call the provider told us about, once.
 *
 * IDEMPOTENT ON `(provider, external_call_id)`, which is the unique index and therefore the
 * actual control rather than a check in the job. A repeat webhook, a replayed event and the
 * catch-up job finding the same interaction all land here, and all three must leave one row.
 *
 * ON UPDATE IT FILLS GAPS AND DOES NOT OVERWRITE: a second delivery that carries no duration
 * must not blank the duration the first one brought. `recordingKey` is never touched here,
 * because the recording job owns it and runs later.
 */
export const upsertFromProvider = async (
  db: TenantDb,
  organisationId: string,
  input: UpsertCallInput,
): Promise<{
  readonly id: string;
  readonly created: boolean;
  /** True when the provider's id already belongs to another clinic. See the note below. */
  readonly claimedElsewhere?: boolean;
}> => {
  const existing = await db.call.findFirst({
    where: { organisationId, provider: 'SARVAM', externalCallId: input.externalCallId },
    select: { id: true },
  });

  if (existing !== null) {
    await db.call.update({
      where: { id: existing.id },
      data: {
        status: input.status,
        ...(input.startedAt === null ? {} : { startedAt: input.startedAt }),
        ...(input.endedAt === null ? {} : { endedAt: input.endedAt }),
        ...(input.durationSeconds === null ? {} : { durationSeconds: input.durationSeconds }),
        ...(input.patientId === null ? {} : { patientId: input.patientId }),
        ...(input.summary === undefined || input.summary === null
          ? {}
          : { summary: input.summary }),
        ...(input.callerName === undefined || input.callerName === null
          ? {}
          : { callerName: input.callerName }),
        ...(input.needsAttention === true ? { needsAttention: true } : {}),
        ...(input.attentionReason === undefined || input.attentionReason === null
          ? {}
          : { attentionReason: input.attentionReason }),
        ...(input.verification === undefined
          ? {}
          : { verification: input.verification, verifiedAt: new Date() }),
        ...(input.endedBy === undefined || input.endedBy === null
          ? {}
          : { endedBy: input.endedBy }),
      },
    });

    return { id: existing.id, created: false };
  }

  /**
   * `createMany` with `skipDuplicates`, NOT `create`.
   *
   * `calls` is unique on `(provider, external_call_id)` ACROSS THE WHOLE PLATFORM, not per
   * clinic, which is correct: a provider's interaction id identifies one conversation, so the
   * same id cannot belong to two clinics. The lookup above is scoped to this organisation,
   * so it finds nothing when the row exists under a DIFFERENT one, and `create` then threw a
   * unique violation. In a job that means six retries and a stuck event, for a condition no
   * retry can change.
   *
   * Skipping the duplicate turns that into a no-op this function reports honestly. A test
   * found it, with a stub that answered the same interaction for every clinic.
   */
  const inserted = await db.call.createMany({
    data: [
      {
        id: input.id,
        organisationId,
        provider: 'SARVAM',
        externalCallId: input.externalCallId,
        direction: input.direction,
        status: input.status,
        fromE164: input.fromE164,
        toE164: input.toE164,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        durationSeconds: input.durationSeconds,
        patientId: input.patientId,
        summary: input.summary ?? null,
        callerName: input.callerName ?? null,
        needsAttention: input.needsAttention ?? false,
        attentionReason: input.attentionReason ?? null,
        endedBy: input.endedBy ?? null,
        ...(input.verification === undefined
          ? {}
          : { verification: input.verification, verifiedAt: new Date() }),
      },
    ],
    skipDuplicates: true,
  });

  if (inserted.count === 1) {
    return { id: input.id, created: true };
  }

  /**
   * The id exists under another clinic. Not ours to read, not ours to change, and not a
   * failure to retry: the caller reports it and the oddity is visible in the log.
   */
  return { id: input.id, created: false, claimedElsewhere: true };
};

/**
 * Replaces a call's transcript turns with these.
 *
 * REPLACES rather than appends, so a re-ingest is idempotent: the unique index on
 * `(call_id, turn_index)` would refuse a second copy anyway, and deleting first means a
 * transcript that arrived empty and was fetched again later is simply correct.
 *
 * `calls.transcript` is written with the plain-text rendering in the same transaction, which
 * is what an export or a search wants and what a reader sees if the turns are missing.
 */
export const replaceTranscript = async (
  db: TenantDb,
  organisationId: string,
  callId: string,
  turns: readonly { readonly role: CallTranscriptRole; readonly text: string }[],
  plainText: string,
  newId: () => string,
): Promise<void> => {
  await db.callTranscriptTurn.deleteMany({ where: { organisationId, callId } });

  if (turns.length > 0) {
    await db.callTranscriptTurn.createMany({
      data: turns.map((turn, index) => ({
        id: newId(),
        organisationId,
        callId,
        turnIndex: index,
        role: turn.role,
        text: turn.text,
      })),
    });
  }

  await db.call.update({
    where: { id: callId },
    data: { transcript: plainText === '' ? null : plainText },
  });
};

/** What Sarvam said about the call's audio. A key only when there was audio to store. */
export const setRecordingResult = async (
  db: TenantDb,
  organisationId: string,
  callId: string,
  result: { readonly hasRecording: boolean; readonly recordingKey?: string },
): Promise<void> => {
  await db.call.updateMany({
    where: { id: callId, organisationId },
    data: {
      hasRecording: result.hasRecording,
      ...(result.recordingKey === undefined ? {} : { recordingKey: result.recordingKey }),
    },
  });
};

/**
 * Whether Sarvam's interactions list holds the call (D-006, after the fact).
 *
 * Only an UNCHECKED call is changed, so a retried job, or a catch-up that already verified it,
 * cannot overwrite an answer with a later one. `endedBy` rides along because the same lookup
 * is the only place that says who hung up.
 */
export const setVerification = async (
  db: TenantDb,
  organisationId: string,
  callId: string,
  verification: Exclude<CallVerification, 'UNCHECKED'>,
  at: Date,
  endedBy: CallEndedBy | null = null,
): Promise<void> => {
  await db.call.updateMany({
    where: { id: callId, organisationId, verification: 'UNCHECKED' },
    data: { verification, verifiedAt: at, ...(endedBy === null ? {} : { endedBy }) },
  });
};

export type ListFilters = {
  readonly organisationId: string;
  readonly from?: Date;
  readonly to?: Date;
  readonly direction?: CallDirection;
  readonly status?: readonly CallStatus[];
  /** Matched against the CALLER's number, digits only, as the dashboard's search does. */
  readonly search?: string;
  /** Only the calls that need attention: flagged by the agent, or ended unanswered (D-037). */
  readonly needsAttention?: boolean;
  readonly cursor?: string;
  /**
   * Set for a DOCTOR, whose matrix scope on `call_history` is `own`.
   *
   * Own means a call attached to one of their own appointments. A call with no appointment is
   * deliberately not theirs: nothing about it says it concerns them.
   */
  readonly ownDoctorId?: string;
  readonly take: number;
};

/**
 * A page of calls, newest first.
 *
 * NEWEST FIRST, unlike the appointment list: a call history is a log, and the call that just
 * came in is the one reception is looking for. `startedAt` can be null for an event that
 * arrived without one, so `createdAt` is the sort key with the id as the tiebreaker, which
 * keeps the cursor total.
 */
/** The calls the filters select, shared by the page and its count so the two cannot disagree. */
const whereFor = (filters: Omit<ListFilters, 'cursor' | 'take'>) => {
  const digits = (filters.search ?? '').replace(/[^\d]/g, '');

  return {
    organisationId: filters.organisationId,
    ...(filters.direction === undefined ? {} : { direction: filters.direction }),
    ...(filters.needsAttention === true
      ? {
          OR: [{ needsAttention: true }, { status: { in: [...UNANSWERED_CALL_STATUSES] } }],
        }
      : {}),
    ...(filters.status === undefined || filters.status.length === 0
      ? {}
      : { status: { in: [...filters.status] } }),
    ...(filters.from === undefined && filters.to === undefined
      ? {}
      : {
          startedAt: {
            ...(filters.from === undefined ? {} : { gte: filters.from }),
            ...(filters.to === undefined ? {} : { lt: filters.to }),
          },
        }),
    ...(filters.ownDoctorId === undefined
      ? {}
      : { appointment: { doctorId: filters.ownDoctorId } }),
    ...(digits.length < 2
      ? {}
      : {
          // The caller's number, not the clinic's: every row shares the agent number, so
          // matching both would return the whole table for any fragment of it.
          fromE164: { contains: digits },
        }),
  };
};

export const list = async (db: TenantDb, filters: ListFilters): Promise<readonly CallRow[]> =>
  db.call.findMany({
    where: whereFor(filters),
    select: CALL_SELECT,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: filters.take,
    ...(filters.cursor === undefined ? {} : { cursor: { id: filters.cursor }, skip: 1 }),
  });

/** How many calls the filters select across every page, for the heading of Call History. */
export const count = async (
  db: TenantDb,
  filters: Omit<ListFilters, 'cursor' | 'take'>,
): Promise<number> => db.call.count({ where: whereFor(filters) });

export const findById = async (
  db: TenantDb,
  organisationId: string,
  id: string,
): Promise<CallRow | null> =>
  db.call.findFirst({ where: { id, organisationId }, select: CALL_SELECT });

export type TranscriptTurnRow = {
  readonly role: CallTranscriptRole;
  readonly text: string;
};

export const transcriptFor = async (
  db: TenantDb,
  organisationId: string,
  callId: string,
): Promise<readonly TranscriptTurnRow[]> =>
  db.callTranscriptTurn.findMany({
    where: { organisationId, callId },
    select: { role: true, text: true },
    orderBy: [{ turnIndex: 'asc' }],
    // A long call is a few hundred turns. The bound stops one malformed ingest from
    // returning an unbounded response.
    take: 1_000,
  });

/**
 * The one patient whose number is exactly this, or null when it is none or several.
 *
 * NULL FOR SEVERAL IS THE POINT, and the schema says so where `calls.patient_id` is defined:
 * a family shares a number, so linking a call to whichever record sorted first would attach
 * one person's call to another person's history. The dashboard shows the number instead, and
 * a human can link it.
 */
export const solePatientByPhone = async (
  db: TenantDb,
  organisationId: string,
  phone: string,
): Promise<string | null> => {
  if (phone === '') {
    return null;
  }

  const rows = await db.patient.findMany({
    where: { organisationId, phone, deletedAt: null },
    select: { id: true },
    take: 2,
  });

  return rows.length === 1 ? (rows[0]?.id ?? null) : null;
};

/**
 * When each of these lines was first registered to a patient (2026-12-01), for telling a
 * patient's call from a new caller's in Call History. One query for a page of calls. A deleted
 * record does not count, as it does not when a call is linked.
 */
export const firstRegisteredByPhone = async (
  db: TenantDb,
  organisationId: string,
  phones: readonly string[],
): Promise<ReadonlyMap<string, Date>> => {
  const wanted = [...new Set(phones.filter((phone) => phone !== ''))];

  if (wanted.length === 0) {
    return new Map();
  }

  const rows = await db.patient.groupBy({
    by: ['phone'],
    where: { organisationId, phone: { in: wanted }, deletedAt: null },
    _min: { createdAt: true },
  });

  return new Map(
    rows.flatMap((row) => (row._min.createdAt === null ? [] : [[row.phone, row._min.createdAt]])),
  );
};

/**
 * Incoming calls from these lines in a window, for matching an AI booking to the call it was
 * made on (2026-11-30). Only what the match needs: the line, when the call ran, and whether a
 * recording is stored. The key itself is never selected.
 */
export const callsFromLinesBetween = async (
  db: TenantDb,
  organisationId: string,
  lines: readonly string[],
  from: Date,
  to: Date,
): Promise<
  readonly {
    readonly id: string;
    readonly fromE164: string;
    readonly startedAt: Date | null;
    readonly endedAt: Date | null;
    readonly hasRecording: boolean;
  }[]
> => {
  const rows = await db.call.findMany({
    where: {
      organisationId,
      direction: 'INBOUND',
      fromE164: { in: [...lines] },
      startedAt: { gte: from, lte: to },
    },
    select: { id: true, fromE164: true, startedAt: true, endedAt: true, recordingKey: true },
    orderBy: { startedAt: 'asc' },
    take: 500,
  });

  return rows.map((row) => ({
    id: row.id,
    fromE164: row.fromE164,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    hasRecording: row.recordingKey !== null,
  }));
};

/**
 * Fills a call's summary and caller name where they are still empty (2026-11-30), for the
 * backfill from stored events. Never overwrites: a value already there stays. Returns how many
 * of the two it wrote.
 */
export const fillOutputs = async (
  db: TenantDb,
  organisationId: string,
  externalCallId: string,
  outputs: { readonly summary: string | null; readonly callerName: string | null },
): Promise<number> => {
  const where = { organisationId, provider: 'SARVAM' as const, externalCallId };
  const summary =
    outputs.summary === null
      ? 0
      : (
          await db.call.updateMany({
            where: { ...where, summary: null },
            data: { summary: outputs.summary },
          })
        ).count;
  const callerName =
    outputs.callerName === null
      ? 0
      : (
          await db.call.updateMany({
            where: { ...where, callerName: null },
            data: { callerName: outputs.callerName },
          })
        ).count;

  return summary + callerName;
};

/** What the call led to and the appointment it concerns. Only ever fills an empty outcome. */
export const setOutcome = async (
  db: TenantDb,
  organisationId: string,
  callId: string,
  result: { readonly outcome: CallOutcome; readonly appointmentId: string },
): Promise<void> => {
  await db.call.updateMany({
    where: { id: callId, organisationId, outcome: 'NONE' },
    data: { outcome: result.outcome, appointmentId: result.appointmentId },
  });
};

/** Calls with no outcome, in every clinic, newest first. For the one-off backfill. Ids only. */
export const withoutOutcome = async (
  db: TenantDb,
  take: number,
): Promise<readonly { readonly id: string; readonly organisationId: string }[]> =>
  db.call.findMany({
    where: { outcome: 'NONE' },
    select: { id: true, organisationId: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take,
  });
