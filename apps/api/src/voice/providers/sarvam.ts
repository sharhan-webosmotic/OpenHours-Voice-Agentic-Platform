import { z } from 'zod';
import { normalisePhone } from '@clinicai/shared';
import { config } from '../../config.js';
import { timedExternalCall } from '../../common/external-call.js';
import {
  ProviderContractError,
  ProviderNotConfiguredError,
  type CallEnder,
  type CallEvent,
  type CallTranscriptTurn,
  type ProviderAgentRef,
  type ProviderInteraction,
  type VoiceProvider,
} from '../provider.js';

/**
 * The only file that knows what Sarvam's payloads look like.
 *
 * Written strictly from `docs/sarvam-contract.md`, which was read from Sarvam's own
 * documentation on 2026-10-27. Where that document says UNKNOWN, this file either does not
 * rely on the thing or says so in a comment. Nothing here is inferred from what a payload
 * "probably" contains.
 *
 * ─── PROVISIONAL UNTIL THE FIRST REAL CALL ──────────────────────────────────────
 *
 * The contract itself records a documentation inconsistency (`phone_numbers[]` in examples
 * against `agent_phone_number` in the schema, section 3) and gives no sample payload for a
 * tool request. So the parser is built to TOLERATE: unknown fields are ignored rather than
 * refused, every field the platform does not strictly need is optional, and the raw body is
 * stored next to the parsed form in `webhook_events.payload`. After the pilot call, that
 * stored payload is the evidence to check this file against, which is the step
 * `docs/features/pilot-clinic.md` owns.
 *
 * ─── WHY ZOD RATHER THAN CASTS ──────────────────────────────────────────────────
 *
 * The body arrives from an unauthenticated POST (D-006: Sarvam documents no signature). It is
 * hostile input, not a typed object, so it is parsed before anything reads a property.
 */

/**
 * `.passthrough()` IS NOT USED AND NEITHER IS `.strict()`.
 *
 * Zod's default for an object is to ignore keys it does not describe, which is exactly the
 * behaviour wanted here: a new Sarvam field cannot fail a clinic's webhook, and it cannot
 * reach our code either. `.strict()` would reject the first field they add; `.passthrough()`
 * would carry unvalidated values deeper in.
 */
/**
 * BOUNDS ON EVERYTHING, because the webhook payload is now stored and used as it arrives
 * (D-006): there is no provider re-read in front of it, so this schema is the whole of what
 * stands between an unauthenticated body and the database. The limits are generous for a
 * real call and refuse a body built to fill a table. A turn is a sentence or a paragraph of
 * speech; 2,000 of them is hours of conversation.
 */
const LIMITS = {
  identifier: 200,
  phone: 32,
  datetime: 64,
  role: 32,
  turnText: 20_000,
  turns: 2_000,
  /** A day, in seconds. A duration beyond it is not a telephone call. */
  durationSeconds: 86_400,
} as const;

const bounded = (max: number) => z.string().max(max);

const transcriptTurnSchema = z.object({
  role: bounded(LIMITS.role).optional(),
  en_text: bounded(LIMITS.turnText).optional(),
  indic_text: bounded(LIMITS.turnText).optional(),
});

/**
 * The inbound call-finished webhook, from contract section 3.
 *
 * ONLY `interaction_id` IS REQUIRED. Everything else is optional, because it is the
 * idempotency key and the one field without which the event cannot be stored, deduplicated
 * or re-read. A payload missing a duration is still a call that happened; a payload missing
 * its identifier is not an event we can reason about at all.
 */
