import { Router, type Request, type RequestHandler, type Response } from 'express';
import { currentPrincipal } from '../../common/permissions.js';
import { validate, validatedData } from '../../common/validate.js';
import { registerRoute } from '../../common/route-registry.js';
import {
  requireAuth,
  requirePasswordChangeComplete,
  requireUser,
} from '../../common/auth.middleware.js';
import { loginEmailLimiter, loginIpLimiter } from '../auth/auth.routes.js';
import * as schemas from './devices.schemas.js';
import * as service from './devices.service.js';

/**
 * CallFlow phones, from the dashboard, plus the phone's sign-in and the APK download (D-034).
 *
 * The phone's own endpoints, which take a device token, are in `device-app.routes.ts` and are
 * mounted BEFORE this router on the same prefix, so `/me/...` is never read as a device id.
 *
 * None of these is PHI-sensitive: a phone and its SIMs carry no patient data. The writes are
 * still audited, in the services. The clinic's AI hours are in `ai-hours.routes.ts` (D-042).
 */

const AUTHENTICATED: readonly RequestHandler[] = [
  requireAuth,
  requireUser,
  requirePasswordChangeComplete,
];

registerRoute({
  method: 'post',
  path: '/api/v1/devices/sign-in',
  summary: 'Sign a CallFlow phone in with the clinic owner’s email and password',
  body: schemas.signInBodySchema,
  response: schemas.signInResponseSchema,
  // No `permission`: this is a credential exchange. The control is the owner's password, the
  // owner-only role check in devices.service.ts and the login rate limits.
  phiSensitive: false,
});

registerRoute({
  method: 'get',
  path: '/api/v1/devices/android-apk-url',
  summary: 'A short-lived presigned URL to download the Android app',
  response: schemas.androidApkUrlResponseSchema,
  // The same cell that admits a user to the dashboard's Mobile App page.
  permission: 'clinic_settings:read',
  phiSensitive: false,
});

registerRoute({
  method: 'get',
  path: '/api/v1/devices',
  summary: 'The CallFlow phones signed in to the clinic, newest first',
  query: schemas.deviceListQuerySchema,
  response: schemas.deviceListResponseSchema,
  permission: 'devices:read',
  phiSensitive: false,
});

registerRoute({
  method: 'get',
  path: '/api/v1/devices/:deviceId',
  summary: 'One CallFlow phone with its SIMs and the clinic time zone',
  params: schemas.deviceParamsSchema,
  response: schemas.deviceDetailResponseSchema,
  permission: 'devices:read',
  phiSensitive: false,
});

registerRoute({
  method: 'post',
  path: '/api/v1/devices/:deviceId/sign-out',
  summary: 'Sign a CallFlow phone out from the dashboard',
  params: schemas.deviceParamsSchema,
  permission: 'devices:write',
  phiSensitive: false,
  auditAction: 'device.signed_out',
});

registerRoute({
  method: 'put',
  path: '/api/v1/devices/:deviceId/call-routing',
  summary: 'Set how a CallFlow phone routes calls: reception, AI hours or always AI',
  params: schemas.deviceParamsSchema,
  body: schemas.setCallRoutingBodySchema,
  response: schemas.deviceSummarySchema,
  permission: 'devices:write',
  phiSensitive: false,
  auditAction: 'device.call_routing_changed',
});

export const devicesRouter = (): Router => {
  const router = Router();

  router.post(
    '/sign-in',
    loginIpLimiter,
    loginEmailLimiter,
    validate({ body: schemas.signInBodySchema }),
    async (req: Request, res: Response) => {
      const { body } = validatedData<unknown, unknown, schemas.SignInBody>(req);

      // The token is in the body once and never again, so nothing may keep a copy.
      res.set('Cache-Control', 'no-store');
      res.status(201).json(await service.signIn(body));
    },
  );

  // Before `/:deviceId`, so the path is not read as a device id.
  router.get('/android-apk-url', ...AUTHENTICATED, async (_req: Request, res: Response) => {
    const link = await service.androidApkUrl(currentPrincipal());

    // A signed link expires in minutes: no browser or proxy may keep one.
    res.set('Cache-Control', 'no-store');
    res.status(200).json(link);
  });

  router.get(
    '/',
    ...AUTHENTICATED,
    validate({ query: schemas.deviceListQuerySchema }),
    async (req: Request, res: Response) => {
      const { query } = validatedData<unknown, schemas.DeviceListQuery>(req);

      res.status(200).json(await service.listDevices(currentPrincipal(), query));
    },
  );

  router.get(
    '/:deviceId',
    ...AUTHENTICATED,
    validate({ params: schemas.deviceParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.DeviceParams>(req);

      res.status(200).json(await service.getDevice(currentPrincipal(), params.deviceId));
    },
  );

  router.post(
    '/:deviceId/sign-out',
    ...AUTHENTICATED,
    validate({ params: schemas.deviceParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.DeviceParams>(req);

      await service.signOutFromDashboard(currentPrincipal(), params.deviceId);
      res.status(204).end();
    },
  );

  router.put(
    '/:deviceId/call-routing',
    ...AUTHENTICATED,
    validate({ params: schemas.deviceParamsSchema, body: schemas.setCallRoutingBodySchema }),
    async (req: Request, res: Response) => {
      const { params, body } = validatedData<
        schemas.DeviceParams,
        unknown,
        schemas.SetCallRoutingBody
      >(req);

      res
        .status(200)
        .json(await service.setCallRouting(currentPrincipal(), params.deviceId, body.callRouting));
    },
  );

  return router;
};
