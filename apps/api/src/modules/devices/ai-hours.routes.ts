import { Router, type Request, type RequestHandler, type Response } from 'express';
import { currentPrincipal } from '../../common/permissions.js';
import { validate, validatedData } from '../../common/validate.js';
import { registerRoute } from '../../common/route-registry.js';
import {
  requireAuth,
  requirePasswordChangeComplete,
  requireUser,
} from '../../common/auth.middleware.js';
import * as aiHours from './ai-hours.service.js';
import * as schemas from './devices.schemas.js';

/**
 * The clinic's AI hours, from the dashboard (D-042): one set, followed by every SIM of every
 * signed-in CallFlow phone. The phone reads them on `/devices/me/ai-hours` and cannot change
 * them.
 *
 * Every route declares `devices:read`, the owner's cell for the phones these hours drive. The
 * service then also checks the `forwarding_schedules` action, which the owner is granted.
 * None is PHI-sensitive: times and days carry no patient data. The writes are audited in the
 * service.
 */

const AUTHENTICATED: readonly RequestHandler[] = [
  requireAuth,
  requireUser,
  requirePasswordChangeComplete,
];

registerRoute({
  method: 'get',
  path: '/api/v1/ai-hours',
  summary: "The clinic's AI hours, with the clinic time zone",
  response: schemas.clinicAiHoursListSchema,
  permission: 'devices:read',
  phiSensitive: false,
});

registerRoute({
  method: 'post',
  path: '/api/v1/ai-hours',
  summary: 'Add AI hours for every clinic phone',
  body: schemas.dashboardCreateAiHoursBodySchema,
  response: schemas.clinicAiHoursViewSchema,
  permission: 'devices:read',
  phiSensitive: false,
  auditAction: 'ai_hours.created',
});

registerRoute({
  method: 'patch',
  path: '/api/v1/ai-hours/:aiHoursId',
  summary: 'Change AI hours, at the version last read',
  params: schemas.aiHoursParamsSchema,
  body: schemas.dashboardUpdateAiHoursBodySchema,
  response: schemas.clinicAiHoursViewSchema,
  permission: 'devices:read',
  phiSensitive: false,
  auditAction: 'ai_hours.updated',
});

registerRoute({
  method: 'delete',
  path: '/api/v1/ai-hours/:aiHoursId',
  summary: 'Delete AI hours, at the version last read',
  params: schemas.aiHoursParamsSchema,
  query: schemas.deleteAiHoursQuerySchema,
  permission: 'devices:read',
  phiSensitive: false,
  auditAction: 'ai_hours.deleted',
});

registerRoute({
  method: 'put',
  path: '/api/v1/ai-hours/:aiHoursId/removed-sims/:simId',
  summary: 'Stop these AI hours on one SIM, keeping them on the list and on other SIMs',
  params: schemas.aiHoursSimParamsSchema,
  response: schemas.clinicAiHoursViewSchema,
  permission: 'devices:read',
  phiSensitive: false,
  auditAction: 'ai_hours.sim_removed',
});

registerRoute({
  method: 'delete',
  path: '/api/v1/ai-hours/:aiHoursId/removed-sims/:simId',
  summary: 'Put these AI hours back on one SIM',
  params: schemas.aiHoursSimParamsSchema,
  response: schemas.clinicAiHoursViewSchema,
  permission: 'devices:read',
  phiSensitive: false,
  auditAction: 'ai_hours.sim_restored',
});

export const aiHoursRouter = (): Router => {
  const router = Router();

  router.get('/', ...AUTHENTICATED, async (_req: Request, res: Response) => {
    res.status(200).json(await aiHours.listClinicAiHours(currentPrincipal()));
  });

  router.post(
    '/',
    ...AUTHENTICATED,
    validate({ body: schemas.dashboardCreateAiHoursBodySchema }),
    async (req: Request, res: Response) => {
      const { body } = validatedData<unknown, unknown, schemas.DashboardCreateAiHoursBody>(req);

      res.status(201).json(await aiHours.createClinicAiHours(currentPrincipal(), body));
    },
  );

  router.patch(
    '/:aiHoursId',
    ...AUTHENTICATED,
    validate({
      params: schemas.aiHoursParamsSchema,
      body: schemas.dashboardUpdateAiHoursBodySchema,
    }),
    async (req: Request, res: Response) => {
      const { params, body } = validatedData<
        schemas.AiHoursParams,
        unknown,
        schemas.DashboardUpdateAiHoursBody
      >(req);

      res
        .status(200)
        .json(await aiHours.updateClinicAiHours(currentPrincipal(), params.aiHoursId, body));
    },
  );

  router.delete(
    '/:aiHoursId',
    ...AUTHENTICATED,
    validate({ params: schemas.aiHoursParamsSchema, query: schemas.deleteAiHoursQuerySchema }),
    async (req: Request, res: Response) => {
      const { params, query } = validatedData<schemas.AiHoursParams, schemas.DeleteAiHoursQuery>(
        req,
      );

      await aiHours.deleteClinicAiHours(currentPrincipal(), params.aiHoursId, query.version);
      res.status(204).end();
    },
  );

  router.put(
    '/:aiHoursId/removed-sims/:simId',
    ...AUTHENTICATED,
    validate({ params: schemas.aiHoursSimParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.AiHoursSimParams>(req);

      res
        .status(200)
        .json(
          await aiHours.removeClinicAiHoursFromSim(
            currentPrincipal(),
            params.aiHoursId,
            params.simId,
          ),
        );
    },
  );

  router.delete(
    '/:aiHoursId/removed-sims/:simId',
    ...AUTHENTICATED,
    validate({ params: schemas.aiHoursSimParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.AiHoursSimParams>(req);

      res
        .status(200)
        .json(
          await aiHours.restoreClinicAiHoursToSim(
            currentPrincipal(),
            params.aiHoursId,
            params.simId,
          ),
        );
    },
  );

  return router;
};
