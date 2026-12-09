import { EventEmitter } from 'node:events';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { buildLoggerOptions } from './logger.js';
import { installCrashHandlers } from './process-handlers.js';

const setUp = () => {
  const lines: string[] = [];
  const logger = pino(
    { ...buildLoggerOptions(), level: 'info' },
    { write: (line: string) => lines.push(line) },
  );
  const target = new EventEmitter();
  const shutdown = vi.fn();
  installCrashHandlers(logger, shutdown, target);
  return {
    target,
    shutdown,
    entries: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
};

describe('crash handlers', () => {
  it('logs an unhandled rejection at fatal, then shuts down with a failing code', () => {
    const { target, shutdown, entries } = setUp();

    target.emit('unhandledRejection', new Error('pool closed'));

    expect(entries()).toEqual([
      expect.objectContaining({ level: 60, event: 'process.unhandled_rejection' }),
    ]);
    expect(entries()[0]?.err).toMatchObject({ message: 'pool closed' });
    expect(shutdown).toHaveBeenCalledWith('unhandledRejection', 1);
  });

  it('logs an uncaught exception at fatal, then shuts down with a failing code', () => {
    const { target, shutdown, entries } = setUp();

    target.emit('uncaughtException', new TypeError('x is undefined'));

    expect(entries()).toEqual([
      expect.objectContaining({ level: 60, event: 'process.uncaught_exception' }),
    ]);
    expect(shutdown).toHaveBeenCalledWith('uncaughtException', 1);
  });
});
