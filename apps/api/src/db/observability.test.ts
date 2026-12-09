import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { buildLoggerOptions } from '../common/logger.js';
import { SLOW_QUERY_MS, logSlowQuery, poolErrorLogging } from './observability.js';

const captureLogs = () => {
  const lines: string[] = [];
  const logger = pino(
    { ...buildLoggerOptions(), level: 'info' },
    { write: (line: string) => lines.push(line) },
  );
  return {
    logger,
    entries: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
};

describe('slow queries', () => {
  it('logs a query at the threshold, with its statement and duration', () => {
    const { logger, entries } = captureLogs();

    logSlowQuery(logger, {
      query: 'SELECT "id" FROM "patients" WHERE "organisation_id" = $1',
      duration: SLOW_QUERY_MS,
    });

    expect(entries()).toEqual([
      expect.objectContaining({
        level: 40,
        event: 'db.slow_query',
        ms: SLOW_QUERY_MS,
        sql: 'SELECT "id" FROM "patients" WHERE "organisation_id" = $1',
      }),
    ]);
  });

  it('says nothing about a quick query', () => {
    const { logger, entries } = captureLogs();

    logSlowQuery(logger, { query: 'SELECT 1', duration: SLOW_QUERY_MS - 1 });

    expect(entries()).toEqual([]);
  });

  it('keeps only the start of a very long statement', () => {
    const { logger, entries } = captureLogs();

    logSlowQuery(logger, { query: `SELECT ${'x, '.repeat(500)}1`, duration: 2_000 });

    expect(String(entries()[0]?.sql).length).toBe(300);
  });
});

describe('pool errors', () => {
  it('logs a pool error and a connection error at error level, naming the pool', () => {
    const { logger, entries } = captureLogs();
    const hooks = poolErrorLogging(logger, 'api');

    hooks.onPoolError(new Error('terminating connection due to administrator command'));
    hooks.onConnectionError(new Error('Connection terminated unexpectedly'));

    expect(entries()).toEqual([
      expect.objectContaining({ level: 50, event: 'db.pool_error', pool: 'api' }),
      expect.objectContaining({ level: 50, event: 'db.connection_error', pool: 'api' }),
    ]);
  });
});
