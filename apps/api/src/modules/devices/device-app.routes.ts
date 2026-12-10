import { Router, type Request, type RequestHandler, type Response } from 'express';
import { UnauthorizedError } from '../../common/errors.js';
import { getContext } from '../../common/request-context.js';
import { registerRoute } from '../../common/route-registry.js';
import { validate, validatedData } from '../../common/validate.js';
import { requireDevice } from '../../common/auth.middleware.js';
import { tenantDb, tenantMiddleware } from '../../db/tenant.middleware.js';
import * as aiHours from './ai-hours.service.js';
import * as schemas from './devices.schemas.js';
import * as service from './devices.service.js';
import type { DevicePrincipal } from './devices.service.js';

/**
 * The CallFlow phone's own endpoints (D-034), and the ONLY routes a device token reaches.
 *
 * `requireDevice` resolves the token to a phone and its clinic, and refuses one that is signed
 * out or whose owner or clinic can no longer keep it signed in. Everything below acts on THAT
 * phone: no route takes a device id from the request, so a phone cannot name another.
 *
 * MOUNTED BEFORE the dashboard's devices router on the same prefix, so `/me/...` is matched
 * here and never read as a device id there.
 *
 * No `permission` on any of them: a device principal has no role, so it cannot satisfy a
 * matrix cell. The control is the device token and the checks behind it. None carries patient
 * data, and the writes are audited in the services.
 */

const DEVICE: readonly RequestHandler[] = [requireDevice, tenantMiddleware];

/** The phone this request authenticated as, from the request context and nowhere else. */
const currentDevice = (): DevicePrincipal => {
  const context = getContext();

  if (context?.deviceId === undefined || context.organisationId === undefined) {
    throw new UnauthorizedError('not a device principal', 'Device authentication is required.');
  }

  return { deviceId: context.deviceId, organisationId: context.organisationId };
};

registerRoute({
  method: 'put',
  path: '/api/v1/devices/me',
  summary: 'The phone reports its details and its complete list of SIMs',
  body: schemas.deviceStateBodySchema,
  response: schemas.deviceStateResponseSchema,
  phiSensitive: false,
});

registerRoute({
  method: 'post',
  path: '/api/v1/devices/me/sign-out',
  summary: 'The phone signs itself out, and its token stops working',
  phiSensitive: false,
  auditAction: 'device.signed_out',
});

registerRoute({
  method: 'get',
  path: '/api/v1/devices/me/ai-hours',
  summary: 'Every window of AI hours on this phone, with the clinic time zone',
  response: schemas.deviceAiHoursResponseSchema,
  phiSensitive: false,
});

registerRoute({
  method: 'post',
  path: '/api/v1/devices/me/ai-hours',
  summary: 'Add AI hours from the phone. Resending the same id returns the row already made',
  body: schemas.deviceCreateAiHoursBodySchema,
  response: schemas.aiHoursViewSchema,
  phiSensitive: false,
  auditAction: 'ai_hours.created',
});

registerRoute({
  method: 'patch',
  path: '/api/v1/devices/me/ai-hours/:aiHoursId',
  summary: 'Change AI hours from the phone, at the version last read',
  params: schemas.aiHoursParamsSchema,
  body: schemas.deviceUpdateAiHoursBodySchema,
  response: schemas.aiHoursViewSchema,
  phiSensitive: false,
  auditAction: 'ai_hours.updated',
});

registerRoute({
  method: 'delete',
  path: '/api/v1/devices/me/ai-hours/:aiHoursId',
  summary: 'Delete AI hours from the phone, at the version last read',
  params: schemas.aiHoursParamsSchema,
  query: schemas.deleteAiHoursQuerySchema,
  phiSensitive: false,
  auditAction: 'ai_hours.deleted',
});

export const deviceAppRouter = (): Router => {
  const router = Router();

  router.put(
    '/me',
    ...DEVICE,
    validate({ body: schemas.deviceStateBodySchema }),
    async (req: Request, res: Response) => {
      const { body } = validatedData<unknown, unknown, schemas.DeviceStateBody>(req);

      res.status(200).json(await service.reportState(tenantDb(req), currentDevice(), body));
    },
  );

  router.post('/me/sign-out', ...DEVICE, async (req: Request, res: Response) => {
    await service.signOutSelf(tenantDb(req), currentDevice());
    res.status(204).end();
  });

  router.get('/me/ai-hours', ...DEVICE, async (req: Request, res: Response) => {
    res.status(200).json(await aiHours.listForDevice(tenantDb(req), currentDevice()));
  });

  router.post(
    '/me/ai-hours',
    ...DEVICE,
    validate({ body: schemas.deviceCreateAiHoursBodySchema }),
    async (req: Request, res: Response) => {
      const { body } = validatedData<unknown, unknown, schemas.DeviceCreateAiHoursBody>(req);
      const result = await aiHours.createFromDevice(tenantDb(req), currentDevice(), body);

      // 201 when this request made the row, 200 when a resend found the one it made before.
      res.status(result.created ? 201 : 200).json(result.view);
    },
  );

  router.patch(
    '/me/ai-hours/:aiHoursId',
    ...DEVICE,
    validate({ params: schemas.aiHoursParamsSchema, body: schemas.deviceUpdateAiHoursBodySchema }),
    async (req: Request, res: Response) => {
      const { params, body } = validatedData<
        schemas.AiHoursParams,
        unknown,
        schemas.DeviceUpdateAiHoursBody
      >(req);

      res
        .status(200)
        .json(
          await aiHours.updateFromDevice(tenantDb(req), currentDevice(), params.aiHoursId, body),
        );
    },
  );

  router.delete(
    '/me/ai-hours/:aiHoursId',
    ...DEVICE,
    validate({ params: schemas.aiHoursParamsSchema, query: schemas.deleteAiHoursQuerySchema }),
    async (req: Request, res: Response) => {
      const { params, query } = validatedData<schemas.AiHoursParams, schemas.DeleteAiHoursQuery>(
        req,
      );

      await aiHours.deleteFromDevice(
        tenantDb(req),
        currentDevice(),
        params.aiHoursId,
        query.version,
      );
      res.status(204).end();
    },
  );

  return router;
};
