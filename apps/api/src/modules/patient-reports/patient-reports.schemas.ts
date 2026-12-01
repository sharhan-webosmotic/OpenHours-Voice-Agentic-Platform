import { z } from 'zod';
import { PATIENT_REPORT_FILE_TYPES } from '@clinicai/shared';

export const patientParamsSchema = z.object({ patientId: z.uuid() });

export const reportParamsSchema = z.object({ reportId: z.uuid() });

export const uploadResponseSchema = z.object({ reportId: z.uuid() });

/**
 * One report as a list shows it: what it is and who added it, never what it says. There is
 * no file name, because a file name often carries the patient's name (D-028).
 */
export const reportViewSchema = z.object({
  id: z.uuid(),
  contentType: z.enum(PATIENT_REPORT_FILE_TYPES),
  sizeBytes: z.number().int(),
  uploadedBy: z.string().nullable(),
  createdAt: z.string(),
});

export const reportListResponseSchema = z.object({ items: z.array(reportViewSchema) });

export const fileUrlResponseSchema = z.object({
  /** A short-lived presigned URL. Never a path on our API: no route may stream (D-007). */
  url: z.string(),
  expiresInSeconds: z.number(),
});

/**
 * The upload body is the file itself, not JSON: declared so the route registry describes it,
 * and checked for real in the service from the file's own bytes.
 */
export const reportFileBodySchema = z.instanceof(Buffer);

export type PatientParams = z.infer<typeof patientParamsSchema>;
export type ReportParams = z.infer<typeof reportParamsSchema>;
export type ReportView = z.infer<typeof reportViewSchema>;