const inboundWebhookSchema = z.object({
  interaction_id: z
    .string()
    .trim()
    .min(1)
    .max(LIMITS.identifier)
    // Printable ASCII: it becomes part of a unique index key and of a provider URL path.
    .regex(/^[\x21-\x7E]+$/),
  app_id: bounded(LIMITS.identifier).optional(),
  app_version: z.union([z.number().int().nonnegative(), bounded(LIMITS.identifier)]).optional(),
  deployment_id: bounded(LIMITS.identifier).optional(),
  user_phone_number: bounded(LIMITS.phone).optional(),
  agent_phone_number: bounded(LIMITS.phone).optional(),
  duration: z
    .union([z.number().nonnegative().max(LIMITS.durationSeconds), bounded(LIMITS.phone)])
    .optional(),
  start_datetime: bounded(LIMITS.datetime).optional(),
  end_datetime: bounded(LIMITS.datetime).optional(),
  interaction_transcript: z.array(transcriptTurnSchema).max(LIMITS.turns).optional(),
  /**
   * Echoed back from `webhook_config.metadata`. OUR data, returning unauthenticated.
   *
   * NULLISH, NOT OPTIONAL: the first real call (2026-11-23) was refused at `metadata`
   * because a deployment with no webhook metadata sends the key as null rather than leaving
   * it out. Refusing that dropped the whole call record, and null carries no claim to check.
   * The two variable maps are the same kind of echoed object and get the same tolerance.
   */
  metadata: z.record(z.string(), z.unknown()).nullish(),
  final_agent_variables: z.record(z.string(), z.unknown()).nullish(),
  output_agent_variables: z.record(z.string(), z.unknown()).nullish(),
  /** Present on an outbound attempt's completion webhook (contract section 4). */
  attempt_id: bounded(LIMITS.identifier).optional(),
  status: bounded(LIMITS.identifier).optional(),
  failure_reason: bounded(LIMITS.identifier).optional(),
});

/**
 * What kind of mismatch an issue is, without the value that caused it.
 *
 * A refused body is neither stored nor logged, so this is all a refusal leaves behind. The
 * field name alone could not say whether Sarvam sent null, a string or an array where we
 * expected an object, and finding out cost a second real call. The issue CODE and the
 * EXPECTED type are schema facts. The zod message is deliberately not used: for some codes
 * it is built from the input.
 */
const issueKind = (issue: z.core.$ZodIssue): string =>
  issue.code === 'invalid_type' ? `expected ${issue.expected}` : issue.code;

/** How much of an output variable is kept: enough for its purpose, never a whole transcript. */
const OUTPUT_LIMITS = { summary: 2000, name: 120, reason: 300 } as const;

/**
 * One of the agent's output variables as text, or null (2026-11-30).
 *
 * Sarvam puts them in `output_agent_variables`; `final_agent_variables` is read as well, since
 * which of the two carries them is not documented. The first of `keys` that holds text wins.
 * UNTRUSTED: a model wrote it from the conversation, so only a string is taken, its whitespace
 * collapsed and its length bounded, and anything else is treated as absent.
 */
const outputText = (
  body: {
    readonly output_agent_variables?: Record<string, unknown> | null | undefined;
    readonly final_agent_variables?: Record<string, unknown> | null | undefined;
  },
  keys: readonly string[],
  max: number,
): string | null => {
  for (const source of [body.output_agent_variables, body.final_agent_variables]) {
    for (const key of keys) {
      const value = source?.[key];
      if (typeof value === 'string') {
        const text = value.replace(/\s+/g, ' ').trim().slice(0, max);
        if (text !== '') {
          return text;
        }
      }
    }
  }
  return null;
};

/**
 * One of the agent's output variables as a yes, or false (D-037).
 *
 * A model fills it, so a boolean or the words "true" and "yes" are read as yes, and anything
 * else, absent included, is no. Erring to no keeps an unclear value from flagging every call.
 */
const outputFlag = (
  body: {
    readonly output_agent_variables?: Record<string, unknown> | null | undefined;
    readonly final_agent_variables?: Record<string, unknown> | null | undefined;
  },
  keys: readonly string[],
): boolean =>
  [body.output_agent_variables, body.final_agent_variables].some((source) =>
    keys.some((key) => {
      const value = source?.[key];
      return (
        value === true ||
        (typeof value === 'string' && ['true', 'yes'].includes(value.trim().toLowerCase()))
      );
    }),
  );

