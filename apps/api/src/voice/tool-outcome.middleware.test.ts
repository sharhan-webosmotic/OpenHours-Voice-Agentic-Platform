import express, { type Response } from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../common/logger.js';
import { logToolOutcome, markToolOutcome } from './tool-outcome.middleware.js';

/**
 * A stand-in for the tools router: the middleware first, as `toolChain` mounts it, then a
 * handler per way a tool call can end. The real router needs a database to authenticate.
 */
const app = express();
app.use(express.json());
const router = express.Router();
const envelope = (res: Response, ok: boolean): void => {
  res.status(200).json({ ok, message: 'Your request for Tuesday has been sent.', data: null });
};
router.post('/book', logToolOutcome, (_req, res) => {
  envelope(res, true);
});
router.post('/check-availability', logToolOutcome, (_req, res) => {
  envelope(res, false);
});
router.post('/reschedule', logToolOutcome, (_req, res) => {
  markToolOutcome(res, 'rejected');
  envelope(res, false);
});
router.post('/cancel', logToolOutcome, (_req, res) => {
  markToolOutcome(res, 'failed');
  envelope(res, false);
});
router.post('/lookup-patient', logToolOutcome, (_req, res) => {
  res.status(401).json({ ok: false, message: 'This voice agent is not authorised.', data: null });
});
router.post('/clinic-info', logToolOutcome, (_req, res) => {
  res.status(429).json({ ok: false, message: 'Too many requests.', data: null });
});
app.use('/voice/tools', router);

afterEach(() => {
  vi.restoreAllMocks();
});

const spies = () => ({
  info: vi.spyOn(logger, 'info').mockImplementation(() => undefined),
  warn: vi.spyOn(logger, 'warn').mockImplementation(() => undefined),
});

const fieldsOf = (spy: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }) =>
  spy.mock.calls.map((call) => call[0] as Record<string, unknown>);

describe('the voice tool outcome line', () => {
  it('logs a call that went through as ok, with its tool, time and Sarvam call id', async () => {
    const { info } = spies();

    await request(app)
      .post('/voice/tools/book')
      .send({ callId: 'sarvam-call-1', callerNumber: '+919812399001', fullName: 'Asha Verma' });

    const [line] = fieldsOf(info);
    expect(line).toMatchObject({
      event: 'voice.tool_call',
      tool: 'book',
      outcome: 'ok',
      status: 200,
      callId: 'sarvam-call-1',
    });
    expect(typeof line?.ms).toBe('number');
    // Neither what the caller said nor what the agent was told to say.
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/Asha|9812399001|Tuesday/);
  });

  it('logs a refusal the tool answered with ok: false', async () => {
    const { info } = spies();

    await request(app).post('/voice/tools/check-availability').send({});

    expect(fieldsOf(info)[0]).toMatchObject({ tool: 'check-availability', outcome: 'refused' });
  });

  it('logs input the API would not accept, and a failure on our side, as warnings', async () => {
    const { warn } = spies();

    await request(app).post('/voice/tools/reschedule').send({});
    await request(app).post('/voice/tools/cancel').send({});

    expect(fieldsOf(warn).map(({ tool, outcome, status }) => ({ tool, outcome, status }))).toEqual([
      { tool: 'reschedule', outcome: 'rejected', status: 200 },
      { tool: 'cancel', outcome: 'failed', status: 200 },
    ]);
  });

  it('logs an unauthorised call and a rate-limited one as warnings', async () => {
    const { warn } = spies();

    await request(app).post('/voice/tools/lookup-patient').send({});
    await request(app).post('/voice/tools/clinic-info').send({});

    expect(fieldsOf(warn).map(({ outcome }) => outcome)).toEqual(['unauthorised', 'rate_limited']);
  });

  it('leaves the call id out when the agent sent none', async () => {
    const { info } = spies();

    await request(app).post('/voice/tools/book').send({ callId: '  ' });

    expect(fieldsOf(info)[0]).not.toHaveProperty('callId');
  });
});
