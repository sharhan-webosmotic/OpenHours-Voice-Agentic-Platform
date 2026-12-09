import type { EventEmitter } from 'node:events';
import type { Logger } from './logger.js';

/**
 * A crash leaves a line saying why (1.7, 2026-12-09).
 *
 * Without these, an unhandled rejection or an uncaught exception ended the process with a
 * stack on stderr and nothing in the structured log, so the only trace of a production crash
 * was a restart. Each is logged at `fatal`, with the error, and the process is then shut down
 * through the normal graceful path with a failing exit code: the state after an uncaught
 * error is not one to keep serving from, and the process manager restarts it.
 */

/** What the handlers attach to: `process`, or an emitter standing in for it in a test. */
type CrashSource = Pick<EventEmitter, 'on'>;

export type ShutdownForCrash = (reason: string, exitCode: number) => void;

export const installCrashHandlers = (
  log: Logger,
  shutdown: ShutdownForCrash,
  target: CrashSource = process,
): void => {
  target.on('unhandledRejection', (reason: unknown) => {
    log.fatal({ event: 'process.unhandled_rejection', err: reason }, 'unhandled promise rejection');
    shutdown('unhandledRejection', 1);
  });

  target.on('uncaughtException', (error: Error) => {
    log.fatal({ event: 'process.uncaught_exception', err: error }, 'uncaught exception');
    shutdown('uncaughtException', 1);
  });
};
