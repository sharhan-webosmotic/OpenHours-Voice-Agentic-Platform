import { Router, type Request, type RequestHandler, type Response } from 'express';
import {
  requireAuth,
  requirePasswordChangeComplete,
  requireUser,
} from '../../common/auth.middleware.js';
import { currentPrincipal } from '../../common/permissions.js';
import { registerRoute } from '../../common/route-registry.js';
import { validate, validatedData } from '../../common/validate.js';
import { createMailer, type Mailer } from '../../email/mailer.js';
import * as schemas from './weekly-report.schemas.js';
import * as service from './weekly-report.service.js';

/**
 * The weekly report's settings and test send (D-048), for the admin console. Not PHI-sensitive:
 * the settings are a switch and addresses the platform team typed, and the test answers with a
 * count. The report itself carries totals only.
 */

const AUTHENTICATED: readonly RequestHandler[] = [
  requireAuth,
  requireUser,
  requirePasswordChangeComplete,
];

const BASE = '/api/v1/organisations/:organisationId/weekly-report';

registerRoute({
  method: 'get',
  path: BASE,
  summary: "A clinic's weekly report switch, recipients and schedule",
  params: schemas.organisationParamsSchema,
  response: schemas.weeklyReportSettingsResponseSchema,
  permission: 'organisations:read',
  phiSensitive: false,
});

registerRoute({
  method: 'put',
  path: BASE,
  summary: "Switch a clinic's weekly report on or off, and set who receives it and when",
  params: schemas.organisationParamsSchema,
  body: schemas.weeklyReportSettingsSchema,
  permission: 'organisations:write',
  phiSensitive: false,
  auditAction: 'weekly_report.settings.updated',
});

registerRoute({
  method: 'post',
  path: `${BASE}/test`,
  summary: "Send last week's report to the saved recipients now",
  params: schemas.organisationParamsSchema,
  response: schemas.weeklyReportTestResponseSchema,
  permission: 'organisations:write',
  phiSensitive: false,
  auditAction: 'weekly_report.sent',
});

export const weeklyReportRouter = (mailer: Mailer = createMailer()): Router => {
  const router = Router();

  router.get(
    '/:organisationId/weekly-report',
    ...AUTHENTICATED,
    validate({ params: schemas.organisationParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.OrganisationParams>(req);
      res
        .status(200)
        .json(await service.getSettings(currentPrincipal(), params.organisationId, mailer));
    },
  );

  router.put(
    '/:organisationId/weekly-report',
    ...AUTHENTICATED,
    validate({
      params: schemas.organisationParamsSchema,
      body: schemas.weeklyReportSettingsSchema,
    }),
    async (req: Request, res: Response) => {
      const { params, body } = validatedData<
        schemas.OrganisationParams,
        unknown,
        schemas.WeeklyReportSettingsInput
      >(req);
      await service.updateSettings(currentPrincipal(), params.organisationId, body);
      res.status(204).end();
    },
  );

  router.post(
    '/:organisationId/weekly-report/test',
    ...AUTHENTICATED,
    validate({ params: schemas.organisationParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.OrganisationParams>(req);
      res
        .status(200)
        .json(await service.sendTest(currentPrincipal(), params.organisationId, mailer));
    },
  );

  return router;
};