/** An instant Sarvam sent as a string, or null. Never a wrong date: unparseable is null. */
const instant = (value: string | undefined): Date | null => {
  if (value === undefined || value.trim() === '') {
    return null;
  }

  /**
   * NO ZONE MEANS UTC (2026-11-26). The interactions list sends `2026-11-23T06:18:09` with no
   * offset, and `new Date` reads that in the server's own zone, which put every time 5.5 hours
   * out on a machine in India. Checked against the call ids, which carry the IST clock: each
   * list time is exactly 5:30 behind its id. The webhook's times carry an offset and are read
   * as they are.
   */
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim()) ? value : `${value.trim()}Z`;
  const parsed = new Date(zoned);

  /**
   * The contract does not state the format of `start_datetime`, only that it exists. So an
   * unparseable value becomes null rather than an Invalid Date that would be written to a
   * timestamptz column and fail, or worse, be stored as 1970.
   */
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const seconds = (value: number | string | undefined): number | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.round(value) : null;
  }

  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : null;
};

/**
 * A phone number as E.164, or the empty string.
 *
 * `calls.from_e164` and `to_e164` are NOT NULL, and a call that happened is a row worth
 * keeping even when the provider sent a number we cannot normalise (a withheld caller id,
 * for instance). The empty string is the honest value for "the provider did not give us a
 * usable number", and it cannot be confused with a real one.
 */
const e164 = (value: string | undefined): string => {
  if (value === undefined || value.trim() === '') {
    return '';
  }

  const result = normalisePhone(value);
  return result.ok ? result.e164 : '';
};

/**
 * Sarvam's `role` values, mapped onto ours.
 *
 * The contract gives `assistant` and `user` for the transcripts endpoint (section 5) and
 * does not enumerate them for the webhook's `interaction_transcript` (section 3). Anything
 * unrecognised becomes `OTHER` rather than being dropped: a turn whose speaker we cannot
 * label is still part of what was said, and silently discarding it would make the transcript
 * a clinician reads differ from the conversation that happened.
 */
const role = (value: string | undefined): CallTranscriptTurn['role'] => {
  switch (value?.toLowerCase()) {
    case 'assistant':
    case 'agent':
    case 'bot':
      return 'AGENT';
    case 'user':
    case 'caller':
    case 'customer':
      return 'CALLER';
    default:
      return 'OTHER';
  }
};

const nonBlank = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === '' ? undefined : value;

const turns = (
  raw: readonly z.infer<typeof transcriptTurnSchema>[] | undefined,
): readonly CallTranscriptTurn[] =>
  (raw ?? [])
    .map((turn) => ({
      role: role(turn.role),
      /**
       * `indic_text` is what was said and `en_text` its English rendering (section 3). THE
       * ORIGINAL IS STORED (2026-12-04): a call held in Hindi reads in Hindi, as it does in
       * Sarvam's own call log, because the English rendering is a translation and loses what
       * the caller actually said. English is the fallback for a turn with no original, and a
       * turn whose original is blank falls through to it rather than being dropped.
       */
      text: (nonBlank(turn.indic_text) ?? turn.en_text ?? '').trim(),
    }))
    .filter((turn) => turn.text !== '');

