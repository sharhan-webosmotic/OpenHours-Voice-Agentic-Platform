import { describe, expect, it } from 'vitest';
import { uniqueViolationTarget } from './organisations.repository.js';

/**
 * Which constraint a unique violation broke decides which 409 a person reads. Through the
 * driver adapter the name is not where Prisma used to put it, so both shapes are covered.
 */
describe('uniqueViolationTarget', () => {
  it('reads the index name the driver adapter reports', () => {
    const error = {
      code: 'P2002',
      meta: {
        driverAdapterError: {
          cause: {
            kind: 'UniqueConstraintViolation',
            constraint: { index: 'services_one_per_visit_rule' },
          },
        },
      },
    };

    expect(uniqueViolationTarget(error)).toBe('services_one_per_visit_rule');
  });

  it('reads the columns the driver adapter reports when it has no index name', () => {
    const error = {
      code: 'P2002',
      meta: {
        driverAdapterError: { cause: { constraint: { fields: ['organisation_id', 'name'] } } },
      },
    };

    expect(uniqueViolationTarget(error)).toBe('organisation_id, name');
  });

  it('still reads the target Prisma reports without an adapter', () => {
    expect(uniqueViolationTarget({ code: 'P2002', meta: { target: ['name'] } })).toBe('name');
  });

  it('answers unknown for a violation with no constraint, and nothing for other errors', () => {
    expect(uniqueViolationTarget({ code: 'P2002', meta: {} })).toBe('unknown');
    expect(uniqueViolationTarget({ code: 'P2025' })).toBeUndefined();
    expect(uniqueViolationTarget(new Error('boom'))).toBeUndefined();
  });
});
