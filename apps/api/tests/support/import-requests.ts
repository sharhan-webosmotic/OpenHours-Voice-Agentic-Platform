import ExcelJS from 'exceljs';
import request from 'supertest';
import type { Express } from 'express';
import { PATIENT_IMPORT_CONTENT_TYPE } from '@clinicai/shared';

/** An .xlsx with the template's two required headings and these rows (D-030). Synthetic data. */
export const patientWorkbook = async (
  rows: readonly (readonly [string, string])[],
): Promise<Buffer> => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Patients');
  sheet.addRow(['Full name', 'Phone']);
  for (const row of rows) {
    sheet.addRow([...row]);
  }
  return Buffer.from(await book.xlsx.writeBuffer());
};

/** Sends a workbook to the import, as a dry run unless told otherwise. */
export const importPatients = (app: Express, token: string, file: Buffer, dryRun = true) =>
  request(app)
    .post(`/api/v1/patients/import?dryRun=${String(dryRun)}`)
    .set('Authorization', `Bearer ${token}`)
    .set('Content-Type', PATIENT_IMPORT_CONTENT_TYPE)
    .send(file);
