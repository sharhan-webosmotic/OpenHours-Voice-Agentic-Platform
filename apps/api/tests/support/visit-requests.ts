import request from 'supertest';
import type { Express } from 'express';
import { jsonBody } from '../../src/test-support/http.js';
import { JPEG_BYTES } from './storage-stub.js';

/** Uploads a JPEG prescription for an appointment, as the holder of `token`. */
export const uploadPrescription = (app: Express, token: string, appointmentId: string) =>
  request(app)
    .post(`/api/v1/appointments/${appointmentId}/prescription`)
    .set('Authorization', `Bearer ${token}`)
    .set('Content-Type', 'image/jpeg')
    .send(JPEG_BYTES);

/** Uploads and marks the visit done, returning the issued prescription's id. */
export const recordVisit = async (
  app: Express,
  token: string,
  appointmentId: string,
): Promise<string> => {
  const uploaded = await uploadPrescription(app, token, appointmentId);

  if (uploaded.status !== 201) {
    throw new Error(`upload failed: ${String(uploaded.status)} ${JSON.stringify(uploaded.body)}`);
  }

  const { prescriptionId } = jsonBody<{ prescriptionId: string }>(uploaded);
  const visit = await request(app)
    .post(`/api/v1/appointments/${appointmentId}/visit`)
    .set('Authorization', `Bearer ${token}`)
    .send({ prescriptionId });

  if (visit.status !== 200) {
    throw new Error(`visit failed: ${String(visit.status)} ${JSON.stringify(visit.body)}`);
  }

  return prescriptionId;
};
