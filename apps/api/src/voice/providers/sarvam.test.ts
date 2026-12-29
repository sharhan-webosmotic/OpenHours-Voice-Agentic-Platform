import { afterEach, describe, expect, it, vi } from 'vitest';
import { inboundCallFinished } from './__fixtures__/inbound-call-finished.js';
import { internals, sarvamProvider } from './sarvam.js';
import { ProviderContractError } from '../provider.js';

// The analytics tests below need a configured Sarvam account; config.ts reads it at import.
vi.hoisted(() => {
  // config.ts reads the environment at import, so these must exist before it is loaded.
  process.env['SARVAM_API_KEY'] = 'unit-test-sarvam-key';
  process.env['SARVAM_ORG_ID'] = 'org-test';
  process.env['SARVAM_WORKSPACE_ID'] = 'ws-test';
});

/**
 * The Sarvam adapter against recorded payloads.
 *
 * THE FIXTURE IS SYNTHETIC AND BUILT FROM THE DOCUMENTED FIELD LIST in
 * `docs/sarvam-contract.md` section 3, not from a real call: no real call has happened yet.
 * That is stated here because it bounds what these tests prove. They prove the parser handles
 * the documented shape, the shape it is told to tolerate, and the shapes that would break it.
 * They cannot prove the documentation matches the provider.
 *
 * The step that closes that gap is the pilot call, after which the raw body in
 * `webhook_events.payload` is the thing to check this file against.
 */

describe('parsing the inbound call-finished webhook', () => {
  it('reads the documented payload', () => {
    const event = sarvamProvider.parseWebhook(inboundCallFinished);

    expect(event).toMatchObject({
      externalCallId: '20261102/int_fixture_0001',
      direction: 'INBOUND',
      fromE164: '+919876500001',
      toE164: '+918000000001',
      durationSeconds: 92,
    });
    expect(event.startedAt?.toISOString()).toBe('2026-11-02T06:30:00.000Z');
    expect(event.routing.deploymentId).toBe('dep_fixture_0001');
  });

  it('keeps the interaction id exactly as sent, slash and all', () => {
    const event = sarvamProvider.parseWebhook(inboundCallFinished);

    /**
     * `<YYYYMMDD>/<id>` with a real slash in it (contract section 1). Reformatting it to make
     * a URL convenient is how it stops matching the id the provider sends next time, so it is
     * stored verbatim and encoded at the point of use.
     */
    expect(event.externalCallId).toContain('/');
    expect(internals.idForPath(event.externalCallId)).toBe('20261102%2Fint_fixture_0001');
  });

  it('turns the transcript into attributed turns, in order', () => {
    const event = sarvamProvider.parseWebhook(inboundCallFinished);

    expect(event.transcript).toHaveLength(4);
    expect(event.transcript[0]).toEqual({
      role: 'AGENT',
      text: 'Good morning, this is the clinic. How can I help?',
    });
    expect(event.transcript[1]?.role).toBe('CALLER');
  });

  it('keeps each turn in the language it was spoken in, with English as the fallback (2026-12-04)', () => {
    const turns = internals.turns([
      {
        role: 'user',
        en_text: 'I want to meet Doctor Sudhir.',
        indic_text: 'डॉक्टर सुधीर से मिलना है।',
      },
      { role: 'assistant', en_text: 'Yes, certainly.' },
      { role: 'user', en_text: 'Tuesday works.', indic_text: '  ' },
    ]);

    expect(turns.map((turn) => turn.text)).toEqual([
      'डॉक्टर सुधीर से मिलना है।',
      'Yes, certainly.',
      'Tuesday works.',
    ]);
  });

  it('tolerates a field it has never seen', () => {
    // A provider adding a field must not take a clinic's telephone line off the air. Zod's
    // default for an object is to ignore unknown keys, which is this behaviour, and the test
    // exists so nobody "tightens" it to `.strict()` without the consequence being visible.
    const event = sarvamProvider.parseWebhook({
      ...inboundCallFinished,
      sentiment_score: 0.82,
      a_whole_new_object: { nested: true },
    });

    expect(event.externalCallId).toBe('20261102/int_fixture_0001');
  });

  it('accepts a payload with nothing but an interaction id', () => {
    // Everything else is optional on purpose: a payload missing its duration is still a call
    // that happened, and the id is the only field without which it cannot be deduplicated.
    const event = sarvamProvider.parseWebhook({ interaction_id: '20261102/bare' });

    expect(event.externalCallId).toBe('20261102/bare');
    expect(event.durationSeconds).toBeNull();
    expect(event.transcript).toEqual([]);
  });

  it('reads the echoed objects sent as null, as the first real call sent metadata', () => {
    const event = sarvamProvider.parseWebhook({
      ...inboundCallFinished,
      metadata: null,
      final_agent_variables: null,
      output_agent_variables: null,
    });

    expect(event.externalCallId).toBe('20261102/int_fixture_0001');
  });

  it('names the expected type of a refused field, and never its value', () => {
    const attempt = () =>
      sarvamProvider.parseWebhook({ ...inboundCallFinished, metadata: 'clinic +919876500001' });

    expect(attempt).toThrow('metadata (expected record)');
    expect(attempt).not.toThrow(/919876500001/);
  });

  it('refuses a payload with no interaction id, naming no field values', () => {
    const attempt = () => sarvamProvider.parseWebhook({ user_phone_number: '+919876500001' });

    expect(attempt).toThrow(ProviderContractError);
    // The message is logged, and a webhook body is full of patient data, so it may name the
    // FIELD and never the value.
    try {
      attempt();
    } catch (error) {
      expect((error as Error).message).not.toContain('919876500001');
    }
  });

  it('reads an outbound attempt as outbound rather than filing it as a call in', () => {
    const event = sarvamProvider.parseWebhook({
      ...inboundCallFinished,
      attempt_id: 'att_0001',
      status: 'connected',
    });

    // Outbound calls are not part of this phase, and one arriving at the inbound endpoint
    // must not be recorded as somebody ringing the clinic.
    expect(event.direction).toBe('OUTBOUND');
  });
});

