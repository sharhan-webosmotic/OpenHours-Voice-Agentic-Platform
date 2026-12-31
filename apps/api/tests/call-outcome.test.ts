import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody } from '../src/test-support/http.js';
import { backfillCallOutcomes } from '../src/voice/call-outcome.js';
import { catchUpInteractions, processWebhookEvent } from '../src/voice/ingest.service.js';
import { inboundCallFinished } from '../src/voice/providers/__fixtures__/inbound-call-finished.js';
import type { ProviderInteraction, VoiceProvider } from '../src/voice/provider.js';
import { sarvamProvider } from '../src/voice/providers/sarvam.js';
import { markHoursCollected, nextBookableLocal } from './support/clinic-schedule.js';
import { asPlatform, disconnectAll, mintToolSecret, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';

/**
 * A CALL AND WHAT IT LED TO (2026-12-30). The Call logs report read "Led to a booking: 0" in a
 * week the agent had booked in, because nothing ever joined a call to its booking.
 *
 * Driven end to end: the agent's own tool endpoints change the diary, the call-finished event
 * is processed as the job does, and the report is read as the owner reads it.
 */

const PASSWORD = 'correct-horse-battery-staple';
const app = createApp({ readiness: () => Promise.resolve() });

let clinic: OrganisationGraph;
let other: OrganisationGraph;
let secret = '';
let ownerEmail = '';

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'CallOutcome');
    other = await createOrganisationGraph(tx, 'CallOutcomeOther');
    await markHoursCollected(tx, clinic.organisationId);
    secret = await mintToolSecret(tx, clinic.organisationId);

    const id = uuidV7();
    ownerEmail = `outcome.owner.${id.slice(-8)}@test.invalid`;
    await tx.user.create({
      data: {
        id,
        organisationId: clinic.organisationId,
        email: ownerEmail,
        passwordHash,
        fullName: 'Outcome Owner',
        role: 'CLINIC_OWNER',
        status: 'ACTIVE',
      },
    });
  });
}, 180_000);

afterAll(async () => {
  await disconnectAll();
});

let lines = 0;
/** A line no other test uses, so each test's calls are its own. */
const newLine = (): string => `+9198124${String((lines += 1)).padStart(5, '0')}`;

const tool = async (path: string, body: object): Promise<string> => {
  const response = await request(app)
    .post(`/voice/tools/${path}`)
    .set('Authorization', `Bearer ${secret}`)
    .send(body);
  const envelope = jsonBody<{
    ok: boolean;
    message: string;
    data: { appointmentId: string } | null;
  }>(response);

  if (!envelope.ok || envelope.data === null) {
    throw new Error(`${path} refused: ${envelope.message}`);
  }
  return envelope.data.appointmentId;
};

const book = async (line: string): Promise<string> =>
  tool('book', { callerNumber: line, fullName: 'Synthetic Caller', ...nextBookableLocal() });

const ownerToken = async (): Promise<string> => {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: ownerEmail, password: PASSWORD });
  return jsonBody<{ accessToken: string }>(response).accessToken;
};

/** The call-finished event for a call over these moments, stored and processed as the job does. */
const finishCall = async (
  line: string,
  startedAt: Date,
  endedAt: Date,
  organisationId = clinic.organisationId,
): Promise<string> => {
  const interactionId = `20261230/outcome_${uuidV7()}`;
  const eventId = uuidV7();

  await asPlatform(ownerClient(), (tx) =>
    tx.webhookEvent.create({
      data: {
        id: eventId,
        organisationId,
        provider: 'SARVAM',
        externalEventId: interactionId,
        eventType: 'call.finished',
        payload: {
          ...inboundCallFinished,
          interaction_id: interactionId,
          user_phone_number: line,
          start_datetime: startedAt.toISOString(),
          end_datetime: endedAt.toISOString(),
          duration: Math.max(1, Math.round((endedAt.getTime() - startedAt.getTime()) / 1000)),
        } as never,
      },
    }),
  );
  await processWebhookEvent(eventId);

  return interactionId;
};

/** Runs `during` on a call from this line, and answers the call it became. */
const onCall = async (line: string, during: () => Promise<unknown>): Promise<string> => {
  const startedAt = new Date(Date.now() - 1_000);
  await during();
  return finishCall(line, startedAt, new Date());
};

/** `onCall` starts a second early, so one caller's next call must start later than that. */
const betweenCalls = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1_500));

const callOf = async (externalCallId: string) =>
  asPlatform(ownerClient(), (tx) =>
    tx.call.findFirstOrThrow({
      where: { externalCallId },
      select: { id: true, outcome: true, appointmentId: true },
    }),
  );

const minutesAgo = (minutes: number): Date => new Date(Date.now() - minutes * 60_000);

