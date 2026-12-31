import { z } from 'zod';

export const agentsResponseSchema = z.object({
  items: z.array(
    z.object({
      deploymentId: z.string().nullable(),
      appId: z.string().nullable(),
      name: z.string().nullable(),
      numbers: z.array(z.string()),
      version: z.string().nullable(),
      state: z.enum(['ACTIVE', 'PAUSED', 'UNKNOWN', 'NOT_IN_SARVAM']),
      clinic: z
        .object({
          id: z.string(),
          name: z.string(),
          recordedVersion: z.string().nullable(),
          recordedNumber: z.string().nullable(),
          toolSecretSet: z.boolean(),
          lastCallAt: z.string().nullable(),
        })
        .nullable(),
    }),
  ),
  problem: z.enum(['NOT_CONFIGURED', 'UNREACHABLE']).nullable(),
});
