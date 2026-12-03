import express, { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { PATIENT_IMPORT_CONTENT_TYPE, PATIENT_IMPORT_MAX_BYTES } from '@clinicai/shared';
import { registerRoute } from '../../common/route-registry.js';
import { validate, validatedData } from '../../common/validate.js';
import {
  requireAuth,
  requirePasswordChangeComplete,
  requireUser,
} from '../../common/auth.middleware.js';
import { currentPrincipal } from '../../common/permissions.js';
import { ValidationError } from '../../common/errors.js';
import * as service from './patient-import.service.js';

/**
 * Importing patients from Excel (D-030). Mounted on `/api/v1/patients` BEFORE the patients
 * router, so `/import-template` is not read as a patient id by `GET /:patientId`.
 */

const AUTHENTICATED: readonly RequestHandler[] = [
  requireAuth,
  requireUser,
  requirePasswordChangeComplete,
];

const importQuerySchema = z.object({
  /** `true` checks the file and reports what an import would do, writing nothing. */
  dryRun: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

const problemSchema = z.object({ field: z.string(), message: z.string() });

const importResponseSchema = z.object({
  dryRun: z.boolean(),
  totalRows: z.number().int(),
  toCreate: z.number().int(),
  created: z.number().int(),
  skipped: z.array(
    z.object({
      row: z.number().int(),
      reason: z.enum(['ALREADY_REGISTERED', 'DUPLICATE_IN_FILE']),
    }),
  ),
  invalid: z.array(z.object({ row: z.number().int(), errors: z.array(problemSchema) })),
});

const templateResponseSchema = z.object({ fileName: z.string(), contentBase64: z.string() });

registerRoute({
  method: 'post',
  path: '/api/v1/patients/import',
  summary: 'Import patients from an .xlsx body; ?dryRun=true checks it and writes nothing',
  query: importQuerySchema,
  body: z.instanceof(Buffer),
  response: importResponseSchema,
  permission: 'patients:write',
  phiSensitive: true,
  auditAction: 'patient.imported',
});

registerRoute({
  method: 'get',
  path: '/api/v1/patients/import-template',
  summary: 'The patient import template, one .xlsx sheet with how to fill it in above the headings',
  response: templateResponseSchema,
  permission: 'patients:write',
  phiSensitive: false,
});

/** Express's own raw parser, bounded at the 2 MB the service enforces; nothing else is read. */
const rawWorkbook = express.raw({
  type: [PATIENT_IMPORT_CONTENT_TYPE, 'application/octet-stream'],
  limit: PATIENT_IMPORT_MAX_BYTES,
});

export const patientImportRouter = (): Router => {
  const router = Router();

  router.get('/import-template', ...AUTHENTICATED, async (_req: Request, res: Response) => {
    res.status(200).json(await service.importTemplate(currentPrincipal()));
  });

  router.post(
    '/import',
    ...AUTHENTICATED,
    rawWorkbook,
    validate({ query: importQuerySchema }),
    async (req: Request, res: Response) => {
      const { query } = validatedData<unknown, z.infer<typeof importQuerySchema>>(req);

      if (!Buffer.isBuffer(req.body)) {
        throw new ValidationError(
          'patient import without a file body',
          'The file must be an Excel workbook (.xlsx).',
          [{ field: 'body', message: 'send the file with its Content-Type' }],
        );
      }

      res
        .status(query.dryRun ? 200 : 201)
        .json(
          await service.importPatients(currentPrincipal(), new Uint8Array(req.body), query.dryRun),
        );
    },
  );

  return router;
};
