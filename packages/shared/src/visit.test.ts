import { describe, expect, it } from 'vitest';
import { VISIT_CHARGE_REASON_MAX, completeVisitSchema, visitChargesSchema } from './visit.js';

const prescriptionId = '0192f0a1-0000-7000-8000-0000000000a1';

describe('completeVisitSchema', () => {
  it('needs the prescription, and takes no follow-up as none', () => {
    expect(completeVisitSchema.parse({ prescriptionId })).toEqual({
      prescriptionId,
      followUp: null,
      charges: [],
      paymentMode: null,
    });
    expect(completeVisitSchema.safeParse({}).success).toBe(false);
  });

  it('takes charges only with a payment mode, and a payment mode only with charges (D-031)', () => {
    const serviceId = '0192f0a1-0000-7000-8000-0000000000b1';

    expect(
      completeVisitSchema.parse({ prescriptionId, charges: [{ serviceId }], paymentMode: 'UPI' })
        .charges,
    ).toEqual([{ serviceId, amountMinor: null }]);
    expect(
      completeVisitSchema.safeParse({ prescriptionId, charges: [{ serviceId }] }).success,
    ).toBe(false);
    expect(completeVisitSchema.safeParse({ prescriptionId, paymentMode: 'CASH' }).success).toBe(
      false,
    );
  });

  it('refuses a fractional or negative amount, as money is whole paise', () => {
    const serviceId = '0192f0a1-0000-7000-8000-0000000000b1';
    for (const amountMinor of [10.5, -1]) {
      expect(
        completeVisitSchema.safeParse({
          prescriptionId,
          charges: [{ serviceId, amountMinor }],
          paymentMode: 'CASH',
        }).success,
      ).toBe(false);
    }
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

describe('visitChargesSchema', () => {
  const serviceId = '0192f0a1-0000-7000-8000-0000000000b1';
  const bill = { charges: [{ serviceId }], paymentMode: 'UPI' };

  it('takes no reason as none, and a blank one as none (D-033)', () => {
    expect(visitChargesSchema.parse(bill).reason).toBeNull();
    expect(visitChargesSchema.parse({ ...bill, reason: '   ' }).reason).toBeNull();
    expect(visitChargesSchema.parse({ ...bill, reason: null }).reason).toBeNull();
  });

  it('trims a reason, and refuses one longer than the bound', () => {
    expect(visitChargesSchema.parse({ ...bill, reason: '  Added the X-ray  ' }).reason).toBe(
      'Added the X-ray',
    );
    expect(
      visitChargesSchema.safeParse({ ...bill, reason: 'a'.repeat(VISIT_CHARGE_REASON_MAX) })
        .success,
    ).toBe(true);
    expect(
      visitChargesSchema.safeParse({ ...bill, reason: 'a'.repeat(VISIT_CHARGE_REASON_MAX + 1) })
        .success,
    ).toBe(false);
  });

  it('refuses a reason that is not text', () => {
    expect(visitChargesSchema.safeParse({ ...bill, reason: 42 }).success).toBe(false);
  });
});
