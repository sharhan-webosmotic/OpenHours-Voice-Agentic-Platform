import express from 'express';
import { pino } from 'pino';
import { pinoHttp } from 'pino-http';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildLoggerOptions } from './logger.js';
import { redactRequestUrl, redactUrl } from './url-redaction.js';

describe('redactUrl', () => {
  const SECRET = 'xJNpR4AHbaUl9XirCjszQvqlmUBKCAuihVcGcTXzNlg';

  it('replaces the webhook secret segment', () => {
    expect(redactUrl(`/webhooks/sarvam/${SECRET}`)).toBe('/webhooks/sarvam/[REDACTED]');
  });

  it('keeps what follows the segment, so the line still says what was asked', () => {
    expect(redactUrl(`/webhooks/sarvam/${SECRET}?retry=1`)).toBe(
      '/webhooks/sarvam/[REDACTED]?retry=1',
    );
    expect(redactUrl(`/webhooks/sarvam/${SECRET}/extra`)).toBe('/webhooks/sarvam/[REDACTED]/extra');
  });

  it('leaves every other path alone', () => {
    expect(redactUrl('/voice/tools/book')).toBe('/voice/tools/book');
    expect(redactUrl('/api/v1/patients/0192f0a1-0000-7000-8000-0000000000a1')).toBe(
      '/api/v1/patients/0192f0a1-0000-7000-8000-0000000000a1',
    );
  });

  // Every patient search wrote the name or number typed into the request log (2026-12-09).
  it('replaces a search term, keeping its key', () => {
    expect(redactUrl('/api/v1/patients?q=Asha%20Verma&limit=25')).toBe(
      '/api/v1/patients?q=[REDACTED]&limit=25',
    );
    expect(redactUrl('/api/v1/patients?search=%2B919812399001')).toBe(
      '/api/v1/patients?search=[REDACTED]',
    );
  });

  it('keeps the values of paging, period, status and id parameters', () => {
    const url =
      '/api/v1/appointments?from=2026-12-01&to=2026-12-09&status=SCHEDULED&cursor=abc&doctorId=d1';
    expect(redactUrl(url)).toBe(url);
  });

  it('redacts a parameter nobody has allowed, and one whose key is malformed', () => {
    expect(redactUrl('/x?somethingNew=Asha&%E0%A4=Asha')).toBe(
      '/x?somethingNew=[REDACTED]&%E0%A4=[REDACTED]',
    );
  });

  it('redacts both the webhook secret and a query value on one URL', () => {
    expect(redactUrl('/webhooks/sarvam/abcdefghijklmnopqrstu?note=hello')).toBe(
      '/webhooks/sarvam/[REDACTED]?note=[REDACTED]',
    );
  });
});

describe('redactRequestUrl', () => {
  it('rewrites the url and nothing else', () => {
    const serialized = { id: 'r1', method: 'POST', url: '/webhooks/sarvam/abcdefghijklmnopqrstu' };

    expect(redactRequestUrl(serialized)).toEqual({
      id: 'r1',
      method: 'POST',
      url: '/webhooks/sarvam/[REDACTED]',
    });
  });
});

describe('the request log', () => {
  /**
   * Through pino-http itself, with the production options and the serializer app.ts installs,
   * because the standard serializer logs the parsed `query` as well as the URL, and a fix to
   * the URL alone left the search term in the same line.
   */
  it('carries no search term, in the URL or the parsed query', async () => {
    const lines: string[] = [];
    const logger = pino(
      { ...buildLoggerOptions(), level: 'info' },
      { write: (line: string) => lines.push(line) },
    );
    const app = express();
    app.use(pinoHttp({ logger, serializers: { req: redactRequestUrl } }));
    app.get('/api/v1/patients', (_req, res) => {
      res.json([]);
    });

    await request(app).get('/api/v1/patients').query({ q: 'Zephyrine Quillfeather', limit: 25 });

    const logged = lines.join('\n');
    expect(lines.length).toBeGreaterThan(0);
    expect(logged).not.toContain('Zephyrine');
    expect(logged).not.toContain('Quillfeather');
    expect(logged).toContain('q=[REDACTED]');
    expect(logged).toContain('limit=25');
  });
});
