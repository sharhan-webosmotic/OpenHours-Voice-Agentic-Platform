import type { NextFunction, Request, Response } from 'express';
import { logger } from './logger.js';

/** A request slower than this is logged as a warning. A second is a screen that feels stuck. */
export const SLOW_REQUEST_MS = 1_000;

/**
 * The route as declared ("/api/v1/patients/:id"), never the URL that was asked for, so the
 * line can be grouped by endpoint and carries no id or query value.
 */
const routeOf = (req: Request): string => {
  const path: unknown = (req.route as { path?: unknown } | undefined)?.path;
  return typeof path === 'string' ? `${req.baseUrl}${path}` : 'unmatched';
};

/**
 * Warns about every request slower than SLOW_REQUEST_MS (1.7, 2026-12-09).
 *
 * The request log already holds every request's duration. This line exists so a slow one can
 * be found, and alerted on, by its `event` without scanning every request.
 */
export const slowRequestLogger = (req: Request, res: Response, next: NextFunction): void => {
  const started = performance.now();

  res.on('finish', () => {
    const ms = Math.round(performance.now() - started);
    if (ms < SLOW_REQUEST_MS) {
      return;
    }
    (req.log ?? logger).warn(
      {
        event: 'http.slow_request',
        method: req.method,
        route: routeOf(req),
        status: res.statusCode,
        ms,
      },
      'slow request',
    );
  });

  next();
};
