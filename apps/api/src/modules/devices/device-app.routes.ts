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
 * data, and the writes are audited in the services. AI hours are read here and set only on
 * the dashboard (D-041), and so is how the phone routes calls (D-042), which comes back on both
 * `PUT /me` and `GET /me/ai-hours`.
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
  summary:
    "This phone's call routing and its AI hours, once for each SIM, with the clinic time zone",
  response: schemas.deviceAiHoursResponseSchema,
  phiSensitive: false,
});

/**
 * The phone's old writes, kept as routes so an app that still offers them gets a plain 403
 * saying where AI hours are set now (D-041), never a 404 it would read as a missing row.
 */
registerRoute({
  method: 'post',
  path: '/api/v1/devices/me/ai-hours',
  summary: 'Refused: AI hours are set on the clinic dashboard',
  phiSensitive: false,
});

registerRoute({
  method: 'patch',
  path: '/api/v1/devices/me/ai-hours/:aiHoursId',
  summary: 'Refused: AI hours are set on the clinic dashboard',
  params: schemas.aiHoursParamsSchema,
  phiSensitive: false,
});

registerRoute({
  method: 'delete',
  path: '/api/v1/devices/me/ai-hours/:aiHoursId',
  summary: 'Refused: AI hours are set on the clinic dashboard',
  params: schemas.aiHoursParamsSchema,
  phiSensitive: false,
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

  // Each still authenticates first, so a refused token gets the 401 the app signs out on.
  const refuse = (_req: Request, _res: Response): void => {
    aiHours.refuseDeviceWrite();
  };
  router.post('/me/ai-hours', ...DEVICE, refuse);
  router.patch('/me/ai-hours/:aiHoursId', ...DEVICE, refuse);
  router.delete('/me/ai-hours/:aiHoursId', ...DEVICE, refuse);

  return router;
};
