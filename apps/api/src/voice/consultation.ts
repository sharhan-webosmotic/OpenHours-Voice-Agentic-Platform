import type { ClinicDay, VisitRule } from '@clinicai/shared';

/**
 * Which consultation a caller is booking, and what it costs, from the clinic's own services
 * (client requirements, 2026-12-10).
 *
 * ─── THE SERVER CHOOSES, NEVER THE AGENT ────────────────────────────────────────────
 *
 * A clinic marks its consultation services with a visit rule: a first visit, a follow-up
 * within so many months of the last completed visit, and each with an angiography. The agent
 * only says "consultation" and passes the caller's answers. Who the caller is comes from
 * their own line, and how long since their last visit comes from the clinic's records. So the
 * prompt holds no prices and no tiers, and a price the clinic changes on its Services page is
 * the price the next caller hears.
 *
 * ─── WHAT COUNTS ────────────────────────────────────────────────────────────────────
 *
 *   - anybody already in the clinic's records is a follow-up, imported patients included
 *   - the gap runs from the last COMPLETED visit: a booking that was cancelled or missed is
 *     not a visit
 *   - a follow-up with no completed visit on record cannot be priced from the record, so the
 *     fee is left for reception to confirm, and the booking still goes ahead
 */

export type ConsultationService = {
  readonly id: string;
  readonly name: string;
  readonly priceMinor: number | null;
  readonly priceAtVisit: boolean;
  readonly advanceMinor: number | null;
  readonly visitRule: VisitRule;
  readonly followUpWithinMonths: number | null;
};

/** `first`: nobody in the records. `follow-up`: a patient, with their last completed visit. */
export type VisitHistory =
  | { readonly kind: 'first' }
  | {
      readonly kind: 'follow-up';
      readonly lastCompleted: ClinicDay | null;
      readonly today: ClinicDay;
    };

export type Consultation = {
  readonly service: ConsultationService;
  /** The record cannot say which fee applies, so reception confirms it. */
  readonly feeToConfirm: boolean;
};

const twoDigits = (value: number): string => String(value).padStart(2, '0');

/**
 * Whether `today` is no later than `months` after `last`, on the clinic's calendar.
 *
 * Calendar months, not thirty-day blocks: a visit on 31 August is within six months until
 * 28 February (or the 29th), the last day that month has.
 */
export const withinMonths = (last: ClinicDay, today: ClinicDay, months: number): boolean => {
  const [year, month, day] = last.split('-').map(Number) as [number, number, number];
  const total = year * 12 + (month - 1) + months;
  const limitYear = Math.floor(total / 12);
  const limitMonth = (total % 12) + 1;
  const daysInMonth = new Date(Date.UTC(limitYear, limitMonth, 0)).getUTCDate();
  const limit = `${String(limitYear)}-${twoDigits(limitMonth)}-${twoDigits(Math.min(day, daysInMonth))}`;

  return today <= limit;
};

/** The follow-ups, shortest gap first, with the open-ended one (no gap) last. */
const followUpsByGap = (services: readonly ConsultationService[]): readonly ConsultationService[] =>
  services
    .filter((service) => service.visitRule === 'FOLLOW_UP')
    .sort(
      (a, b) =>
        (a.followUpWithinMonths ?? Number.MAX_SAFE_INTEGER) -
        (b.followUpWithinMonths ?? Number.MAX_SAFE_INTEGER),
    );

const exactly = (service: ConsultationService): Consultation => ({ service, feeToConfirm: false });

const toConfirm = (service: ConsultationService): Consultation => ({ service, feeToConfirm: true });

/**
 * The consultation this caller is booking, or null when the clinic has none that fits.
 *
 * A service the clinic has not set up for the exact case (a first visit with an angiography,
 * say) falls back to the nearest one so the booking can still be made, with the fee left for
 * reception: quoting the nearest service's price would be quoting the wrong one.
 */
export const consultationFor = (
  services: readonly ConsultationService[],
  history: VisitHistory,
  angiography: boolean,
): Consultation | null => {
  const withRule = (rule: VisitRule) => services.find((service) => service.visitRule === rule);

  if (history.kind === 'first') {
    const exact = withRule(angiography ? 'FIRST_VISIT_ANGIOGRAPHY' : 'FIRST_VISIT');
    const nearest = withRule('FIRST_VISIT') ?? withRule('FIRST_VISIT_ANGIOGRAPHY');

    return exact !== undefined ? exactly(exact) : nearest === undefined ? null : toConfirm(nearest);
  }

  const followUps = followUpsByGap(services);
  const longest = followUps.at(-1);
  const withAngiography = withRule('FOLLOW_UP_ANGIOGRAPHY');

  if (history.lastCompleted === null) {
    const nearest = (angiography ? withAngiography : undefined) ?? longest ?? withAngiography;
    return nearest === undefined ? null : toConfirm(nearest);
  }

  if (angiography && withAngiography !== undefined) {
    return exactly(withAngiography);
  }

  const { lastCompleted, today } = history;
  const tier = followUps.find(
    (service) =>
      service.followUpWithinMonths === null ||
      withinMonths(lastCompleted, today, service.followUpWithinMonths),
  );

  if (tier !== undefined) {
    // An angiography the clinic has no follow-up service for is a fee reception settles.
    return angiography ? toConfirm(tier) : exactly(tier);
  }

  const nearest = longest ?? withAngiography;
  return nearest === undefined ? null : toConfirm(nearest);
};

/**
 * "₹6,000", or "₹1,250.50". Stored in paise and divided only here, so a raw `600000` is never
 * read aloud as six lakh.
 */
export const rupees = (minor: number): string =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: minor % 100 === 0 ? 0 : 2,
  }).format(minor / 100);