const parseWebhook = (raw: unknown): CallEvent => {
  const result = inboundWebhookSchema.safeParse(raw);

  if (!result.success) {
    /**
     * The MESSAGE names the problem and never the payload. A webhook body is full of
     * patient data, and this error is logged.
     */
    throw new ProviderContractError(
      `sarvam webhook failed validation at: ${result.error.issues
        .map((issue) => `${issue.path.join('.') || '(root)'} (${issueKind(issue)})`)
        .join(', ')}`,
    );
  }

  const body = result.data;
  const claimed = body.metadata?.['clinic_id'];

  return {
    externalCallId: body.interaction_id,
    /**
     * `attempt_id` is the marker of an outbound attempt (contract section 4): the inbound
     * webhook has no such field. Outbound calls are not part of this phase, but an outbound
     * webhook arriving at this endpoint must not be filed as an inbound call, so the
     * direction is read rather than assumed.
     */
    direction: body.attempt_id === undefined ? 'INBOUND' : 'OUTBOUND',
    fromE164: e164(body.user_phone_number),
    toE164: e164(body.agent_phone_number),
    startedAt: instant(body.start_datetime),
    endedAt: instant(body.end_datetime),
    durationSeconds: seconds(body.duration),
    routing: {
      deploymentId: body.deployment_id ?? null,
      agentNumber: e164(body.agent_phone_number) === '' ? null : e164(body.agent_phone_number),
      claimedClinicId: typeof claimed === 'string' ? claimed : null,
    },
    transcript: turns(body.interaction_transcript),
    outputs: {
      summary: outputText(body, ['call_summary'], OUTPUT_LIMITS.summary),
      callerName: outputText(body, ['user_name', 'caller_name'], OUTPUT_LIMITS.name),
      needsAttention: outputFlag(body, ['needs_attention']),
      attentionReason: outputText(body, ['attention_reason'], OUTPUT_LIMITS.reason),
    },
  };
};

/**
 * The analytics path for one app, from contract section 1.
 *
 * ANALYTICS USES A DIFFERENT PATH SHAPE from the other services: `/v1/{org}/{ws}/{app}/...`
 * rather than `/v1/orgs/{org}/workspaces/{ws}/...`. Getting that wrong is a 404 that looks
 * like a missing interaction, so it is written once, here.
 */
const analyticsUrl = (agent: ProviderAgentRef, suffix: string): string => {
  const org = config.SARVAM_ORG_ID;
  const workspace = config.SARVAM_WORKSPACE_ID;

  if (config.SARVAM_API_KEY === undefined) {
    throw new ProviderNotConfiguredError('SARVAM_API_KEY');
  }
  if (org === undefined) {
    throw new ProviderNotConfiguredError('SARVAM_ORG_ID');
  }
  if (workspace === undefined) {
    throw new ProviderNotConfiguredError('SARVAM_WORKSPACE_ID');
  }

  return `${config.SARVAM_ANALYTICS_BASE_URL}/v1/${org}/${workspace}/${agent.appId}/${suffix}`;
};

/**
 * `interaction_id` CONTAINS A SLASH and must survive the trip.
 *
 * It is `<YYYYMMDD>/<id>` (contract section 1), and the contract says an id without a slash
 * is answered with a 400. `encodeURIComponent` turns the slash into `%2F`, which is what the
 * document says to send; leaving it bare would make the server read it as another path
 * segment.
 */
const idForPath = (externalCallId: string): string => encodeURIComponent(externalCallId);

export const sarvamHeaders = (): Record<string, string> => {
  if (config.SARVAM_API_KEY === undefined) {
    throw new ProviderNotConfiguredError('SARVAM_API_KEY');
  }

  // `X-API-Key`, and not a bearer token: the contract is explicit that analytics does not
  // accept one (section 1).
  return { 'X-API-Key': config.SARVAM_API_KEY, accept: 'application/json' };
};

/**
 * One row of the interactions list.
 *
 * NULLISH, NOT OPTIONAL (2026-11-26). Real rows send `null` for fields they have no value
 * for (`bot_contact_identifier` was one), and a single `null` against `.optional()` failed
 * the whole list, so no call could be caught up or verified.
 *
 * THE NUMBERS ARE `user_contact` AND `bot_contact_identifier` in the list, where the webhook
 * calls them `user_phone_number` and `agent_phone_number`. Both spellings are read.
 */
