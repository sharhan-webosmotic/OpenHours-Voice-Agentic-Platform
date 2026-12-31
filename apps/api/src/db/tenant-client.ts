import { isIP } from 'node:net';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { config, type Config } from '../config.js';
import { logger } from '../common/logger.js';
import { getContext } from '../common/request-context.js';
import { uuidV7 } from '../common/uuid.js';
import { withCommittedEvents } from './committed-events.js';
import { logSlowQuery, poolErrorLogging } from './observability.js';
import { buildTenantExtension } from './tenant-extension.js';
import { runInScope } from './tenant-scope.js';
import { transactionOptions, type TransactionLimits } from './transaction-limits.js';

export type { TransactionLimits } from './transaction-limits.js';

/**
 * The first of the two isolation locks: the application lock.
 *
 * Every query for a tenant model gets organisation_id injected into its `where` and its
 * `data`, and a query with no active scope throws. The second lock is row-level
 * security in the database, which holds even if this layer is bypassed or wrong; the
 * suite in tests/ proves that independently.
 */

/**
 * Pool and connection errors, and every query slower than SLOW_QUERY_MS, go to the log (see
 * db/observability.ts). The query event is read for its statement and duration only.
 */
const createBaseClient = (appConfig: Config): PrismaClient => {
  const client = new PrismaClient({
    adapter: new PrismaPg(
      { connectionString: appConfig.DATABASE_URL },
      poolErrorLogging(logger, 'api'),
    ),
    log: [{ emit: 'event', level: 'query' }],
  });
  client.$on('query', (event) => {
    logSlowQuery(logger, event);
  });
  return client;
};

/** The extended client. Built once: an extension cannot be applied inside a transaction. */
const scopedClient = createBaseClient(config).$extends(buildTenantExtension());

/** What a repository receives: the transaction client, already scoped. */
export type TenantDb = Parameters<Parameters<typeof scopedClient.$transaction>[0]>[0];

/**
 * The scope statements, exported so the test that proves the reset uses the same SQL the
 * API does rather than a copy that can drift away from it.
 *
 * Both settings are written on EVERY entry, and both use `is_local = true`:
 *
 * `app.platform` is an ordinary PostgreSQL custom GUC, which means the unprivileged
 * `app_user` the API connects as may set it itself, and setting it with a false third
 * argument makes it SESSION-scoped, so it outlives the statement and every later
 * transaction on that pooled connection. A reviewer proved the escalation: one
 * `set_config('app.platform','on',false)` turned a tenant-scoped connection into a
 * platform-scoped one for every request that reused it. Clearing the setting
 * transaction-locally at the top of every tenant transaction means a leaked session
 * value cannot widen a tenant-scoped request.
 *
 * This is a containment measure, NOT a fix. `app_user` can still assert platform scope
 * inside its own transaction, because a client-settable GUC cannot be the authority.
 * The real fix is tracked in docs/ROADMAP.md and must land before go-live.
 */
export const TENANT_SCOPE_SQL = `SELECT set_config('app.org_id', $1, true), set_config('app.platform', '', true), set_config('app.actor', $2, true)`;

export const PLATFORM_SCOPE_SQL = `SELECT set_config('app.platform', 'on', true), set_config('app.org_id', '', true), set_config('app.actor', $1, true)`;

/**
 * Who is acting, for the change history trigger (D-041, prisma/sql/010).
 *
 * Set in the SAME statement as the scope, so it costs no round trip, and transaction-local
 * like it, so it can never reach another request's transaction on a pooled connection. Ids,
 * the role, the address and the user agent only: the same values every audit row carries.
 * Empty outside a request, which the trigger records as SYSTEM.
 */
