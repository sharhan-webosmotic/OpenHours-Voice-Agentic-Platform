import { TEAM_ROLES, adminGrantsSchema } from '@clinicai/shared';
import { z } from 'zod';

export { newTeamMemberSchema, teamMemberChangeSchema } from '@clinicai/shared';

export const memberParamsSchema = z.object({ userId: z.uuid() });

export type MemberParams = z.infer<typeof memberParamsSchema>;

export const myPermissionsResponseSchema = z.object({ grants: adminGrantsSchema });

export const teamResponseSchema = z.object({
  items: z.array(
    z.object({
      userId: z.string(),
      fullName: z.string(),
      email: z.string(),
      role: z.enum(TEAM_ROLES),
      grants: adminGrantsSchema,
      active: z.boolean(),
      addedAt: z.string(),
      lastSignInAt: z.string().nullable(),
    }),
  ),
});

export const temporaryPasswordResponseSchema = z.object({
  userId: z.string(),
  fullName: z.string(),
  email: z.string(),
  temporaryPassword: z.string(),
});