const interactionSchema = z.object({
  interaction_id: z.string().min(1),
  start_datetime: z.string().nullish(),
  end_datetime: z.string().nullish(),
  duration_in_seconds: z.union([z.number(), z.string()]).nullish(),
  channel_direction: z.string().nullish(),
  user_phone_number: z.string().nullish(),
  user_contact: z.string().nullish(),
  agent_phone_number: z.string().nullish(),
  bot_contact_identifier: z.string().nullish(),
  ended_by: z.string().nullish(),
  failure_reason: z.string().nullish(),
});

/**
 * The list endpoint's envelope. `{ items, total, limit, offset, ... }` is what Sarvam sends
 * (observed 2026-11-26); the other three were accepted before it was seen, and are kept so
 * a change back is not another outage.
 */
const interactionListSchema = z.union([
  z.object({ items: z.array(interactionSchema) }),
  z.array(interactionSchema),
  z.object({ interactions: z.array(interactionSchema) }),
  z.object({ data: z.array(interactionSchema) }),
]);

const phoneOf = (value: string | null | undefined): string | null =>
  value === null || value === undefined ? null : e164(value);

/**
 * Who ended the call, from Sarvam's words for it.
 *
 * THE EXACT VALUES ARE NOT DOCUMENTED. The dashboard's End Reason column shows `USER_ENDS` and
 * `AGENT_ENDS` (seen 2026-12-29), and an earlier reading of the API gave `ended_by: "user"` with
 * `failure_reason: "call_ended_by_user"`. So the words are matched, not the whole value, and
 * `ended_by` is read first with `failure_reason` as the fallback. Anything that names neither
 * side is `OTHER`, never a guess.
 */
const enderOf = (
  endedBy: string | null | undefined,
  failureReason: string | null | undefined,
): CallEnder | null => {
  const said = [endedBy, failureReason].find(
    (value): value is string => typeof value === 'string' && value.trim() !== '',
  );

  if (said === undefined) {
    return null;
  }

  const words = said.toLowerCase();
  const caller = /user|caller|customer/.test(words);
  const agent = /agent|bot|assistant/.test(words);

  return caller === agent ? 'OTHER' : caller ? 'CALLER' : 'AGENT';
};

const toInteraction = (row: z.infer<typeof interactionSchema>): ProviderInteraction => ({
  externalCallId: row.interaction_id,
  startedAt: instant(row.start_datetime ?? undefined),
  endedAt: instant(row.end_datetime ?? undefined),
  durationSeconds: seconds(row.duration_in_seconds ?? undefined),
  direction: row.channel_direction?.toLowerCase() === 'outbound' ? 'OUTBOUND' : 'INBOUND',
  fromE164: phoneOf(row.user_phone_number ?? row.user_contact),
  toE164: phoneOf(row.agent_phone_number ?? row.bot_contact_identifier),
  endedBy: enderOf(row.ended_by, row.failure_reason),
  failureReason: row.failure_reason ?? null,
});

const rowsOf = (parsed: z.infer<typeof interactionListSchema>) =>
  Array.isArray(parsed)
    ? parsed
    : 'items' in parsed
      ? parsed.items
      : 'interactions' in parsed
        ? parsed.interactions
        : parsed.data;

/** A JSON GET against analytics, with the provider's error detail surfaced and no PHI logged. */
const getJson = async (url: string): Promise<unknown> =>
  timedExternalCall(
    { service: 'sarvam', operation: 'analytics-get', fields: { path: new URL(url).pathname } },
    async () => {
      const response = await fetch(url, { headers: sarvamHeaders() });

      if (!response.ok) {
        /**
         * The STATUS and the URL's path, never the body: an error body from a provider that
         * holds patient data may quote the patient. The contract says 429 carries `Retry-After`
         * and 5xx should be retried with backoff, which is the job's business rather than this
         * function's, so the status is in the message for it to read.
         */
        throw new ProviderContractError(
          `sarvam analytics answered ${String(response.status)} for ${new URL(url).pathname}`,
        );
      }

      return response.json();
    },
  );

