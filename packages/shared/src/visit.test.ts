import { describe, expect, it } from 'vitest';
import { completeVisitSchema } from './visit.js';

const prescriptionId = '0192f0a1-0000-7000-8000-0000000000a1';

describe('completeVisitSchema', () => {
  it('needs the prescription, and takes no follow-up as none', () => {
    expect(completeVisitSchema.parse({ prescriptionId })).toEqual({
      prescriptionId,
      followUp: null,
    });
    expect(completeVisitSchema.safeParse({}).success).toBe(false);
  });

  it('takes a follow-up day, with an empty note as none', () => {
    expect(
      completeVisitSchema.parse({ prescriptionId, followUp: { dueOn: '2026-12-02', notes: ' ' } })
        .followUp,
    ).toEqual({ dueOn: '2026-12-02', notes: null });
  });

  it('refuses a follow-up day that is not a date', () => {
    expect(
      completeVisitSchema.safeParse({ prescriptionId, followUp: { dueOn: '2026-02-30' } }).success,
    ).toBe(false);
  });
});
