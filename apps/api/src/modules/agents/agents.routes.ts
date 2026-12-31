import { Router, type Request, type Response } from 'express';
import {
  requireAuth,
  requirePasswordChangeComplete,
  requireUser,
} from '../../common/auth.middleware.js';
import { currentPrincipal } from '../../common/permissions.js';
import { registerRoute } from '../../common/route-registry.js';
import * as schemas from './agents.schemas.js';
import * as service from './agents.service.js';

/** The AI agents page of the admin console. No patient is named in it: last calls are a time only. */

registerRoute({
  method: 'get',
  path: '/api/v1/platform/agents',
  summary: 'Every agent on the Sarvam account, and the clinic each one answers for',
  response: schemas.agentsResponseSchema,
  permission: 'phone_voice_mapping:read',
  phiSensitive: false,
  auditAction: 'phone_voice_mapping.listed',
});

const presentAgent = ({ clinic, ...agent }: service.ListedAgent) => ({
  ...agent,
  clinic:
    clinic === null ? null : { ...clinic, lastCallAt: clinic.lastCallAt?.toISOString() ?? null },
});

export const agentsRouter = (): Router => {
  const router = Router();

  router.get(
    '/agents',
    requireAuth,
    requireUser,
    requirePasswordChangeComplete,
    async (_req: Request, res: Response) => {
      const { items, problem } = await service.listAgents(currentPrincipal());

      res.set('Cache-Control', 'no-store');
      res.status(200).json({ items: items.map(presentAgent), problem });
    },
  );

  return router;
};
