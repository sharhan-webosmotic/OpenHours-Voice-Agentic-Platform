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
import * as aiHours from './ai-hours.service.js';
import * as schemas from './devices.schemas.js';
import * as service from './devices.service.js';

/**
 * CallFlow phones, from the dashboard, plus the phone's sign-in and the APK download (D-034).
 *
 * The phone's own endpoints, which take a device token, are in `device-app.routes.ts` and are
 * mounted BEFORE this router on the same prefix, so `/me/...` is never read as a device id.
 *
 * None of these is PHI-sensitive: a phone, its SIMs and its AI hours carry no patient data.
 * The writes are still audited, in the services.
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
  summary: 'One CallFlow phone with its SIMs and AI hours',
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

/**
 * The AI hours routes declare `devices:read`, the cell that lets a user reach a phone at all.
 * The service then also checks the `forwarding_schedules` action, which every holder of
 * `devices:read` (the owner) is granted.
 */
registerRoute({
  method: 'post',
  path: '/api/v1/devices/:deviceId/ai-hours',
  summary: 'Add AI hours to a SIM of a CallFlow phone',
  params: schemas.deviceParamsSchema,
  body: schemas.dashboardCreateAiHoursBodySchema,
  response: schemas.aiHoursViewSchema,
  permission: 'devices:read',
  phiSensitive: false,
  auditAction: 'ai_hours.created',
});

registerRoute({
  method: 'patch',
  path: '/api/v1/devices/:deviceId/ai-hours/:aiHoursId',
  summary: 'Change AI hours on a CallFlow phone, at the version last read',
  params: schemas.deviceAiHoursParamsSchema,
  body: schemas.dashboardUpdateAiHoursBodySchema,
  response: schemas.aiHoursViewSchema,
  permission: 'devices:read',
  phiSensitive: false,
  auditAction: 'ai_hours.updated',
});

registerRoute({
  method: 'delete',
  path: '/api/v1/devices/:deviceId/ai-hours/:aiHoursId',
  summary: 'Delete AI hours on a CallFlow phone, at the version last read',
  params: schemas.deviceAiHoursParamsSchema,
  query: schemas.deleteAiHoursQuerySchema,
  permission: 'devices:read',
  phiSensitive: false,
  auditAction: 'ai_hours.deleted',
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

  router.post(
    '/:deviceId/ai-hours',
    ...AUTHENTICATED,
    validate({
      params: schemas.deviceParamsSchema,
      body: schemas.dashboardCreateAiHoursBodySchema,
    }),
    async (req: Request, res: Response) => {
      const { params, body } = validatedData<
        schemas.DeviceParams,
        unknown,
        schemas.DashboardCreateAiHoursBody
      >(req);

      res
        .status(201)
        .json(await aiHours.createFromDashboard(currentPrincipal(), params.deviceId, body));
    },
  );

  router.patch(
    '/:deviceId/ai-hours/:aiHoursId',
    ...AUTHENTICATED,
    validate({
      params: schemas.deviceAiHoursParamsSchema,
      body: schemas.dashboardUpdateAiHoursBodySchema,
    }),
    async (req: Request, res: Response) => {
      const { params, body } = validatedData<
        schemas.DeviceAiHoursParams,
        unknown,
        schemas.DashboardUpdateAiHoursBody
      >(req);

      res
        .status(200)
        .json(
          await aiHours.updateFromDashboard(
            currentPrincipal(),
            params.deviceId,
            params.aiHoursId,
            body,
          ),
        );
    },
  );

  router.delete(
    '/:deviceId/ai-hours/:aiHoursId',
    ...AUTHENTICATED,
    validate({
      params: schemas.deviceAiHoursParamsSchema,
      query: schemas.deleteAiHoursQuerySchema,
    }),
    async (req: Request, res: Response) => {
      const { params, query } = validatedData<
        schemas.DeviceAiHoursParams,
        schemas.DeleteAiHoursQuery
      >(req);

      await aiHours.deleteFromDashboard(
        currentPrincipal(),
        params.deviceId,
        params.aiHoursId,
        query.version,
      );
      res.status(204).end();
    },
  );

  return router;
};
