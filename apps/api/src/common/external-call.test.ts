import { afterEach, describe, expect, it, vi } from 'vitest';
import { timedExternalCall } from './external-call.js';
import { logger } from './logger.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('external calls', () => {
  it('logs a call that worked, with its service, operation, ids and time, and returns its result', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);

    const result = await timedExternalCall(
      { service: 'object-storage', operation: 'put', fields: { bucket: 'b', key: 'org/call.wav' } },
      () => Promise.resolve('stored'),
    );

    expect(result).toBe('stored');
    expect(info).toHaveBeenCalledTimes(1);
    const [fields, message] = info.mock.calls[0] as [Record<string, unknown>, string];
    expect(message).toBe('object-storage put');
    expect(fields).toMatchObject({
      event: 'external.call',
      service: 'object-storage',
      operation: 'put',
      bucket: 'b',
      key: 'org/call.wav',
      ok: true,
    });
    expect(typeof fields.ms).toBe('number');
  });

  it('logs a call that failed as a warning, with the error, and rethrows it unchanged', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const failure = new Error('sarvam analytics answered 503 for /interactions');

    await expect(
      timedExternalCall({ service: 'sarvam', operation: 'analytics-get' }, () =>
        Promise.reject(failure),
      ),
    ).rejects.toBe(failure);

    const [fields, message] = warn.mock.calls[0] as [Record<string, unknown>, string];
    expect(message).toBe('sarvam analytics-get failed');
    expect(fields).toMatchObject({ event: 'external.call', service: 'sarvam', ok: false });
    expect(fields.err).toBe(failure);
  });
});
