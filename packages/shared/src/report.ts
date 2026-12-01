import { z } from 'zod';
import { addDays, isClinicDay } from './clinic-time.js';

/**
 * Reports (D-029): patients, appointments or calls over a range of clinic-local days, shown
 * as a preview and exported as a PDF. The same query drives both, so the PDF never says
 * something the preview did not.
 */

export const REPORT_TYPES = ['patients', 'appointments', 'calls'] as const;

export type ReportType = (typeof REPORT_TYPES)[number];

/** A year and a day: a full year whichever day it starts on, and no wider. */
export const REPORT_MAX_RANGE_DAYS = 366;

/**
 * The most rows one report holds. A clinic's busiest year is well inside it; past it the
 * report says it was cut short rather than quietly dropping rows.
 */
export const REPORT_MAX_ROWS = 5000;

const clinicDay = z.string().refine(isClinicDay, { message: 'must be a date' });

/** `from` and `to` are clinic-local days, both included. */
export const reportRangeSchema = z
  .object({ from: clinicDay, to: clinicDay })
  .refine((range) => range.from <= range.to, {
    message: 'must be on or after the start date',
    path: ['to'],
  })
  .refine((range) => addDays(range.from, REPORT_MAX_RANGE_DAYS - 1) >= range.to, {
    message: `must be within ${String(REPORT_MAX_RANGE_DAYS)} days of the start date`,
    path: ['to'],
  });

export type ReportRange = z.infer<typeof reportRangeSchema>;
