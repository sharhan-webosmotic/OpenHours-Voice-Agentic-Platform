import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from './logger.js';
import { SLOW_REQUEST_MS, slowRequestLogger } from './slow-request.middleware.js';

const appWith = (delayMs: number) => {
  const app = express();
  app.use(slowRequestLogger);
  app.get('/api/v1/patients/:id', (_req, res) => {
    setTimeout(() => {
      res.json({});
    }, delayMs);
  });
  return app;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('slow requests', () => {
  it('warns about a request slower than the threshold, by route and never by URL', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    await request(appWith(SLOW_REQUEST_MS + 50)).get('/api/v1/patients/p-123?q=Asha');

    expect(warn).toHaveBeenCalledTimes(1);
    const [fields, message] = warn.mock.calls[0] as [Record<string, unknown>, string];
    expect(message).toBe('slow request');
    expect(fields).toMatchObject({
      event: 'http.slow_request',
      method: 'GET',
      route: '/api/v1/patients/:id',
      status: 200,
    });
    expect(fields.ms).toBeGreaterThanOrEqual(SLOW_REQUEST_MS);
    expect(JSON.stringify(fields)).not.toMatch(/p-123|Asha/);
  });

  it('says nothing about a quick request', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    await request(appWith(0)).get('/api/v1/patients/p-123');

    expect(warn).not.toHaveBeenCalled();
  });
});
