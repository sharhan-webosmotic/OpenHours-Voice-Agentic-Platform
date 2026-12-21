import { describe, expect, it } from 'vitest';
import {
  consultationFeeList,
  consultationFor,
  FEE_TO_CONFIRM,
  rupees,
  spokenConsultationFee,
  withinMonths,
  type ConsultationService,
  type VisitHistory,
} from './consultation.js';

/** The pilot clinic's consultations as the client listed them (2026-12-10), in paise. */
const service = (
  name: string,
  visitRule: ConsultationService['visitRule'],
  priceMinor: number | null,
  extra: Partial<ConsultationService> = {},
): ConsultationService => ({
  id: name,
  name,
  priceMinor,
  priceAtVisit: false,
  advanceMinor: null,
  visitRule,
  followUpWithinMonths: null,
  ...extra,
});

const FIRST = service('First visit', 'FIRST_VISIT', 600_000, { advanceMinor: 60_000 });
const FIRST_ANGIO = service('First visit, angiography', 'FIRST_VISIT_ANGIOGRAPHY', 700_000, {
  advanceMinor: 60_000,
});
const WITHIN_18 = service('Follow-up, 18 months', 'FOLLOW_UP', 370_000, {
  followUpWithinMonths: 18,
});
const WITHIN_48 = service('Follow-up, 4 years', 'FOLLOW_UP', 420_000, {
  followUpWithinMonths: 48,
});
const LATER = service('Follow-up, later', 'FOLLOW_UP', 600_000);
const FOLLOW_ANGIO = service('Follow-up, angiography', 'FOLLOW_UP_ANGIOGRAPHY', 700_000);

const CLINIC = [WITHIN_48, FIRST_ANGIO, LATER, FIRST, FOLLOW_ANGIO, WITHIN_18];

const TODAY = '2026-12-10';
const FIRST_VISIT: VisitHistory = { kind: 'first' };
const lastVisit = (lastCompleted: string | null): VisitHistory => ({
  kind: 'follow-up',
  lastCompleted,
  today: TODAY,
});

describe('withinMonths', () => {
  it('counts calendar months, up to and including the same day', () => {
    expect(withinMonths('2025-06-10', '2026-12-10', 18)).toBe(true);
    expect(withinMonths('2025-06-10', '2026-12-11', 18)).toBe(false);
  });

  it('ends a month that has no such day on its last day', () => {
    expect(withinMonths('2026-08-31', '2027-02-28', 6)).toBe(true);
    expect(withinMonths('2026-08-31', '2027-03-01', 6)).toBe(false);
    expect(withinMonths('2027-08-31', '2028-02-29', 6)).toBe(true);
  });

  it('crosses a year boundary', () => {
    expect(withinMonths('2026-11-15', '2027-01-15', 2)).toBe(true);
    expect(withinMonths('2026-11-15', '2027-01-16', 2)).toBe(false);
  });
});

describe('consultationFor', () => {
  it('books a caller who is not in the records as a first visit', () => {
    expect(consultationFor(CLINIC, FIRST_VISIT, false)).toEqual({
      service: FIRST,
      feeToConfirm: false,
    });
    expect(consultationFor(CLINIC, FIRST_VISIT, true)?.service).toBe(FIRST_ANGIO);
  });

  it('picks the follow-up by the gap since the last completed visit', () => {
    expect(consultationFor(CLINIC, lastVisit('2025-06-10'), false)?.service).toBe(WITHIN_18);
    expect(consultationFor(CLINIC, lastVisit('2025-06-09'), false)?.service).toBe(WITHIN_48);
    expect(consultationFor(CLINIC, lastVisit('2022-12-10'), false)?.service).toBe(WITHIN_48);
    expect(consultationFor(CLINIC, lastVisit('2022-12-09'), false)?.service).toBe(LATER);
  });

  it('books a follow-up with an angiography at that service, whatever the gap', () => {
    expect(consultationFor(CLINIC, lastVisit('2026-11-01'), true)).toEqual({
      service: FOLLOW_ANGIO,
      feeToConfirm: false,
    });
  });

  it('books a patient with no completed visit, and leaves the fee to reception', () => {
    expect(consultationFor(CLINIC, lastVisit(null), false)).toEqual({
      service: LATER,
      feeToConfirm: true,
    });
    expect(consultationFor(CLINIC, lastVisit(null), true)).toEqual({
      service: FOLLOW_ANGIO,
      feeToConfirm: true,
    });
  });

  it('falls back to the nearest service, unpriced, when the exact case is not set up', () => {
    expect(consultationFor([FIRST], FIRST_VISIT, true)).toEqual({
      service: FIRST,
      feeToConfirm: true,
    });
    expect(consultationFor([WITHIN_18], lastVisit('2020-01-01'), false)).toEqual({
      service: WITHIN_18,
      feeToConfirm: true,
    });
    expect(consultationFor([WITHIN_18], lastVisit('2026-01-01'), true)).toEqual({
      service: WITHIN_18,
      feeToConfirm: true,
    });
  });

  it('has nothing to book when the clinic has no consultation of that kind', () => {
    expect(consultationFor([WITHIN_18, LATER], FIRST_VISIT, false)).toBeNull();
    expect(consultationFor([FIRST], lastVisit('2026-01-01'), false)).toBeNull();
  });
});

