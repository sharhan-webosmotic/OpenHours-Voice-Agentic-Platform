import { AsyncLocalStorage } from 'node:async_hooks';
import { logger } from '../common/logger.js';

/**
 * Every audited action is also one log line, written ONLY ONCE ITS TRANSACTION HAS COMMITTED
 * (1.7, 2026-12-09).
 *
 * The audit row is written inside the caller's transaction, so a line logged at that moment
 * would report a booking, a cancellation or a patient update that a later step then rolled
 * back. Instead the event waits here, in a queue that belongs to the transaction, and is
 * written when the transaction returns. A transaction that throws writes nothing: its
 * failure is logged by the error handler, as every failure is.
 *
 * WHAT A LINE HOLDS is what the audit row holds: the action as `event`, the entity type and
 * id, and the metadata the audit module has already refused to let carry a patient value.
 * The request id, organisation, user and role come from the logger's mixin.
 */

export type CommittedEvent = {
  readonly event: string;
  readonly entityType: string;
  readonly entityId?: string;
  /** Named only for a platform action against one clinic; otherwise it is the context's. */
  readonly organisationId?: string;
  readonly metadata: Readonly<Record<string, unknown>>;
};

const pending = new AsyncLocalStorage<CommittedEvent[]>();

const write = (event: CommittedEvent): void => {
  logger.info(
    {
      event: event.event,
      entityType: event.entityType,
      ...(event.entityId === undefined ? {} : { entityId: event.entityId }),
      ...(event.organisationId === undefined ? {} : { targetOrganisationId: event.organisationId }),
      ...(Object.keys(event.metadata).length === 0 ? {} : { metadata: event.metadata }),
    },
    event.event,
  );
};

/**
 * Queues an event for the transaction it was raised in. Outside a transaction there is
 * nothing to wait for, so it is written at once.
 */
export const afterCommit = (event: CommittedEvent): void => {
  const queue = pending.getStore();
  if (queue === undefined) {
    write(event);
    return;
  }
  queue.push(event);
};

/**
 * Runs one transaction with its own queue, and writes the queue once it has committed.
 * Nested, the inner transaction keeps its own queue, because it commits on its own.
 */
export const withCommittedEvents = async <T>(transaction: () => Promise<T>): Promise<T> => {
  const queue: CommittedEvent[] = [];
  const result = await pending.run(queue, transaction);
  for (const event of queue) {
    write(event);
  }
  return result;
};