describe('the agent output variables (2026-11-30)', () => {
  it('reads the summary and the name the caller gave from output_agent_variables', () => {
    const event = sarvamProvider.parseWebhook({
      ...inboundCallFinished,
      output_agent_variables: {
        call_summary: '  Caller asked to   book a follow-up for Monday. ',
        user_name: 'Test Caller',
      },
    });

    expect(event.outputs).toEqual({
      summary: 'Caller asked to book a follow-up for Monday.',
      callerName: 'Test Caller',
      needsAttention: false,
      attentionReason: null,
    });
  });

  it('falls back to final_agent_variables, and to caller_name', () => {
    const event = sarvamProvider.parseWebhook({
      ...inboundCallFinished,
      output_agent_variables: null,
      final_agent_variables: { call_summary: 'Asked about timings.', caller_name: 'Test Other' },
    });

    expect(event.outputs).toMatchObject({
      summary: 'Asked about timings.',
      callerName: 'Test Other',
    });
  });

  it('treats a missing, empty or non-text value as absent, and bounds a long one', () => {
    const event = sarvamProvider.parseWebhook({
      ...inboundCallFinished,
      output_agent_variables: { call_summary: 'x'.repeat(5000), user_name: { first: 'no' } },
      final_agent_variables: { user_name: '   ' },
    });

    expect(event.outputs.summary).toHaveLength(2000);
    expect(event.outputs.callerName).toBeNull();
    expect(sarvamProvider.parseWebhook(inboundCallFinished).outputs).toEqual({
      summary: null,
      callerName: null,
      needsAttention: false,
      attentionReason: null,
    });
  });
});

describe('a call the agent flagged as needing attention (D-037)', () => {
  it('reads a yes, in either spelling or as a boolean, with the reason', () => {
    for (const flag of ['yes', ' True ', true]) {
      const event = sarvamProvider.parseWebhook({
        ...inboundCallFinished,
        output_agent_variables: {
          needs_attention: flag,
          attention_reason: '  Asked about   Panchakarma availability. ',
        },
      });

      expect(event.outputs).toMatchObject({
        needsAttention: true,
        attentionReason: 'Asked about Panchakarma availability.',
      });
    }
  });

  it('reads anything else as no, so an unclear value never flags a call', () => {
    for (const flag of ['no', 'false', 'maybe', '', 1, null]) {
      const event = sarvamProvider.parseWebhook({
        ...inboundCallFinished,
        output_agent_variables: { needs_attention: flag },
      });

      expect(event.outputs.needsAttention).toBe(false);
    }
  });

  it('bounds the reason, and reads it from final_agent_variables too', () => {
    const event = sarvamProvider.parseWebhook({
      ...inboundCallFinished,
      output_agent_variables: null,
      final_agent_variables: { needs_attention: 'yes', attention_reason: 'x'.repeat(900) },
    });

    expect(event.outputs.needsAttention).toBe(true);
    expect(event.outputs.attentionReason).toHaveLength(300);
  });
});

