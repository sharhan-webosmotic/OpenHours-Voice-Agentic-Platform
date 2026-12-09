import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../common/logger.js';
import { afterCommit, withCommittedEvents } from './committed-events.js';

const created = (entityId: string) => ({
  event: 'appointment.created',
  entityType: 'appointment',
  entityId,
  metadata: { source: 'VOICE_AGENT' },
});

type InfoSpy = { readonly mock: { readonly calls: readonly (readonly unknown[])[] } };

const loggedEvents = (info: InfoSpy): unknown[] =>
  info.mock.calls.map((call) => (call[0] as { event?: unknown }).event);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('events written after commit', () => {
  it('writes nothing until the transaction returns, then every queued event in order', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);

    await withCommittedEvents(async () => {
      afterCommit(created('a1'));
      afterCommit({ ...created('a2'), event: 'appointment.cancelled' });
      await Promise.resolve();
      expect(info).not.toHaveBeenCalled();
    });

    expect(loggedEvents(info)).toEqual(['appointment.created', 'appointment.cancelled']);
    expect(info.mock.calls[0]?.[0]).toEqual({
      event: 'appointment.created',
      entityType: 'appointment',
      entityId: 'a1',
      metadata: { source: 'VOICE_AGENT' },
    });
  });

  // A booking a later step rolled back never happened, so it must never be logged as done.
  it('writes nothing for a transaction that throws', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);

    await expect(
      withCommittedEvents(async () => {
        afterCommit(created('a1'));
        await Promise.resolve();
        throw new Error('slot taken');
      }),
    ).rejects.toThrow('slot taken');

    expect(info).not.toHaveBeenCalled();
  });

  it('writes at once when there is no transaction to wait for', () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);

    afterCommit(created('a1'));

    expect(loggedEvents(info)).toEqual(['appointment.created']);
  });

  it('keeps an inner transaction’s events to itself', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);

    await withCommittedEvents(async () => {
      afterCommit(created('outer'));
      await withCommittedEvents(async () => {
        afterCommit(created('inner'));
        await Promise.resolve();
      });
      expect(info).toHaveBeenCalledTimes(1);
    });

    expect(info.mock.calls.map((call) => (call[0] as { entityId?: unknown }).entityId)).toEqual([
      'inner',
      'outer',
    ]);
  });

  it('names the target clinic of a platform action without overriding the context’s', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);

    await withCommittedEvents(async () => {
      afterCommit({
        event: 'support_session.opened',
        entityType: 'organisation',
        organisationId: 'org-1',
        metadata: {},
      });
      await Promise.resolve();
    });

    expect(info.mock.calls[0]?.[0]).toEqual({
      event: 'support_session.opened',
      entityType: 'organisation',
      targetOrganisationId: 'org-1',
    });
  });
});
