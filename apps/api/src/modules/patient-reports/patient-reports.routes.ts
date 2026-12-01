import express, { Router, type Request, type RequestHandler, type Response } from 'express';
import { PATIENT_REPORT_FILE_MAX_BYTES, PATIENT_REPORT_FILE_TYPES } from '@clinicai/shared';
import { registerRoute } from '../../common/route-registry.js';
import { validate, validatedData } from '../../common/validate.js';
import {
  requireAuth,
  requirePasswordChangeComplete,
  requireUser,
} from '../../common/auth.middleware.js';
import { currentPrincipal } from '../../common/permissions.js';
import { ValidationError } from '../../common/errors.js';
import * as schemas from './patient-reports.schemas.js';
import * as service from './patient-reports.service.js';

/**
 * A patient's previous medical reports (D-028). Mounted beside the patients router on the
 * same prefix, and on `/api/v1/patient-reports` for reading a file back, as the prescription
 * routes are (D-024).
 */

const AUTHENTICATED: readonly RequestHandler[] = [
  requireAuth,
  requireUser,
  requirePasswordChangeComplete,
];

registerRoute({
  method: 'post',
  path: '/api/v1/patients/:patientId/reports',
  summary: 'Upload one previous medical report for a patient, as a JPEG, PNG or PDF body',
  params: schemas.patientParamsSchema,
  body: schemas.reportFileBodySchema,
  response: schemas.uploadResponseSchema,
  permission: 'prescriptions:write',
  phiSensitive: true,
  auditAction: 'patient_report.uploaded',
});

registerRoute({
  method: 'get',
  path: '/api/v1/patients/:patientId/reports',
  summary: 'A patient’s previous medical reports: type, size, uploader and date',
  params: schemas.patientParamsSchema,
  response: schemas.reportListResponseSchema,
  permission: 'prescriptions:read',
  phiSensitive: true,
  auditAction: 'patient_report.read',
});

registerRoute({
  method: 'get',
  path: '/api/v1/patient-reports/:reportId/file-url',
  summary: 'A short-lived presigned URL for a patient report’s file',
  params: schemas.reportParamsSchema,
  response: schemas.fileUrlResponseSchema,
  permission: 'prescriptions:read',
  phiSensitive: true,
  auditAction: 'patient_report.file_accessed',
});

/**
 * The file arrives as the raw body, typed by its Content-Type, so no multipart parser (and
 * no new dependency) is needed. Express's own raw parser, bounded at the same 10 MB the
 * service and the database enforce; anything else is not read at all.
 */
const rawReport = express.raw({
  type: [...PATIENT_REPORT_FILE_TYPES],
  limit: PATIENT_REPORT_FILE_MAX_BYTES,
});

export const patientReportsRouter = (): Router => {
  const router = Router();

  router.post(
    '/:patientId/reports',
    ...AUTHENTICATED,
    rawReport,
    validate({ params: schemas.patientParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.PatientParams>(req);

      if (!Buffer.isBuffer(req.body)) {
        throw new ValidationError(
          'patient report upload without a file body',
          'A report must be a photo (JPEG or PNG) or a PDF.',
          [{ field: 'body', message: 'send the file with its Content-Type' }],
        );
      }

      const result = await service.uploadReport(
        currentPrincipal(),
        params.patientId,
        new Uint8Array(req.body),
      );

      res.status(201).json(result);
    },
  );

  router.get(
    '/:patientId/reports',
    ...AUTHENTICATED,
    validate({ params: schemas.patientParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.PatientParams>(req);

      res
        .status(200)
        .json({ items: await service.listReports(currentPrincipal(), params.patientId) });
    },
  );

  return router;
};

export const patientReportFilesRouter = (): Router => {
  const router = Router();

  router.get(
    '/:reportId/file-url',
    ...AUTHENTICATED,
    validate({ params: schemas.reportParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.ReportParams>(req);

      res.status(200).json(await service.reportFileUrl(currentPrincipal(), params.reportId));
    },
  );

  return router;
};
