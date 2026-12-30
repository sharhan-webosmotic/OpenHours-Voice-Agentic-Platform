import { Router, type Request, type RequestHandler, type Response } from 'express';
import { reportQuerySchema, type ReportQuery } from '@clinicai/shared';
import { registerRoute } from '../../common/route-registry.js';
import { validate, validatedData } from '../../common/validate.js';
import {
  requireAuth,
  requirePasswordChangeComplete,
  requireUser,
} from '../../common/auth.middleware.js';
import { currentPrincipal } from '../../common/permissions.js';
import * as schemas from './reports.schemas.js';
import * as service from './reports.service.js';

/**
 * Reports (D-029): `/api/v1/reports/:type` for the preview, and `/api/v1/reports/:type/pdf`
 * and `/api/v1/reports/:type/xlsx` for the exports, each over `?from=&to=` clinic-local days,
 * and for appointments an optional `?bookedBy=`.
 * The clinic owner only.
 */

const AUTHENTICATED: readonly RequestHandler[] = [
  requireAuth,
  requireUser,
  requirePasswordChangeComplete,
];

registerRoute({
  method: 'get',
  path: '/api/v1/reports/:type',
  summary: 'A patients, appointments or call logs report over a range of days, as data',
  params: schemas.reportParamsSchema,
  query: reportQuerySchema,
  response: schemas.reportDocumentSchema,
  permission: 'reports:read',
  phiSensitive: true,
  auditAction: 'report.generated',
});

registerRoute({
  method: 'get',
  path: '/api/v1/reports/:type/pdf',
  summary: 'The same report as a PDF: a presigned URL, or the file when no storage is set up',
  params: schemas.reportParamsSchema,
  query: reportQuerySchema,
  response: schemas.reportFileResponseSchema,
  permission: 'reports:read',
  phiSensitive: true,
  auditAction: 'report.exported',
});

registerRoute({
  method: 'get',
  path: '/api/v1/reports/:type/xlsx',
  summary: 'The same report as an Excel workbook, one value per column',
  params: schemas.reportParamsSchema,
  query: reportQuerySchema,
  response: schemas.reportFileResponseSchema,
  permission: 'reports:read',
  phiSensitive: true,
  auditAction: 'report.exported',
});

export const reportsRouter = (): Router => {
  const router = Router();

  router.get(
    '/:type/pdf',
    ...AUTHENTICATED,
    validate({ params: schemas.reportParamsSchema, query: reportQuerySchema }),
    async (req: Request, res: Response) => {
      const { params, query } = validatedData<schemas.ReportParams, ReportQuery>(req);
      res.status(200).json(await service.exportReportPdf(currentPrincipal(), params.type, query));
    },
  );

  router.get(
    '/:type/xlsx',
    ...AUTHENTICATED,
    validate({ params: schemas.reportParamsSchema, query: reportQuerySchema }),
    async (req: Request, res: Response) => {
      const { params, query } = validatedData<schemas.ReportParams, ReportQuery>(req);
      res.status(200).json(await service.exportReportXlsx(currentPrincipal(), params.type, query));
    },
  );

  router.get(
    '/:type',
    ...AUTHENTICATED,
    validate({ params: schemas.reportParamsSchema, query: reportQuerySchema }),
    async (req: Request, res: Response) => {
      const { params, query } = validatedData<schemas.ReportParams, ReportQuery>(req);
      res.status(200).json(await service.previewReport(currentPrincipal(), params.type, query));
    },
  );

  return router;
};
