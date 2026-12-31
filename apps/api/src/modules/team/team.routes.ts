import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { NewTeamMemberInput, TeamMemberChangeInput } from '@clinicai/shared';
import {
  requireAuth,
  requirePasswordChangeComplete,
  requireUser,
} from '../../common/auth.middleware.js';
import { currentPrincipal } from '../../common/permissions.js';
import { registerRoute } from '../../common/route-registry.js';
import { validate, validatedData } from '../../common/validate.js';
import { createMailer, type Mailer } from '../../email/mailer.js';
import * as schemas from './team.schemas.js';
import * as service from './team.service.js';
import type { TeamMember } from './team.repository.js';

/**
 * The ClinicAI team, for the admin console (D-050). Not PHI-sensitive: these are the company's own
 * staff. Every answer that holds a name, an address or a password is kept out of any cache.
 */

const AUTHENTICATED: readonly RequestHandler[] = [
  requireAuth,
  requireUser,
  requirePasswordChangeComplete,
];

const BASE = '/api/v1/platform';

registerRoute({
  method: 'get',
  path: `${BASE}/me/permissions`,
  // No `permission`: everybody may ask what they themselves may do, and learns nothing else.
  summary: 'What the signed-in internal admin may do, section by section',
  response: schemas.myPermissionsResponseSchema,
  phiSensitive: false,
});

registerRoute({
  method: 'get',
  path: `${BASE}/team`,
  summary: 'Everybody who can sign in to the admin console, and what each may do',
  response: schemas.teamResponseSchema,
  permission: 'platform_users:read',
  phiSensitive: false,
  auditAction: 'platform_user.listed',
});

registerRoute({
  method: 'post',
  path: `${BASE}/team`,
  summary: 'Add a person to the team and email them a temporary password',
  body: schemas.newTeamMemberSchema,
  response: schemas.handedOverResponseSchema,
  permission: 'platform_users:write',
  phiSensitive: false,
  auditAction: 'platform_user.created',
});

registerRoute({
  method: 'patch',
  path: `${BASE}/team/:userId`,
  summary: "Change a person's role or sections, or remove and give back their access",
  params: schemas.memberParamsSchema,
  body: schemas.teamMemberChangeSchema,
  permission: 'platform_users:write',
  phiSensitive: false,
  auditAction: 'platform_user.updated',
});

registerRoute({
  method: 'delete',
  path: `${BASE}/team/:userId`,
  summary: 'Delete a person who no longer has access, for good',
  params: schemas.memberParamsSchema,
  permission: 'platform_users:write',
  phiSensitive: false,
  auditAction: 'platform_user.deleted',
});

registerRoute({
  method: 'post',
  path: `${BASE}/team/:userId/password`,
  summary: 'Email an internal admin a new temporary password',
  params: schemas.memberParamsSchema,
  response: schemas.handedOverResponseSchema,
  permission: 'platform_users:write',
  phiSensitive: false,
  auditAction: 'platform_user.password_reset',
});

const presentMember = (member: TeamMember) => ({
  userId: member.id,
  fullName: member.fullName,
  email: member.email,
  role: member.role,
  grants: member.grants,
  active: member.active,
  addedAt: member.createdAt.toISOString(),
  lastSignInAt: member.lastLoginAt?.toISOString() ?? null,
});

export const teamRouter = (mailer: Mailer = createMailer()): Router => {
  const router = Router();

  router.get('/me/permissions', ...AUTHENTICATED, (_req: Request, res: Response) => {
    // Already read from the database by `requireAuth`, for this request.
    res.set('Cache-Control', 'no-store');
    res.status(200).json({ grants: currentPrincipal().adminGrants ?? {} });
  });

  router.get('/team', ...AUTHENTICATED, async (_req: Request, res: Response) => {
    const members = await service.listTeam(currentPrincipal());

    res.set('Cache-Control', 'no-store');
    res.status(200).json({ items: members.map(presentMember) });
  });

  router.post(
    '/team',
    ...AUTHENTICATED,
    validate({ body: schemas.newTeamMemberSchema }),
    async (req: Request, res: Response) => {
      const { body } = validatedData<unknown, unknown, NewTeamMemberInput>(req);
      const added = await service.addTeamMember(currentPrincipal(), body, mailer);

      res.set('Cache-Control', 'no-store');
      res.status(201).json(added);
    },
  );

  router.patch(
    '/team/:userId',
    ...AUTHENTICATED,
    validate({ params: schemas.memberParamsSchema, body: schemas.teamMemberChangeSchema }),
    async (req: Request, res: Response) => {
      const { params, body } = validatedData<schemas.MemberParams, unknown, TeamMemberChangeInput>(
        req,
      );
      await service.changeTeamMember(currentPrincipal(), params.userId, body);

      res.status(204).end();
    },
  );

  router.delete(
    '/team/:userId',
    ...AUTHENTICATED,
    validate({ params: schemas.memberParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.MemberParams>(req);
      await service.deleteTeamMember(currentPrincipal(), params.userId);

      res.status(204).end();
    },
  );

  router.post(
    '/team/:userId/password',
    ...AUTHENTICATED,
    validate({ params: schemas.memberParamsSchema }),
    async (req: Request, res: Response) => {
      const { params } = validatedData<schemas.MemberParams>(req);
      const reset = await service.resetMemberPassword(currentPrincipal(), params.userId, mailer);

      res.set('Cache-Control', 'no-store');
      res.status(200).json(reset);
    },
  );

  return router;
};
