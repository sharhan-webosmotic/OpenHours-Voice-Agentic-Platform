import { Router, type Request, type RequestHandler, type Response } from 'express';
import { registerRoute } from '../../common/route-registry.js';
import { validate, validatedData } from '../../common/validate.js';
import {
  requireAuth,
  requirePasswordChangeComplete,
  requireUser,
} from '../../common/auth.middleware.js';
import { currentPrincipal } from '../../common/permissions.js';
import * as schemas from './change-history.schemas.js';
import * as service from './change-history.service.js';

/**
 * The Activity log (D-042): the clinic's own change history, for the clinic owner.
 *
 * PHI-SENSITIVE. A change to a patient carries its values before and after, so every read is
 * audited. Read only: nothing here edits or deletes the history, and nothing can.
 */

const AUTHENTICATED: readonly RequestHandler[] = [
  requireAuth,
  requireUser,
  requirePasswordChangeComplete,
];

const BASE = '/api/v1/change-history';

registerRoute({
  method: 'get',
  path: BASE,
  summary: 'List the clinic’s data changes, newest first, with day, person and section filters',
  query: schemas.listChangesQuerySchema,
  response: schemas.changeListResponseSchema,
  permission: 'change_history:read',
  phiSensitive: true,
  auditAction: 'change_history.read',
});

export const changeHistoryRouter = (): Router => {
  const router = Router();

  router.get(
    '/',
    ...AUTHENTICATED,
    validate({ query: schemas.listChangesQuerySchema }),
    async (req: Request, res: Response) => {
      const { query } = validatedData<unknown, schemas.ListChangesQuery>(req);
      const result = await service.list(currentPrincipal(), query);

      res.status(200).json(result);
    },
  );

  return router;
};