const listInteractions = async (
  agent: ProviderAgentRef,
  window: { readonly from: Date; readonly to: Date },
): Promise<readonly ProviderInteraction[]> => {
  const url = new URL(analyticsUrl(agent, 'interactions'));
  url.searchParams.set('start_datetime', window.from.toISOString());
  url.searchParams.set('end_datetime', window.to.toISOString());
  // 1000 is the documented maximum (section 5). The catch-up job's window is hours, so a
  // clinic would have to place more than a thousand calls in it to need a second page.
  url.searchParams.set('limit', '1000');

  const parsed = interactionListSchema.safeParse(await getJson(url.toString()));

  if (!parsed.success) {
    throw new ProviderContractError(
      'sarvam interactions list did not match any documented or plausible envelope',
    );
  }

  return rowsOf(parsed.data).map(toInteraction);
};

/**
 * One interaction, by listing the window around it.
 *
 * THERE IS NO DOCUMENTED SINGLE-INTERACTION ENDPOINT (contract section 5 lists transcripts,
 * recordings, interactions and attempts). So the authoritative re-read that D-006 relies on
 * is a filtered list, and the window has to come from the payload we are trying to verify.
 * That is weaker than a direct read and it is still the strongest thing available: a forged
 * payload would have to name an interaction that genuinely exists in the clinic's own
 * workspace, in the window it claims.
 *
 * Question 3 in the contract's own list is what would replace this.
 */
const getInteraction = async (
  agent: ProviderAgentRef,
  externalCallId: string,
  around: Date = new Date(),
): Promise<ProviderInteraction | null> => {
  const from = new Date(around.getTime() - 6 * 60 * 60 * 1000);
  const to = new Date(around.getTime() + 60 * 60 * 1000);

  const interactions = await listInteractions(agent, { from, to });

  return interactions.find((row) => row.externalCallId === externalCallId) ?? null;
};

const fetchRecording = async (
  agent: ProviderAgentRef,
  externalCallId: string,
): Promise<{ readonly bytes: Uint8Array; readonly contentType: string } | null> => {
  const url = analyticsUrl(agent, `recordings/${idForPath(externalCallId)}`);

  return timedExternalCall(
    { service: 'sarvam', operation: 'recording-get', fields: { path: new URL(url).pathname } },
    async () => {
      const response = await fetch(url, {
        headers: { 'X-API-Key': config.SARVAM_API_KEY ?? '', accept: 'audio/wav' },
      });

      if (response.status === 404) {
        // No recording for this interaction. A real answer, not a failure: consent may have been
        // declined, or the call may have ended before anything was recorded.
        return null;
      }

      if (!response.ok) {
        throw new ProviderContractError(
          `sarvam recording answered ${String(response.status)} for ${new URL(url).pathname}`,
        );
      }

      /**
       * READ INTO MEMORY, NOT STREAMED THROUGH US. D-007 bans streaming a response through the
       * API, and this is a job rather than a route, so it buffers the file and writes it to
       * object storage. A call recording is minutes of mono speech, on the order of a few
       * megabytes; the job runs one at a time.
       */
      const bytes = new Uint8Array(await response.arrayBuffer());

      if (bytes.byteLength === 0) {
        throw new ProviderContractError('sarvam recording was empty');
      }

      return {
        bytes,
        contentType: response.headers.get('content-type') ?? 'audio/wav',
      };
    },
  );
};

export const sarvamProvider: VoiceProvider = {
  name: 'SARVAM',
  parseWebhook,
  // `around` passed on: dropping it searched the six hours before NOW, so a call older than
  // that could never be verified however long the job kept trying.
  getInteraction: (agent, externalCallId, around) => getInteraction(agent, externalCallId, around),
  listInteractions,
  fetchRecording,
};

/** Exported for the adapter's own contract tests, which drive the parser directly. */
export const internals = { parseWebhook, idForPath, e164, instant, seconds, role, turns };
