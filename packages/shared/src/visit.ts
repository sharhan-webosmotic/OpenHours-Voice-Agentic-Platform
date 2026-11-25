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

export const completeVisitSchema = z.object({
  prescriptionId: z.uuid(),
  followUp: followUpInputSchema.nullable().default(null),
});

export type CompleteVisitInput = z.infer<typeof completeVisitSchema>;