/** The fee as a known amount, or null when it cannot be said from the record. */
const knownFee = (consultation: Consultation | null): number | null =>
  consultation === null ||
  consultation.feeToConfirm ||
  consultation.service.priceAtVisit ||
  consultation.service.priceMinor === null
    ? null
    : consultation.service.priceMinor;

/** The advance for a fee that is known. A fee reception confirms has its advance confirmed too. */
const advanceOf = (consultation: Consultation | null): number | null => {
  const advance =
    knownFee(consultation) === null ? null : (consultation?.service.advanceMinor ?? null);
  return advance === null || advance === 0 ? null : advance;
};

export const FEE_TO_CONFIRM = 'The reception will confirm the fee for this visit when they call.';

/** Said with a first visit's fee: tests are a separate charge, and the client asked for it. */
const TESTS_EXTRA = 'Any tests the doctor suggests are charged separately.';

const advanceSentence = (advance: number | null, angiographyAdvance: number | null): string => {
  if (advance !== null && angiographyAdvance !== null && advance !== angiographyAdvance) {
    return `An advance of ${rupees(advance)}, or ${rupees(angiographyAdvance)} with an angiography, is paid to confirm the booking.`;
  }
  const either = advance ?? angiographyAdvance;
  return either === null ? '' : `An advance of ${rupees(either)} is paid to confirm the booking.`;
};

/** The fee sentence when the caller has not said whether they had an angiography. */
const unaskedFee = (plain: number | null, angio: number | null): string => {
  if (plain !== null && angio !== null) {
    return plain === angio
      ? `The consultation fee is ${rupees(plain)}.`
      : `The consultation fee is ${rupees(plain)}, or ${rupees(angio)} with an angiography.`;
  }
  return plain !== null
    ? `The consultation fee is ${rupees(plain)}. With an angiography, the reception will confirm the fee.`
    : `With an angiography, the consultation fee is ${rupees(angio ?? 0)}. Otherwise the reception will confirm the fee.`;
};

/**
 * The consultation fee, as the agent says it when the caller asks.
 *
 * `angiography` is the caller's answer, or undefined when it has not been asked. Unasked, both
 * fees are said when they differ, so the agent need not ask a medical question to quote a fee.
 * A fee the record cannot settle is never guessed: reception confirms it.
 */
export const spokenConsultationFee = (
  history: VisitHistory,
  angiography: boolean | undefined,
  pick: (angiography: boolean) => Consultation | null,
): string => {
  if (angiography !== undefined) {
    const answered = pick(angiography);
    const fee = knownFee(answered);

    return fee === null
      ? FEE_TO_CONFIRM
      : [
          `The consultation fee is ${rupees(fee)}.`,
          advanceSentence(advanceOf(answered), null),
          history.kind === 'first' ? TESTS_EXTRA : '',
        ]
          .filter((part) => part !== '')
          .join(' ');
  }

  const plain = pick(false);
  const withAngiography = pick(true);

  if (knownFee(plain) === null && knownFee(withAngiography) === null) {
    return FEE_TO_CONFIRM;
  }

  return [
    unaskedFee(knownFee(plain), knownFee(withAngiography)),
    advanceSentence(advanceOf(plain), advanceOf(withAngiography)),
    history.kind === 'first' ? TESTS_EXTRA : '',
  ]
    .filter((part) => part !== '')
    .join(' ');
};

/**
 * Every consultation fee the clinic has set, as one sentence (2026-12-21, amends D-035).
 *
 * Callers ask "what is the follow-up fee?" or "and with an angiography?" before they book, and
 * the agent could only answer for the caller's own case. The whole list is now said on
 * request, straight from the Services page, so it is still never in the prompt and a changed
 * price is the price the next caller hears. WHICH fee a caller pays is still the server's
 * choice from their record (`consultationFor`): the list informs, it never lets a caller pick.
 */
export const consultationFeeList = (services: readonly ConsultationService[]): string => {
  const fee = (service: ConsultationService): string => {
    const price = service.priceAtVisit
      ? 'fee decided at the visit'
      : service.priceMinor === null
        ? 'fee not listed'
        : rupees(service.priceMinor);
    const advance =
      service.advanceMinor === null || service.advanceMinor <= 0
        ? ''
        : `, with an advance of ${rupees(service.advanceMinor)} to confirm the booking`;
    return `${price}${advance}`;
  };
  const withRule = (rule: VisitRule) => services.find((service) => service.visitRule === rule);
  const followUps = followUpsByGap(services);
  const first = withRule('FIRST_VISIT');
  const firstAngiography = withRule('FIRST_VISIT_ANGIOGRAPHY');
  const followUpAngiography = withRule('FOLLOW_UP_ANGIOGRAPHY');

  const lines = [
    first === undefined ? '' : `first visit, ${fee(first)}`,
    firstAngiography === undefined
      ? ''
      : `first visit when the patient has had an angiography, ${fee(firstAngiography)}`,
    ...followUps.map((service, index) =>
      service.followUpWithinMonths === null
        ? `follow-up${index === 0 ? '' : ' after that'}, ${fee(service)}`
        : `follow-up within ${String(service.followUpWithinMonths)} months of the last visit, ${fee(service)}`,
    ),
    followUpAngiography === undefined
      ? ''
      : `follow-up when the patient has had an angiography, ${fee(followUpAngiography)}`,
  ].filter((line) => line !== '');

  return lines.length === 0
    ? ''
    : `The consultation fees are: ${lines.join('; ')}. Which of these applies to a caller comes from their own record, so for the caller's own fee ask visit_fee, and never let a caller choose one.`;
};
