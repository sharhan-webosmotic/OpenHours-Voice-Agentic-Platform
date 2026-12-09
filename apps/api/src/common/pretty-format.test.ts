import { createRequire } from 'node:module';
import { prettyFactory } from 'pino-pretty';
import { describe, expect, it } from 'vitest';

/**
 * The look a person reads the logs in, development and production alike
 * (`pino-pretty.config.cjs`). Asserted without colour, on what each kind of line says.
 */
const require = createRequire(import.meta.url);
const options = require('../../pino-pretty.config.cjs') as Record<string, unknown>;
const pretty = prettyFactory({ ...options, colorize: false });

const shown = (line: Record<string, unknown>): string =>
  pretty({ level: 30, time: Date.UTC(2026, 11, 9, 4, 30), ...line });

describe('the readable log format', () => {
  it('shows a request as method, URL, status and time, then the ids to search by', () => {
    const text = shown({
      requestId: 'req-1',
      organisationId: 'org-1',
      userId: 'user-1',
      role: 'STAFF',
      req: { method: 'GET', url: '/api/v1/patients?q=[REDACTED]' },
      res: { statusCode: 200 },
      responseTime: 42,
      msg: 'request completed',
    });

    expect(text).toContain('GET /api/v1/patients?q=[REDACTED] → 200 42ms');
    expect(text).toContain('req req-1  org org-1  user user-1 (STAFF)');
    expect(text).not.toContain('request completed');
  });

  it('shows a voice tool call by its tool, outcome, time and call id', () => {
    const text = shown({
      level: 40,
      event: 'voice.tool_call',
      tool: 'book',
      outcome: 'failed',
      status: 200,
      ms: 1312,
      callId: 'sv-1',
      msg: 'voice tool call',
    });

    expect(text).toContain('WARN');
    expect(text).toContain('voice.tool_call  book → failed 1312ms call sv-1');
  });

  it('shows an audited action once, with what it acted on, and its metadata underneath', () => {
    const text = shown({
      event: 'appointment.rescheduled',
      entityType: 'appointment',
      entityId: 'appt-1',
      metadata: { source: 'DASHBOARD' },
      msg: 'appointment.rescheduled',
    });

    expect(text.match(/appointment\.rescheduled/g)).toHaveLength(1);
    expect(text).toContain('appointment appt-1');
    expect(text).toContain('"source": "DASHBOARD"');
  });

  it('prints an error and its stack underneath the line', () => {
    const text = shown({
      level: 50,
      err: {
        type: 'Error',
        message: 'socket hang up',
        stack: 'Error: socket hang up\n    at s3.ts:1:1',
      },
      msg: 'request failed',
    });

    expect(text).toContain('ERROR');
    expect(text).toContain('request failed');
    expect(text).toContain('at s3.ts:1:1');
  });
});