export const actorSetting = (): string => {
  const context = getContext();
  if (context === undefined) {
    return '';
  }

  /**
   * Only well-formed values reach the trigger, which casts them to uuid and inet. A value
   * that failed the cast would fail the write it describes, and the history must never be
   * the reason a save is refused.
   */
  const userId = wellFormedUuid(context.userId);
  const deviceId = wellFormedUuid(context.deviceId);
  const kind =
    deviceId !== undefined
      ? 'DEVICE'
      : context.role === 'VOICE_AGENT'
        ? 'VOICE_AGENT'
        : userId !== undefined
          ? 'USER'
          : 'SYSTEM';

  // Undefined fields are left out by JSON.stringify, and read as NULL by the trigger.
  return JSON.stringify({
    kind,
    userId,
    role: context.role,
    deviceId,
    requestId: wellFormedUuid(context.requestId),
    ip:
      context.ipAddress !== undefined && isIP(context.ipAddress) !== 0
        ? context.ipAddress
        : undefined,
    userAgent: context.userAgent,
  });
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const wellFormedUuid = (value: string | undefined): string | undefined =>
  value !== undefined && UUID_PATTERN.test(value) ? value : undefined;

export type TenantContext = {
  readonly organisationId: string;
  readonly actorUserId?: string;
  readonly actorRole?: string;
};

/**
 * Runs `fn` inside an interactive transaction scoped to one organisation.
 *
 * Interactive is mandatory: `set_config(..., true)` is transaction-local, so a
 * non-transactional query or a second transaction would see no setting and therefore no
 * rows (docs/STACK.md).
 */
export const withTenant = async <T>(
  context: TenantContext,
  fn: (db: TenantDb) => Promise<T>,
  limits?: TransactionLimits,
): Promise<T> =>
  runInScope({ kind: 'tenant', organisationId: context.organisationId }, () =>
    withCommittedEvents(() =>
      scopedClient.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(TENANT_SCOPE_SQL, context.organisationId, actorSetting());
        return fn(tx);
      }, transactionOptions(limits)),
    ),
  );

/**
 * Records that the escape hatch was opened, in its OWN transaction, before the work.
 *
 * This used to be written inside the work transaction, which meant every caller that
 * threw discarded its own audit row: a rejected password change, a failed device pairing
 * and a rejected device token left no trace whatsoever, and those are the three events an
 * investigator would most want. Login failure was the one exception, and only because
 * `login` deliberately returns an outcome instead of throwing. Review finding I3.
 *
 * BEFORE the work, not after it and not in a `finally`: if the use of the escape hatch
 * cannot be recorded, the escape hatch is not used. A failure here propagates and `fn`
 * never runs, which is the fail-closed direction.
 *
 * The consequence to understand: the trail now records ATTEMPTS, not outcomes. A row
 * saying `auth.change-password` does not mean a password changed. The action's own audit
 * row, written by the service inside the work transaction, is what records that.
 *
 * Written directly rather than through the audit module, which imports from here:
 * routing it through would be a cycle. The fields are kept in step by hand, and the
 * reason only, never the data the call went on to read.
 */
const recordScopeUse = async (reason: string): Promise<void> => {
  await scopedClient.$transaction(async (tx) => {
    // Platform scope again: this is its own transaction, and `set_config(..., true)` is
    // transaction-local, so the setting from the caller's transaction does not reach here.
    // Without it, row-level security refuses an audit row that belongs to no organisation.
    await tx.$executeRawUnsafe(PLATFORM_SCOPE_SQL, actorSetting());

    const context = getContext();
    await tx.auditLog.create({
      data: {
        id: uuidV7(),
        action: 'system.scope.used',
        entityType: 'system',
        metadata: { reason },
        ...(context?.requestId === undefined ? {} : { requestId: context.requestId }),
        ...(context?.ipAddress === undefined ? {} : { ipAddress: context.ipAddress }),
      },
    });
  });
};

/**
 * Runs `fn` with cross-organisation access, for the paths that legitimately have no
 * tenant yet: login, resolving a provider webhook to an organisation, and jobs.
 *
 * Every call writes an audit row in a transaction of its own, which commits whether or
 * not the work succeeds, so the escape hatch is never silent. It is not a way to make a
 * query work: a repository that needs this is usually missing a tenant context.
 *
 * Two transactions per call is the cost. It is one extra round trip on the login path,
 * and `asSystem` is not on a voice tool path, so no latency budget is affected.
 */
