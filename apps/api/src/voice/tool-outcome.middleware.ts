import type { NextFunction, Request, Response } from 'express';
import { logger } from '../common/logger.js';

/**
 * One line per voice tool call, saying how it ended (1.7, 2026-12-09).
 *
 * The request log says a tool answered 200, and it always does: a refusal is a sentence for
 * the agent, not an error status. So a call that went wrong looked, in the logs, exactly like
 * one that went right. This line reads the envelope the tool sent and records whether it was
 * `ok`, alongside the tool, the status and the time taken, so a bad call can be found by its
 * `event` and followed through its `requestId`.
 *
 * NEVER THE MESSAGE. The envelope's sentence is what the patient hears and may name a time,
 * a service or, later, anything else. `ok` and the status say how the call ended; the
 * sentence is in the call's own transcript. The `callId` the agent may send is Sarvam's
 * identifier for the call, not patient data, and ties the line to the call.
 */

export type ToolOutcome =
  'ok' | 'refused' | 'rejected' | 'unauthorised' | 'rate_limited' | 'failed';

/**
 * Set by the tools' error handler, which answers 200 with a sentence even when the server
 * failed, so the status alone cannot tell a refusal from a crash. `rejected` is input the
 * API would not accept, `failed` is an error on our side.
 */
export const markToolOutcome = (res: Response, outcome: 'rejected' | 'failed'): void => {
  res.locals.toolOutcome = outcome;
};

const markedOutcome = (res: Response): ToolOutcome | undefined => {
  const marked: unknown = res.locals.toolOutcome;
  return marked === 'rejected' || marked === 'failed' ? marked : undefined;
};

const outcomeOf = (status: number, ok: unknown): ToolOutcome =>
  status === 401
    ? 'unauthorised'
    : status === 429
      ? 'rate_limited'
      : status >= 500
        ? 'failed'
        : ok === true
          ? 'ok'
          : 'refused';

/** Sarvam's call identifier, when the agent sent one, bounded as the schemas bound it. */
const callIdOf = (body: unknown): string | undefined => {
  if (typeof body !== 'object' || body === null) {
    return undefined;
  }
  const callId = (body as Record<string, unknown>).callId;
  return typeof callId === 'string' && callId.trim() !== ''
    ? callId.trim().slice(0, 200)
    : undefined;
};

export const logToolOutcome = (req: Request, res: Response, next: NextFunction): void => {
  const started = performance.now();
  // Read now: by the time the response finishes, the router may have restored the full URL.
  const tool = req.path.replace(/^\//, '');
  let ok: unknown;

  const json = res.json.bind(res);
  res.json = (payload: unknown) => {
    if (typeof payload === 'object' && payload !== null) {
      ok = (payload as { ok?: unknown }).ok;
    }
    return json(payload);
  };

  res.on('finish', () => {
    const outcome = markedOutcome(res) ?? outcomeOf(res.statusCode, ok);
    const callId = callIdOf(req.body);
    (req.log ?? logger)[outcome === 'ok' || outcome === 'refused' ? 'info' : 'warn'](
      {
        event: 'voice.tool_call',
        tool,
        outcome,
        status: res.statusCode,
        ms: Math.round(performance.now() - started),
        ...(callId === undefined ? {} : { callId }),
      },
      'voice tool call',
    );
  });

  next();
};
