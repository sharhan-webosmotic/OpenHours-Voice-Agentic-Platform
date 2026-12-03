import express, { Router, type Request, type RequestHandler, type Response } from 'express';
import {
  PRESCRIPTION_FILE_MAX_BYTES,
  PRESCRIPTION_FILE_TYPES,
  completeVisitSchema,
  visitChargesSchema,
  type CompleteVisitInput,
  type VisitChargesInput,
} from '@clinicai/shared';
import { registerRoute } from '../../common/route-registry.js';
import { validate, validatedData } from '../../common/validate.js';
import {
  requireAuth,
  requirePasswordChangeComplete,
  requireUser,
} from '../../common/auth.middleware.js';
import { currentPrincipal } from '../../common/permissions.js';
import { ValidationError } from '../../common/errors.js';
import * as schemas from './visits.schemas.js';
import * as service from './visits.service.js';

/**
 * Closing a visit (D-024). Mounted beside the appointments router on the same prefix, and on
 * `/api/v1/prescriptions` for reading the file back.
 */

const AUTHENTICATED: readonly RequestHandler[] = [
  requireAuth,
  requireUser,
  requirePasswordChangeComplete,
];

registerRoute({
  method: 'post',
  path: '/api/v1/appointments/:appointmentId/prescription',
  summary: 'Upload the prescription for a visit, as a JPEG, PNG or PDF body',
  params: schemas.appointmentParamsSchema,
  body: schemas.prescriptionFileBodySchema,
  response: schemas.uploadResponseSchema,
  permission: 'prescriptions:write',
  phiSensitive: true,
  auditAction: 'prescription.uploaded',
});

registerRoute({
  method: 'post',
  path: '/api/v1/appointments/:appointmentId/visit',
  summary: 'Mark a visit done with its uploaded prescription and an optional follow-up',
  params: schemas.appointmentParamsSchema,
  body: completeVisitSchema,
  response: schemas.completeVisitResponseSchema,
  permission: 'prescriptions:write',
  phiSensitive: true,
  auditAction: 'appointment.visit_completed',
});

registerRoute({
  method: 'put',
  path: '/api/v1/appointments/:appointmentId/charges',
  summary: 'Correct a closed visit’s charges and how it was paid',
  params: schemas.appointmentParamsSchema,
  body: visitChargesSchema,
  permission: 'visit_charges:write',
  phiSensitive: true,
  auditAction: 'visit.charges_updated',
});

registerRoute({
  method: 'get',
  path: '/api/v1/appointments/:appointmentId/charges/history',
  summary: 'Every correction of a closed visit’s charges, newest first',
  params: schemas.appointmentParamsSchema,
  response: schemas.chargesHistoryResponseSchema,
  permission: 'visit_charges:read',
  phiSensitive: true,
  auditAction: 'visit.charges_history_read',
});

registerRoute({
  method: 'get',
  path: '/api/v1/prescriptions/:prescriptionId/file-url',
  summary: 'A short-lived presigned URL for a prescription’s file',
  params: schemas.prescriptionParamsSchema,
  response: schemas.fileUrlResponseSchema,
  permission: 'prescriptions:read',
  phiSensitive: true,
  auditAction: 'prescription.file_accessed',
});

/**
 * The file arrives as the raw body, typed by its Content-Type, so no multipart parser (and
 * no new dependency) is needed. Express's own raw parser, bounded at the same 10 MB the
 * service and the database enforce; anything else is not read at all.
 */
const rawPrescription = express.raw({
  type: [...PRESCRIPTION_FILE_TYPES],
  limit: PRESCRIPTION_FILE_MAX_BYTES,
});

export const visitsRouter = (): Router => {
  const router = Router();

  router.post(
    '/:appointmentId/prescription',
    ...AUTHENTICATED,
    rawPrescription,
    validate({ params: schemas.appointmentParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.AppointmentParams>(req);

      if (!Buffer.isBuffer(req.body)) {
        throw new ValidationError(
          'prescription upload without a file body',
          'The prescription must be a photo (JPEG or PNG) or a PDF.',
          [{ field: 'body', message: 'send the file with its Content-Type' }],
        );
      }

      const result = await service.uploadPrescription(
        currentPrincipal(),
        params.appointmentId,
        new Uint8Array(req.body),
      );

      res.status(201).json(result);
    },
  );

  router.post(
    '/:appointmentId/visit',
    ...AUTHENTICATED,
    validate({ params: schemas.appointmentParamsSchema, body: completeVisitSchema }),
    async (req: Request, res: Response) => {
      const { params, body } = validatedData<
        schemas.AppointmentParams,
        unknown,
        CompleteVisitInput
      >(req);

      res
        .status(200)
        .json(await service.completeVisit(currentPrincipal(), params.appointmentId, body));
    },
  );

  router.put(
    '/:appointmentId/charges',
    ...AUTHENTICATED,
    validate({ params: schemas.appointmentParamsSchema, body: visitChargesSchema }),
    async (req: Request, res: Response) => {
      const { params, body } = validatedData<schemas.AppointmentParams, unknown, VisitChargesInput>(
        req,
      );

      await service.updateCharges(currentPrincipal(), params.appointmentId, body);

      res.status(204).end();
    },
  );

  router.get(
    '/:appointmentId/charges/history',
    ...AUTHENTICATED,
    validate({ params: schemas.appointmentParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.AppointmentParams>(req);

      res.status(200).json(await service.chargesHistory(currentPrincipal(), params.appointmentId));
    },
  );

  return router;
};

export const prescriptionsRouter = (): Router => {
  const router = Router();

  router.get(
    '/:prescriptionId/file-url',
    ...AUTHENTICATED,
    validate({ params: schemas.prescriptionParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.PrescriptionParams>(req);

      res
        .status(200)
        .json(await service.prescriptionFileUrl(currentPrincipal(), params.prescriptionId));
    },
  );

  return router;
};