export const asSystem = async <T>(reason: string, fn: (db: TenantDb) => Promise<T>): Promise<T> =>
  runInScope({ kind: 'platform', reason }, async () => {
    await recordScopeUse(reason);

    logger.info({ reason }, 'platform scope opened');

    return withCommittedEvents(() =>
      scopedClient.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(PLATFORM_SCOPE_SQL, actorSetting());
        return fn(tx);
      }),
    );
  });

/**
 * Resolves a presented credential to an organisation, before any tenant is known.
 *
 * THE ONLY DIFFERENCE FROM `asSystem` IS THAT IT DOES NOT AUDIT, and that is the whole
 * reason it exists. `asSystem` writes an audit row in a transaction of its own and logs a
 * line, which is right for a login or a job and wrong for something that runs on EVERY
 * VOICE TOOL CALL: it would double the round trips inside a 400 ms budget and file one
 * "platform scope opened" row per sentence a patient speaks, burying the reads that matter.
 *
 * What keeps it honest instead:
 *   - the work inside is a single indexed read of one credential row, nothing else (for a platform
 *     person, whether their account still has access: D-050)
 *   - the operation it authenticates is itself audited, with the organisation named
 *   - `tests/credential-scope-call-sites.test.ts` enumerates every call site, so a second
 *     use cannot appear without somebody deciding it belongs here
 *
 * M1-14 INTERACTION: this opens platform scope with `app.platform`, the GUC M1-14 removes.
 * That ticket must move this to the `app_platform` role along with the other platform reads,
 * or every voice tool call stops authenticating. Recorded in D-017 and in the M1-14 entry.
 */
export const asAuthenticator = async <T>(
  reason: string,
  fn: (db: TenantDb) => Promise<T>,
): Promise<T> =>
  runInScope({ kind: 'platform', reason }, () =>
    withCommittedEvents(() =>
      scopedClient.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(PLATFORM_SCOPE_SQL, actorSetting());
        return fn(tx);
      }),
    ),
  );

/**
 * Runs `fn` as a platform principal, confined to ONE organisation.
 *
 * The scope a platform role gets for a read the matrix grants it, such as a masked patient
 * list. Two things are true at once and both are deliberate:
 *
 *  - IN THE DATABASE it is platform scope, because row-level security would otherwise refuse
 *    a connection whose `app.org_id` names a clinic the user does not belong to.
 *  - IN THE APPLICATION it is tenant scope, because the extension injects `organisation_id`
 *    into every `where` from `scope.organisationId`.
 *
 * So a repository function CANNOT read another clinic's rows here even if it forgets to
 * filter, which is the property that `asSystem` does not have and that
 * `tests/platform-scope-isolation.test.ts` proves per function.
 *
 * The use is audited exactly as `asSystem` is, with the organisation named, so a platform
 * read of a clinic is never silent.
 */
export const asOrganisationSystem = async <T>(
  reason: string,
  organisationId: string,
  fn: (db: TenantDb) => Promise<T>,
  limits?: TransactionLimits,
): Promise<T> =>
  runInScope({ kind: 'platform-organisation', reason, organisationId }, async () => {
    await recordScopeUse(`${reason} (organisation ${organisationId})`);

    logger.info({ reason, organisationId }, 'platform scope opened for one organisation');

    return withCommittedEvents(() =>
      scopedClient.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(PLATFORM_SCOPE_SQL, actorSetting());
        return fn(tx);
      }, transactionOptions(limits)),
    );
  });

/** Closes the pool. Called from the server's shutdown path. */
export const disconnectDatabase = async (): Promise<void> => {
  await scopedClient.$disconnect();
};

/** Unextended client, for the tests that must prove RLS holds without the app lock. */
export const createUnscopedClientForTests = (connectionString: string): PrismaClient =>
  new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
