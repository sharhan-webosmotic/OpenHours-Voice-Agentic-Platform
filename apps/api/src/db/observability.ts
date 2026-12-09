import type { Logger } from '../common/logger.js';

/**
 * What the database tells the logs (1.7, 2026-12-09).
 *
 * A pool error is a connection the database dropped while idle, or one that could not be
 * opened: without these hooks it surfaced, if at all, as a request that failed later with no
 * cause. A slow query is the first sign of a missing index or a pool that is too small.
 *
 * NEVER THE VALUES. Every query the API runs is parameterised, Prisma's and the scope
 * statements alike, so the SQL text holds `$1` where a value goes and no patient data. The
 * parameters themselves are never read here.
 */

/** A query slower than this is logged. Half a second is already a slow screen. */
export const SLOW_QUERY_MS = 500;

/** Enough of the statement to know which query it was, short enough to keep the line small. */
const SQL_PREVIEW_LENGTH = 300;

/** The PrismaPg options that send pool and connection errors to the log. */
export const poolErrorLogging = (
  log: Logger,
  pool: string,
): {
  readonly onPoolError: (error: Error) => void;
  readonly onConnectionError: (error: Error) => void;
} => ({
  onPoolError: (error) => {
    log.error({ event: 'db.pool_error', pool, err: error }, 'database pool error');
  },
  onConnectionError: (error) => {
    log.error({ event: 'db.connection_error', pool, err: error }, 'database connection error');
  },
});

/** Prisma's query event, the fields read here only. */
export type QueryEvent = { readonly query: string; readonly duration: number };

/** Logs one query when it ran longer than SLOW_QUERY_MS, with its statement and never its values. */
export const logSlowQuery = (log: Logger, event: QueryEvent): void => {
  if (event.duration < SLOW_QUERY_MS) {
    return;
  }
  log.warn(
    {
      event: 'db.slow_query',
      ms: event.duration,
      sql: event.query.slice(0, SQL_PREVIEW_LENGTH),
    },
    'slow database query',
  );
};
