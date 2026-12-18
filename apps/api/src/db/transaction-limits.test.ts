import { describe, expect, it } from 'vitest';
import { transactionOptions } from './transaction-limits.js';

/**
 * The mapping from a use case's limit to Prisma's transaction options. Whether Prisma then
 * honours it, against a real database, is proved in tests/transaction-limits.test.ts.
 */
describe('transaction limits', () => {
  it('passes no options without a limit, so Prisma keeps its 5-second default', () => {
    expect(transactionOptions(undefined)).toBeUndefined();
  });

  it('passes the limit as Prisma’s timeout, in milliseconds', () => {
    expect(transactionOptions({ timeoutMs: 60_000 })).toEqual({ timeout: 60_000 });
  });
});
