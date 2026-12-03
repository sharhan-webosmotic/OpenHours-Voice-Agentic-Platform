import { z } from 'zod';
import { isClinicDay } from './clinic-time.js';

/**
 * Closing a visit: the prescription that was uploaded for it, and an optional follow-up.
 *
 * D-024: an appointment becomes COMPLETED only this way, so the prescription is required. It
 * is uploaded first (its own request, since it is a file) and named here by id.
 */

/** What a prescription file may be. The API checks the file's own bytes, not just this label. */
export const PRESCRIPTION_FILE_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;

export type PrescriptionFileType = (typeof PRESCRIPTION_FILE_TYPES)[number];

/** 10 MB: a phone photo of a page is 2 to 5 MB, and the database holds the same bound. */
export const PRESCRIPTION_FILE_MAX_BYTES = 10 * 1024 * 1024;

const optionalNote = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z.string().trim().max(1000, 'is too long').nullable(),
);

export const followUpInputSchema = z.object({
  /** The clinic-local day the patient should come back or be called, `YYYY-MM-DD`. */
  dueOn: z.string().refine(isClinicDay, { message: 'must be a date' }),
  notes: optionalNote.default(null),
});

export type FollowUpInput = z.infer<typeof followUpInputSchema>;

/** How a visit was paid for (D-031). */
export const PAYMENT_MODES = ['CASH', 'UPI', 'CARD'] as const;

export type PaymentMode = (typeof PAYMENT_MODES)[number];

/** The most one charge may be: ten lakh rupees, in paise. A typo guard, not a business rule. */
export const VISIT_CHARGE_MAX_MINOR = 100_000_000;

/** More lines than any visit has, and few enough to bound the work one request asks for. */
export const VISIT_CHARGES_MAX = 30;

/**
 * One line of a visit's bill (D-031): a service, and an amount only when its price is decided
 * at the visit. A fixed-price service's amount is the SERVER'S, from the service, so a browser
 * cannot charge a different price by sending one; one sent for it is refused.
 */
export const visitChargeInputSchema = z.object({
  serviceId: z.uuid(),
  amountMinor: z.number().int().min(0).max(VISIT_CHARGE_MAX_MINOR).nullable().default(null),
});

export type VisitChargeInput = z.infer<typeof visitChargeInputSchema>;

/** Charges need a payment mode, and a payment mode needs charges: either half alone is unfinished. */
const paymentModeMatchesCharges = (
  value: { readonly charges: readonly unknown[]; readonly paymentMode: PaymentMode | null },
  context: z.RefinementCtx,
): void => {
  if (value.charges.length > 0 && value.paymentMode === null) {
    context.addIssue({
      code: 'custom',
      message: 'say how the visit was paid',
      path: ['paymentMode'],
    });
  }
  if (value.charges.length === 0 && value.paymentMode !== null) {
    context.addIssue({
      code: 'custom',
      message: 'a payment mode needs at least one charge',
      path: ['paymentMode'],
    });
  }
};

/** The longest reason a correction may give: a sentence, and the database holds the same bound. */
export const VISIT_CHARGE_REASON_MAX = 500;

/**
 * Why a closed visit's charges were corrected (D-033). Optional, and blank is none. Free text the
 * desk typed, so it may name a patient: the API never logs or audits it.
 */
const correctionReason = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z.string().trim().max(VISIT_CHARGE_REASON_MAX, 'is too long').nullable(),
);

/**
 * Correcting a closed visit's bill: the charges and how they were paid, together (a bill with no
 * payment mode is unfinished), and an optional reason for the history (D-033).
 */
export const visitChargesSchema = z
  .object({
    charges: z.array(visitChargeInputSchema).max(VISIT_CHARGES_MAX).default([]),
    paymentMode: z.enum(PAYMENT_MODES).nullable().default(null),
    reason: correctionReason.default(null),
  })
  .superRefine(paymentModeMatchesCharges);

export type VisitChargesInput = z.infer<typeof visitChargesSchema>;

export const completeVisitSchema = z
  .object({
    prescriptionId: z.uuid(),
    followUp: followUpInputSchema.nullable().default(null),
    charges: z.array(visitChargeInputSchema).max(VISIT_CHARGES_MAX).default([]),
    paymentMode: z.enum(PAYMENT_MODES).nullable().default(null),
  })
  .superRefine(paymentModeMatchesCharges);

export type CompleteVisitInput = z.infer<typeof completeVisitSchema>;
