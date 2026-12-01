import { z } from 'zod';

export const appointmentParamsSchema = z.object({ appointmentId: z.uuid() });

export const prescriptionParamsSchema = z.object({ prescriptionId: z.uuid() });

export const uploadResponseSchema = z.object({ prescriptionId: z.uuid() });

/** The follow-up a closed visit booked, or null when the desk must choose its time. */
export const completeVisitResponseSchema = z.object({
  followUpAppointment: z.object({ id: z.uuid(), startAt: z.string() }).nullable(),
});

export const fileUrlResponseSchema = z.object({
  /** A short-lived presigned URL. Never a path on our API: no route may stream (D-007). */
  url: z.string(),
  expiresInSeconds: z.number(),
});

/**
 * The upload body is the file itself, not JSON: declared so the route registry describes it,
 * and checked for real in the service from the file's own bytes.
 */
export const prescriptionFileBodySchema = z.instanceof(Buffer);

export type AppointmentParams = z.infer<typeof appointmentParamsSchema>;
export type PrescriptionParams = z.infer<typeof prescriptionParamsSchema>;