describe('spokenConsultationFee', () => {
  const pickFor =
    (history: VisitHistory, services = CLINIC) =>
    (angiography: boolean) =>
      consultationFor(services, history, angiography);

  it('says a first visit’s fee, its advance and that tests are extra', () => {
    expect(spokenConsultationFee(FIRST_VISIT, false, pickFor(FIRST_VISIT))).toBe(
      'The consultation fee is ₹6,000. An advance of ₹600 is paid to confirm the booking. Any tests the doctor suggests are charged separately.',
    );
  });

  it('says both fees when the angiography question has not been asked', () => {
    expect(spokenConsultationFee(FIRST_VISIT, undefined, pickFor(FIRST_VISIT))).toBe(
      'The consultation fee is ₹6,000, or ₹7,000 with an angiography. An advance of ₹600 is paid to confirm the booking. Any tests the doctor suggests are charged separately.',
    );
  });

  it('says a follow-up’s fee with no advance and no word about tests', () => {
    const history = lastVisit('2026-01-15');
    expect(spokenConsultationFee(history, false, pickFor(history))).toBe(
      'The consultation fee is ₹3,700.',
    );
  });

  it('leaves the fee to reception for a patient with no completed visit', () => {
    const history = lastVisit(null);
    expect(spokenConsultationFee(history, undefined, pickFor(history))).toBe(FEE_TO_CONFIRM);
    expect(spokenConsultationFee(history, true, pickFor(history))).toBe(FEE_TO_CONFIRM);
  });

  it('never quotes a fee the record cannot settle as if it were everybody’s', () => {
    const history = lastVisit('2026-01-15');
    expect(spokenConsultationFee(history, undefined, pickFor(history, [WITHIN_18]))).toBe(
      'The consultation fee is ₹3,700. With an angiography, the reception will confirm the fee.',
    );
  });

  it('leaves to reception a fee decided at the visit, or one nobody set', () => {
    const atVisit = service('First visit', 'FIRST_VISIT', 600_000, { priceAtVisit: true });
    const unset = service('First visit', 'FIRST_VISIT', null);
    expect(spokenConsultationFee(FIRST_VISIT, false, pickFor(FIRST_VISIT, [atVisit]))).toBe(
      FEE_TO_CONFIRM,
    );
    expect(spokenConsultationFee(FIRST_VISIT, false, pickFor(FIRST_VISIT, [unset]))).toBe(
      FEE_TO_CONFIRM,
    );
  });
});

describe('rupees', () => {
  it('reads paise as rupees, with paise only when there are some', () => {
    expect(rupees(600_000)).toBe('₹6,000');
    expect(rupees(125_050)).toBe('₹1,250.50');
  });
});

describe('every consultation fee, said as a list', () => {
  const service = (
    visitRule: ConsultationService['visitRule'],
    priceMinor: number | null,
    followUpWithinMonths: number | null = null,
    advanceMinor: number | null = null,
  ): ConsultationService => ({
    id: `${visitRule}-${String(followUpWithinMonths)}`,
    name: visitRule,
    priceMinor,
    priceAtVisit: false,
    advanceMinor,
    visitRule,
    followUpWithinMonths,
  });

  it('says each visit rule with its fee, follow-ups from the shortest gap, and the advance', () => {
    const list = consultationFeeList([
      service('FOLLOW_UP', 600000),
      service('FOLLOW_UP_ANGIOGRAPHY', 700000),
      service('FOLLOW_UP', 420000, 48),
      service('FIRST_VISIT', 600000, null, 60000),
      service('FOLLOW_UP', 370000, 18),
      service('FIRST_VISIT_ANGIOGRAPHY', 700000),
    ]);

    expect(list).toBe(
      "The consultation fees are: first visit, ₹6,000, with an advance of ₹600 to confirm the booking; first visit when the patient has had an angiography, ₹7,000; follow-up within 18 months of the last visit, ₹3,700; follow-up within 48 months of the last visit, ₹4,200; follow-up after that, ₹6,000; follow-up when the patient has had an angiography, ₹7,000. Which of these applies to a caller comes from their own record, so for the caller's own fee ask visit_fee, and never let a caller choose one.",
    );
  });

  it('never says a price that is not set, and says nothing for a clinic with no consultations', () => {
    expect(consultationFeeList([service('FIRST_VISIT', null)])).toContain(
      'first visit, fee not listed',
    );
    expect(consultationFeeList([])).toBe('');
  });
});
