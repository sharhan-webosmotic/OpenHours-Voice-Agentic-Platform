import { z } from 'zod';
import {
  ADMIN_ACTIONS,
  ADMIN_AREA_KEYS,
  areaAllows,
  clinicsNeeded,
  type AdminArea,
} from './admin-access.js';
import { createClinicOwnerSchema } from './clinic.js';

/**
 * What the team endpoints and their forms accept.
 *
 * APART FROM `admin-access.ts` because the admin console asks that file about access before it
 * draws anything. In one file, these forms would bring the clinic schemas and the phone number
 * library into its first download.
 */

/** What the team endpoints accept, refusing the same combinations the form never makes. */
export const adminGrantsSchema = z
  .partialRecord(
    z.enum(ADMIN_AREA_KEYS as [AdminArea, ...AdminArea[]]),
    z.array(z.enum(ADMIN_ACTIONS)).max(ADMIN_ACTIONS.length).readonly(),
  )
  .superRefine((grants, context) => {
    for (const area of ADMIN_AREA_KEYS) {
      const held = grants[area] ?? [];
      if (held.some((action) => !areaAllows(area, action))) {
        context.addIssue({ code: 'custom', path: [area], message: 'has no such permission' });
      }
      if (held.length > 0 && !held.includes('read')) {
        context.addIssue({ code: 'custom', path: [area], message: 'needs read as well' });
      }
    }
    if (clinicsNeeded(grants) && grants.clinics?.includes('read') !== true) {
      context.addIssue({ code: 'custom', path: ['clinics'], message: 'needs read as well' });
    }
  });

export const TEAM_ROLES = ['INTERNAL_ADMIN', 'SUPER_ADMIN'] as const;

export type TeamRole = (typeof TEAM_ROLES)[number];

/** A new person on the ClinicAI team. The name and email are held to the same limits as any login. */
export const newTeamMemberSchema = createClinicOwnerSchema.extend({
  role: z.enum(TEAM_ROLES),
  /** What an internal admin may do. A super admin may do everything, so it is not read for one. */
  grants: adminGrantsSchema,
});

export type NewTeamMemberInput = z.infer<typeof newTeamMemberSchema>;

export const teamMemberChangeSchema = z
  .object({
    role: z.enum(TEAM_ROLES).optional(),
    grants: adminGrantsSchema.optional(),
    /** False removes their access. True gives it back, with the sections they had. */
    active: z.boolean().optional(),
  })
  .refine((change) => Object.values(change).some((value) => value !== undefined), {
    message: 'nothing to change',
  });

export type TeamMemberChangeInput = z.infer<typeof teamMemberChangeSchema>;
