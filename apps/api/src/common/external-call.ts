import { logger } from './logger.js';

/**
 * One line per call that leaves the API for another service (1.7, 2026-12-09): object
 * storage and Sarvam. Each says which service, which operation, whether it worked and how
 * long it took, so a slow or failing provider is visible by its `event` rather than only as
 * a request that took too long.
 *
 * `fields` is for ids only: a bucket, an object key (an id path by construction), a
 * provider path. Never a URL with a signature in it, never a body, never a response.
 */

export type ExternalService = 'object-storage' | 'sarvam' | 'email';

export type ExternalCall = {
  readonly service: ExternalService;
  readonly operation: string;
  readonly fields?: Readonly<Record<string, string | number>>;
};

export const timedExternalCall = async <T>(
  call: ExternalCall,
  run: () => Promise<T>,
): Promise<T> => {
  const started = performance.now();
  const base = {
    event: 'external.call',
    service: call.service,
    operation: call.operation,
    ...call.fields,
  };

  try {
    const result = await run();
    logger.info(
      { ...base, ok: true, ms: Math.round(performance.now() - started) },
      `${call.service} ${call.operation}`,
    );
    return result;
  } catch (error) {
    // Logged and rethrown: the caller decides what the failure means, this only records it.
    logger.warn(
      { ...base, ok: false, ms: Math.round(performance.now() - started), err: error },
      `${call.service} ${call.operation} failed`,
    );
    throw error;
  }
};