describe('the awkward values a real payload will carry', () => {
  it('reads a duration sent as a string', () => {
    expect(internals.seconds('92')).toBe(92);
    expect(internals.seconds(92.4)).toBe(92);
    expect(internals.seconds('')).toBeNull();
    expect(internals.seconds('about a minute')).toBeNull();
  });

  it('turns an unparseable date into null rather than an invalid one', () => {
    // The contract states that `start_datetime` exists and not what format it is in. An
    // Invalid Date written to a timestamptz column either throws or stores 1970.
    expect(internals.instant('not a date')).toBeNull();
    expect(internals.instant(undefined)).toBeNull();
    expect(internals.instant('2026-11-02T06:30:00.000Z')?.getUTCFullYear()).toBe(2026);
  });

  it('turns a number it cannot normalise into an empty string, not a wrong number', () => {
    // `calls.from_e164` is NOT NULL and a call that happened is worth a row even when the
    // caller withheld their number. Empty cannot be confused with a real one.
    expect(internals.e164('+919876500001')).toBe('+919876500001');
    expect(internals.e164('anonymous')).toBe('');
    expect(internals.e164(undefined)).toBe('');
  });

  it('labels an unrecognised speaker as OTHER instead of dropping the turn', () => {
    expect(internals.role('assistant')).toBe('AGENT');
    expect(internals.role('user')).toBe('CALLER');
    // The contract does not enumerate the webhook's roles, and a turn whose speaker we
    // cannot label is still part of what was said.
    expect(internals.role('supervisor')).toBe('OTHER');
    expect(internals.role(undefined)).toBe('OTHER');
  });

  it('falls back to the indic text and drops a turn with no words at all', () => {
    const turns = internals.turns([
      { role: 'user', indic_text: 'मुझे अपॉइंटमेंट चाहिए' },
      { role: 'assistant', en_text: '   ' },
      { role: 'user' },
    ]);

    expect(turns).toHaveLength(1);
    expect(turns[0]?.text).toBe('मुझे अपॉइंटमेंट चाहिए');
  });
});

/**
 * The analytics calls, against the response shape Sarvam actually sent on 2026-11-26.
 *
 * Every value here is synthetic. The STRUCTURE is the real one: an `items` envelope, numbers
 * under `user_contact` and `bot_contact_identifier`, `null` for absent fields, and times with
 * no zone that are UTC (each was exactly 5:30 behind the IST clock in its call id).
 */

const agent = { appId: 'app-test' };

const row = (overrides: Record<string, unknown> = {}) => ({
  interaction_id: '20261125/aaaa1111-18:31:58-zz000001',
  user_identifier: 'f'.repeat(64),
  duration_in_seconds: 91,
  start_datetime: '2026-11-25T13:01:58',
  end_datetime: '2026-11-25T13:03:29',
  user_contact: '+919800000001',
  channel_direction: 'inbound',
  failure_reason: 'call_ended_by_user',
  ended_by: 'user',
  bot_contact_identifier: null,
  deployment_id: null,
  provider_identifier: null,
  audio_url: 'https://example.invalid/audio.wav',
  ...overrides,
});

const envelope = (items: readonly object[]) => ({
  items,
  total: items.length,
  limit: 1000,
  offset: 0,
  next_page_uri: '',
  prev_page_uri: '',
});

