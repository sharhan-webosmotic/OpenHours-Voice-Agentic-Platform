import request from 'supertest';
import type { Express } from 'express';
import { jsonBody } from '../../src/test-support/http.js';
import { JPEG_BYTES } from './storage-stub.js';

/** Uploads a JPEG report for a patient, as the holder of `token` (D-028). */
export const uploadReport = (app: Express, token: string, patientId: string) =>
  request(app)
    .post(`/api/v1/patients/${patientId}/reports`)
    .set('Authorization', `Bearer ${token}`)
    .set('Content-Type', 'image/jpeg')
    .send(JPEG_BYTES);

/** Uploads a report and returns its id, failing loudly if the upload did not succeed. */
export const addReport = async (
  app: Express,
  token: string,
  patientId: string,
): Promise<string> => {
  const uploaded = await uploadReport(app, token, patientId);

  if (uploaded.status !== 201) {
    throw new Error(
      `report upload failed: ${String(uploaded.status)} ${JSON.stringify(uploaded.body)}`,
    );
  }

  return jsonBody<{ reportId: string }>(uploaded).reportId;
};
