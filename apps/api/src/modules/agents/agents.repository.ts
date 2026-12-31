import { Provider } from '../../generated/prisma/enums.js';
import type { TenantDb } from '../../db/tenant-client.js';

/** What we have on record about the agent of one clinic. */
export type RecordedAgent = {
  readonly clinic: { readonly id: string; readonly name: string };
  readonly appId: string | null;
  readonly deploymentId: string | null;
  readonly version: string | null;
  readonly number: string | null;
  readonly toolSecretSet: boolean;
};

/**
 * Every clinic whose agent has been recorded. A clinic is created with an empty agent row, and one
 * that names no agent in Sarvam yet is left out.
 */
export const listRecordedAgents = async (db: TenantDb): Promise<readonly RecordedAgent[]> => {
  const rows = await db.voiceAgent.findMany({
    where: {
      provider: Provider.SARVAM,
      OR: [{ sarvamAppId: { not: null } }, { sarvamDeploymentId: { not: null } }],
    },
    orderBy: [{ organisation: { name: 'asc' } }, { id: 'asc' }],
    // As many as are read from Sarvam.
    take: 1000,
    select: {
      sarvamAppId: true,
      sarvamDeploymentId: true,
      sarvamAppVersion: true,
      // Selected only to derive a boolean. It never leaves this function.
      toolSecretHash: true,
      agentNumber: { select: { e164: true } },
      organisation: { select: { id: true, name: true } },
    },
  });

  return rows.map((row) => ({
    clinic: row.organisation,
    appId: row.sarvamAppId,
    deploymentId: row.sarvamDeploymentId,
    version: row.sarvamAppVersion,
    number: row.agentNumber?.e164 ?? null,
    toolSecretSet: row.toolSecretHash !== null,
  }));
};

/** When each clinic's agent last took a call. A clinic with none is not in the map. */
export const lastCallByClinic = async (
  db: TenantDb,
  clinicIds: readonly string[],
): Promise<ReadonlyMap<string, Date>> => {
  const rows = await db.call.groupBy({
    by: ['organisationId'],
    where: { organisationId: { in: [...clinicIds] } },
    _max: { startedAt: true },
  });
  return new Map(
    rows.flatMap(({ organisationId, _max: { startedAt } }) =>
      startedAt === null ? [] : [[organisationId, startedAt]],
    ),
  );
};