describe('a finished call is linked to what the agent did on it', () => {
  it('is a booking, linked to the appointment, and audited by ids alone', async () => {
    const line = newLine();
    let appointmentId = '';
    const call = await callOf(
      await onCall(line, async () => {
        appointmentId = await book(line);
      }),
    );

    expect(call).toMatchObject({ outcome: 'BOOKED', appointmentId });

    const audit = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { action: 'call.outcome_recorded', entityId: call.id },
        select: { metadata: true, organisationId: true },
      }),
    );
    expect(audit).toEqual({
      organisationId: clinic.organisationId,
      metadata: { outcome: 'BOOKED', appointmentId, actorSource: 'VOICE_AGENT' },
    });
  });

  it('is a move or a cancellation on the calls that only did that', async () => {
    const line = newLine();
    await onCall(line, () => book(line));

    await betweenCalls();
    let movedTo = '';
    const moved = await callOf(
      await onCall(line, async () => {
        movedTo = await tool('reschedule', { callerNumber: line, ...nextBookableLocal() });
      }),
    );
    expect(moved).toMatchObject({ outcome: 'RESCHEDULED', appointmentId: movedTo });

    await betweenCalls();
    const cancelled = await callOf(
      await onCall(line, () => tool('cancel', { callerNumber: line })),
    );
    expect(cancelled).toMatchObject({ outcome: 'CANCELLED', appointmentId: movedTo });
  });

  it('stays unmarked when the caller only asked something', async () => {
    const line = newLine();
    await onCall(line, () => book(line));

    // The same caller, on a call that ended well before that booking was made.
    const earlier = await callOf(await finishCall(line, minutesAgo(20), minutesAgo(18)));
    expect(earlier).toMatchObject({ outcome: 'NONE', appointmentId: null });
  });

  it('never takes a booking made for somebody else on the line at the same moment', async () => {
    const [booking, asking] = [newLine(), newLine()];
    const startedAt = new Date(Date.now() - 1_000);
    await book(booking);
    const endedAt = new Date();

    expect(await callOf(await finishCall(asking, startedAt, endedAt))).toMatchObject({
      outcome: 'NONE',
      appointmentId: null,
    });
    expect((await callOf(await finishCall(booking, startedAt, endedAt))).outcome).toBe('BOOKED');
  });

  it('never reaches another clinic’s booking, on the same line at the same moment', async () => {
    const line = newLine();
    const startedAt = new Date(Date.now() - 1_000);
    await book(line);

    const theirs = await finishCall(line, startedAt, new Date(), other.organisationId);
    expect(await callOf(theirs)).toMatchObject({ outcome: 'NONE', appointmentId: null });
  });

  it('does not count what the front desk did while the patient was on the phone', async () => {
    const line = newLine();
    let appointmentId = '';
    await onCall(line, async () => {
      appointmentId = await book(line);
    });
    const token = await ownerToken();

    await betweenCalls();
    const call = await callOf(
      await onCall(line, async () => {
        const response = await request(app)
          .post(`/api/v1/appointments/${appointmentId}/cancel`)
          .set('Authorization', `Bearer ${token}`)
          .send({ reason: 'Cancelled at the desk' });
        expect(response.status).toBeLessThan(300);
      }),
    );
    expect(call).toMatchObject({ outcome: 'NONE', appointmentId: null });
  });
});

describe('calls that were not linked when they ended', () => {
  const unlink = async (externalCallId: string): Promise<void> => {
    await asPlatform(ownerClient(), (tx) =>
      tx.call.updateMany({
        where: { externalCallId },
        data: { outcome: 'NONE', appointmentId: null },
      }),
    );
  };

  it('are linked by the backfill, which leaves the rest alone and is safe to repeat', async () => {
    const line = newLine();
    const booked = await onCall(line, () => book(line));
    const asked = await finishCall(newLine(), minutesAgo(50), minutesAgo(48));
    await unlink(booked);

    const first = await backfillCallOutcomes();
    expect(first.linked).toBe(1);
    expect((await callOf(booked)).outcome).toBe('BOOKED');
    expect((await callOf(asked)).outcome).toBe('NONE');

    expect((await backfillCallOutcomes()).linked).toBe(0);
  });

  it('are linked by the hourly catch-up, for a call whose event never arrived', async () => {
    const line = newLine();
    const startedAt = new Date(Date.now() - 1_000);
    const appointmentId = await book(line);
    const externalCallId = `20261230/outcome_catchup_${uuidV7()}`;
    const interaction: ProviderInteraction = {
      externalCallId,
      startedAt,
      endedAt: new Date(),
      durationSeconds: 2,
      direction: 'INBOUND',
      fromE164: line,
      toE164: null,
      endedBy: 'CALLER',
      failureReason: null,
    };
    const agent = await asPlatform(ownerClient(), (tx) =>
      tx.voiceAgent.findFirstOrThrow({
        where: { organisationId: clinic.organisationId },
        select: { sarvamAppId: true },
      }),
    );
    const provider: VoiceProvider = {
      ...sarvamProvider,
      listInteractions: ({ appId }) =>
        Promise.resolve(appId === agent.sarvamAppId ? [interaction] : []),
    };

    await catchUpInteractions(6, { provider });

    expect(await callOf(externalCallId)).toMatchObject({ outcome: 'BOOKED', appointmentId });
  });
});

describe('the Call logs report', () => {
  it('counts the calls that led to a booking, from the calls themselves', async () => {
    const token = await ownerToken();
    const day = new Date().toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const read = async () => {
      const response = await request(app)
        .get(`/api/v1/reports/calls?from=${day}&to=${tomorrow}`)
        .set('Authorization', `Bearer ${token}`);
      const body = jsonBody<{
        rows: readonly Record<string, string>[];
        summary: readonly { label: string; value: string }[];
      }>(response);
      return {
        rows: body.rows,
        figure: (label: string) => body.summary.find((row) => row.label === label)?.value,
      };
    };

    const before = Number((await read()).figure('Led to a booking'));
    const line = newLine();
    await onCall(line, () => book(line));
    const after = await read();

    expect(Number(after.figure('Led to a booking'))).toBe(before + 1);
    expect(after.figure('Missed by the AI receptionist')).toBe('0');
    expect(after.rows.filter((row) => row.outcome === 'Booked')).toHaveLength(before + 1);
    expect(
      after.rows.filter((row) => row.outcome === 'Booked' && row.appointment !== 'Yes'),
    ).toEqual([]);
  });
});