const answering = (body: unknown) => {
  const fetchMock = vi.fn((_url: string | URL) =>
    Promise.resolve(new Response(JSON.stringify(body), { status: 200 })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the interactions list', () => {
  it('reads the `items` envelope Sarvam sends, with null fields in a row', async () => {
    answering(envelope([row(), row({ interaction_id: '20261125/bbbb2222-18:40:00-zz000002' })]));

    const interactions = await sarvamProvider.listInteractions(agent, {
      from: new Date('2026-11-24T00:00:00Z'),
      to: new Date('2026-11-26T00:00:00Z'),
    });

    expect(interactions.map((interaction) => interaction.externalCallId)).toEqual([
      '20261125/aaaa1111-18:31:58-zz000001',
      '20261125/bbbb2222-18:40:00-zz000002',
    ]);
  });

  it('reads the caller from `user_contact`, the list’s name for it', async () => {
    answering(envelope([row()]));

    const [interaction] = await sarvamProvider.listInteractions(agent, {
      from: new Date('2026-11-24T00:00:00Z'),
      to: new Date('2026-11-26T00:00:00Z'),
    });

    expect(interaction?.fromE164).toBe('+919800000001');
    expect(interaction?.toE164).toBeNull();
  });

  it('reads a time with no zone as UTC, whatever zone the server is in', async () => {
    answering(envelope([row()]));

    const [interaction] = await sarvamProvider.listInteractions(agent, {
      from: new Date('2026-11-24T00:00:00Z'),
      to: new Date('2026-11-26T00:00:00Z'),
    });

    expect(interaction?.startedAt?.toISOString()).toBe('2026-11-25T13:01:58.000Z');
    expect(interaction?.durationSeconds).toBe(91);
  });

  it('still reads a bare array, the shape accepted before the real one was seen', async () => {
    answering([row()]);

    const interactions = await sarvamProvider.listInteractions(agent, {
      from: new Date('2026-11-24T00:00:00Z'),
      to: new Date('2026-11-26T00:00:00Z'),
    });

    expect(interactions).toHaveLength(1);
  });

  it('refuses an envelope it does not know, rather than reading nothing as no calls', async () => {
    answering({ results: [row()] });

    await expect(
      sarvamProvider.listInteractions(agent, {
        from: new Date('2026-11-24T00:00:00Z'),
        to: new Date('2026-11-26T00:00:00Z'),
      }),
    ).rejects.toThrow(/did not match/);
  });
});

describe('who ended the call', () => {
  const enderFrom = async (overrides: Record<string, unknown>) => {
    answering(envelope([row(overrides)]));
    const [interaction] = await sarvamProvider.listInteractions(agent, {
      from: new Date('2026-11-24T00:00:00Z'),
      to: new Date('2026-11-26T00:00:00Z'),
    });
    return interaction?.endedBy;
  };

  it.each([
    [{ ended_by: 'user' }, 'CALLER'],
    [{ ended_by: 'USER_ENDS' }, 'CALLER'],
    [{ ended_by: 'AGENT_ENDS' }, 'AGENT'],
    [{ ended_by: 'agent' }, 'AGENT'],
    [{ ended_by: 'bot', failure_reason: null }, 'AGENT'],
  ])('reads %o as %s', async (overrides, expected) => {
    expect(await enderFrom(overrides)).toBe(expected);
  });

  it('falls back to the failure reason when `ended_by` is missing', async () => {
    expect(await enderFrom({ ended_by: null, failure_reason: 'call_ended_by_user' })).toBe(
      'CALLER',
    );
  });

  it('calls a value that names neither side OTHER, never a guess', async () => {
    expect(await enderFrom({ ended_by: 'NETWORK_DROP', failure_reason: null })).toBe('OTHER');
    expect(await enderFrom({ ended_by: 'user_or_agent', failure_reason: null })).toBe('OTHER');
  });

  it('is null when Sarvam says nothing', async () => {
    expect(await enderFrom({ ended_by: null, failure_reason: null })).toBeNull();
    expect(await enderFrom({ ended_by: '  ', failure_reason: undefined })).toBeNull();
  });
});

describe('looking up one call', () => {
  it('searches around the time it is given, not around now', async () => {
    const fetchMock = answering(envelope([row()]));
    const around = new Date('2026-11-25T13:03:00Z');

    const found = await sarvamProvider.getInteraction(
      agent,
      '20261125/aaaa1111-18:31:58-zz000001',
      around,
    );

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(found?.externalCallId).toBe('20261125/aaaa1111-18:31:58-zz000001');
    // Six hours before to one after, as `getInteraction` builds it.
    expect(url.searchParams.get('start_datetime')).toBe('2026-11-25T07:03:00.000Z');
    expect(url.searchParams.get('end_datetime')).toBe('2026-11-25T14:03:00.000Z');
  });
});
