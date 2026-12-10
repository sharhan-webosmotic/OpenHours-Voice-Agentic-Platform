import { roleBelongsInAudience, type LoginAudience, type Role } from '@clinicai/shared';
import { config } from '../../config.js';
import { logger } from '../../common/logger.js';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../../common/errors.js';
import { uuidV7 } from '../../common/uuid.js';
import {
  MINIMUM_PASSWORD_LENGTH,
  hashPassword,
  spendVerificationWork,
  verifyPassword,
} from '../../common/passwords.js';
import { generateOpaqueToken, hashToken } from '../../common/tokens.js';
import { asSystem, type TenantDb } from '../../db/tenant-client.js';
import * as audit from '../audit/audit.service.js';
import { signAccessToken } from './auth.tokens.js';
import * as repository from './auth.repository.js';

/**
 * Authentication.
 *
 * Everything here runs through `asSystem`, because the organisation is a RESULT of
 * authenticating rather than an input to it: there is no tenant to scope to until the
 * user is known.
 *
 * Nothing in this module logs an email, a password or a token. Failures are logged by
 * user id where one is known, and by reason otherwise.
 */

export type LoginResult = {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly refreshTokenExpiresAt: Date;
  readonly mustChangePassword: boolean;
  readonly user: {
    readonly id: string;
    readonly organisationId: string | null;
    readonly role: Role;
    /** The signed-in person's name, which the dashboard's header shows above their role. */
    readonly fullName: string;
  };
};

/** One error for every failure mode, so login never reveals which accounts exist. */
export const loginFailed = (): UnauthorizedError =>
  new UnauthorizedError('login failed', 'Email or password is incorrect.');

/**
 * Whether the organisation this user belongs to may still be signed in to.
 *
 * Null is "not applicable", not "unknown": the two platform roles belong to no
 * organisation, and treating null as a refusal would lock every platform admin out. A
 * clinic user always has one, enforced by a CHECK constraint on `organisation_id`, so a
 * null here for a clinic role cannot happen without the schema being wrong.
 *
 * SUSPENDED and DEACTIVATED both refuse. Only ACTIVE passes, so a status added to the
 * enum later is refused until someone decides otherwise, which is the direction that
 * fails closed.
 */
export const organisationAllowsSignIn = (organisationStatus: string | null): boolean =>
  organisationStatus === null || organisationStatus === 'ACTIVE';

const refreshTtl = (): Date =>
  new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

const issueTokens = async (
  db: Parameters<Parameters<typeof asSystem>[1]>[0],
  user: {
    id: string;
    organisationId: string | null;
    role: Role;
    mustChangePassword: boolean;
  },
  familyId: string,
): Promise<{ accessToken: string; refreshToken: string; expiresAt: Date }> => {
  const accessToken = await signAccessToken({
    userId: user.id,
    organisationId: user.organisationId,
    role: user.role,
    // Carried in the token so the first-login gate needs no database read per request.
    // Safe to cache for the token's lifetime because changing a password revokes every
    // refresh token for the user, so a stale `true` cannot outlive the change.
    mustChangePassword: user.mustChangePassword,
  });

  const refreshToken = generateOpaqueToken();
  const expiresAt = refreshTtl();

  await repository.createRefreshToken(db, {
    userId: user.id,
    tokenHash: hashToken(refreshToken),
    familyId,
    expiresAt,
  });

  return { accessToken, refreshToken, expiresAt };
};

/**
 * Why these functions return an outcome instead of throwing inside `asSystem`:
 *
 * asSystem opens a transaction. Throwing inside it ROLLS BACK everything written in
 * that transaction, including the failed-login counter and any family revocation. An
 * earlier version did exactly that, so lockout never incremented and a reused refresh
 * token was never actually revoked: both looked correct in the code and did nothing.
 *
 * So the transaction records what happened and returns; the error is thrown after it
 * has committed.
 */
type LoginOutcome =
  | { readonly kind: 'ok'; readonly result: LoginResult }
  | { readonly kind: 'failed'; readonly reason: string; readonly userId?: string }
  /**
   * Separate from `failed` because this one is ANSWERED SPECIFICALLY.
   *
   * Every other failure collapses into one message so login cannot be used to discover
   * which accounts exist. This one is different in kind: the credentials were correct, and
   * telling the person to use the other application reveals nothing they did not just
   * prove they know. Hiding it would leave them stuck at a login screen that rejects a
   * password they typed correctly.
   */
  | {
      readonly kind: 'wrong-audience';
      readonly userId: string;
      readonly role: Role;
      readonly audience: LoginAudience;
    };

/** The outcome of checking an email and password, before any session or token exists. */
export type CredentialCheck =
  | { readonly kind: 'failed'; readonly reason: string; readonly userId?: string }
  | { readonly kind: 'verified'; readonly user: repository.AuthUser };

/**
 * Checks an email and password, and nothing about what they are for.
 *
 * SHARED by dashboard login and CallFlow phone sign-in (D-034), so both get the same
 * lockout, the same decoy work on every refusal, and the same refusal of a deactivated user
 * or clinic. A second copy would be a second set of rules to keep in step, and the one that
 * fell behind would be the way in.
 *
 * Returns rather than throws, for the reason above `LoginOutcome`: the failed-login counter
 * written here must commit. It records nothing on success, because a caller may still refuse
 * a correct password (wrong application, wrong role) and that must not clear a lockout count.
 */
export const verifyCredentials = async (
  db: TenantDb,
  email: string,
  password: string,
): Promise<CredentialCheck> => {
  const user = await repository.findUserByEmail(db, email);

  if (user === null) {
    // Spend the same argon2 work as a real verification: otherwise the response time
    // answers "does this address exist?".
    await spendVerificationWork(password);
    return { kind: 'failed', reason: 'unknown-email' };
  }

  if (user.lockedUntil !== null && user.lockedUntil > new Date()) {
    await spendVerificationWork(password);
    return { kind: 'failed', reason: 'locked', userId: user.id };
  }

  if (user.lockedUntil !== null) {
    // Reached only when a lock has EXPIRED, because the branch above returns while it
    // is live. Clearing the counter here, before this attempt is counted, is what stops
    // an unauthenticated attacker holding an account locked for ever with one wrong
    // password per window.
    await repository.clearExpiredLockout(db, user.id);
  }

  if (user.status !== 'ACTIVE') {
    await spendVerificationWork(password);
    return { kind: 'failed', reason: 'inactive', userId: user.id };
  }

  /**
   * A deactivated clinic cannot be signed in to, by any of its users.
   *
   * Checked here rather than in a middleware because the organisation is a RESULT of
   * authenticating: there is nothing to check until the user is known. The decoy work
   * is spent so the response time does not separate this from a wrong password.
   */
  if (!organisationAllowsSignIn(user.organisationStatus)) {
    await spendVerificationWork(password);
    return { kind: 'failed', reason: 'org-inactive', userId: user.id };
  }

  if (!(await verifyPassword(user.passwordHash, password))) {
    await repository.recordFailedLogin(
      db,
      user.id,
      config.LOGIN_MAX_FAILURES,
      config.LOCKOUT_MINUTES,
    );
    return { kind: 'failed', reason: 'bad-password', userId: user.id };
  }

  return { kind: 'verified', user };
};

export const login = async (
  email: string,
  password: string,
  audience?: LoginAudience,
): Promise<LoginResult> => {
  const outcome = await asSystem('auth.login', async (db): Promise<LoginOutcome> => {
    const checked = await verifyCredentials(db, email, password);

    if (checked.kind === 'failed') {
      return checked;
    }

    const { user } = checked;

    /**
     * AFTER the password has verified, deliberately. Checking before would answer "does
     * this address belong to a platform admin?" to anyone who typed the address, with no
     * password at all. Here it costs a correct password to learn, which is a fact the
     * caller already holds.
     *
     * No token is issued and no cookie is set on this path, which is the point: refusing
     * in the front end alone would leave a live refresh cookie for a session the
     * application is about to reject.
     */
    if (audience !== undefined && !roleBelongsInAudience(user.role, audience)) {
      return { kind: 'wrong-audience', userId: user.id, role: user.role, audience };
    }

    await repository.recordSuccessfulLogin(db, user.id);

    // A fresh family per login, so revoking one session does not end the others.
    const tokens = await issueTokens(db, user, uuidV7());

    return {
      kind: 'ok',
      result: {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        refreshTokenExpiresAt: tokens.expiresAt,
        mustChangePassword: user.mustChangePassword,
        user: {
          id: user.id,
          organisationId: user.organisationId,
          role: user.role,
          fullName: user.fullName,
        },
      },
    };
  });

  if (outcome.kind === 'wrong-audience') {
    logger.info(
      { userId: outcome.userId, role: outcome.role, audience: outcome.audience },
      'login refused: wrong application',
    );
    throw new ForbiddenError(
      `${outcome.role} signed in to the ${outcome.audience} application`,
      outcome.audience === 'admin'
        ? 'This console is for ClinicAI staff. Please sign in to your clinic dashboard instead.'
        : 'This dashboard is for clinic staff. Please sign in to the ClinicAI admin console instead.',
    );
  }

  if (outcome.kind === 'failed') {
    logger.warn({ reason: outcome.reason, userId: outcome.userId }, 'login failed');
    // One error for every failure mode, including lockout: saying "locked" would
    // confirm the account exists.
    throw loginFailed();
  }

  logger.info(
    { userId: outcome.result.user.id, role: outcome.result.user.role },
    'login succeeded',
  );
  return outcome.result;
};

/**
 * Rotates a refresh token.
 *
 * Presenting a token that was already used or revoked kills the whole family. A stolen
 * token and a replaying client are indistinguishable, so the safe response to either is
 * to end every session in that lineage.
 *
 * Deactivation and role changes take effect here, which is the only place they can:
 * an access token is self-contained and cannot be revoked once issued.
 */
type RefreshOutcome =
  | { readonly kind: 'ok'; readonly result: LoginResult }
  | {
      readonly kind: 'rejected';
      readonly reason: 'unknown' | 'reuse' | 'expired' | 'inactive' | 'org-inactive';
      readonly userId?: string;
      readonly revoked?: number;
    };

export const refresh = async (presentedToken: string): Promise<LoginResult> => {
  const outcome = await asSystem('auth.refresh', async (db): Promise<RefreshOutcome> => {
    const stored = await repository.findRefreshTokenByHash(db, hashToken(presentedToken));

    if (stored === null) {
      return { kind: 'rejected', reason: 'unknown' };
    }

    if (stored.revokedAt !== null) {
      // A stolen token and a replaying client cannot be told apart, so the whole
      // lineage dies. This revocation MUST survive, which is why it is not followed by
      // a throw inside this transaction.
      const revoked = await repository.revokeTokenFamily(db, stored.familyId);
      return { kind: 'rejected', reason: 'reuse', userId: stored.userId, revoked };
    }

    if (stored.expiresAt <= new Date()) {
      await repository.revokeRefreshToken(db, stored.id);
      return { kind: 'rejected', reason: 'expired', userId: stored.userId };
    }

    const user = await repository.findUserById(db, stored.userId);

    if (user === null || user.status !== 'ACTIVE') {
      const revoked = await repository.revokeTokenFamily(db, stored.familyId);
      return { kind: 'rejected', reason: 'inactive', userId: stored.userId, revoked };
    }

    /**
     * Deactivating a clinic ends its users' live sessions, it does not merely stop new
     * ones. Refresh is the only place that can do it, because an access token is
     * self-contained and cannot be revoked once issued, so the window is the access
     * token's remaining lifetime.
     *
     * The family is revoked, as for a deactivated user: leaving it alive would let the
     * session resume the moment the clinic were reactivated, which is a decision for
     * whoever reactivates it rather than a side effect.
     */
    if (!organisationAllowsSignIn(user.organisationStatus)) {
      const revoked = await repository.revokeTokenFamily(db, stored.familyId);
      return { kind: 'rejected', reason: 'org-inactive', userId: stored.userId, revoked };
    }

    // Rotate: the presented token dies as its replacement is issued, in one
    // transaction, so there is never a moment where both are valid.
    await repository.revokeRefreshToken(db, stored.id);
    const tokens = await issueTokens(db, user, stored.familyId);

    return {
      kind: 'ok',
      result: {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        refreshTokenExpiresAt: tokens.expiresAt,
        mustChangePassword: user.mustChangePassword,
        user: {
          id: user.id,
          organisationId: user.organisationId,
          role: user.role,
          fullName: user.fullName,
        },
      },
    };
  });

  if (outcome.kind === 'rejected') {
    logger.warn(
      { reason: outcome.reason, userId: outcome.userId, revoked: outcome.revoked },
      'refresh rejected',
    );
    throw new UnauthorizedError(`refresh rejected: ${outcome.reason}`, 'Please sign in again.');
  }

  return outcome.result;
};

export const logout = async (presentedToken: string | undefined): Promise<void> =>
  asSystem('auth.logout', async (db) => {
    if (presentedToken === undefined) {
      return;
    }

    const stored = await repository.findRefreshTokenByHash(db, hashToken(presentedToken));
    if (stored === null) {
      // Logging out with an unknown token is not an error: the goal is reached.
      return;
    }

    // The whole family, so logging out ends the session rather than just this one hop.
    const revoked = await repository.revokeTokenFamily(db, stored.familyId);
    logger.info({ userId: stored.userId, revoked }, 'logout');
  });

/**
 * Why this returns an outcome instead of throwing on a wrong current password.
 *
 * The refusal has to leave a trace. Throwing inside `asSystem` rolls the transaction back,
 * which would discard the audit row written alongside it, and a rejected password change is
 * one of the three events an investigator most wants (the same reasoning as the login and
 * refresh outcomes above, and as the `system.scope.used` row in db/tenant-client.ts). So
 * the transaction records the refusal and commits, and the error is thrown after it.
 */
type ChangePasswordOutcome = { readonly kind: 'ok' } | { readonly kind: 'wrong-current-password' };

export const changePassword = async (
  userId: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> => {
  const outcome = await asSystem(
    'auth.change-password',
    async (db): Promise<ChangePasswordOutcome> => {
      if (newPassword.length < MINIMUM_PASSWORD_LENGTH) {
        // Thrown rather than returned: nothing has been written, and a request that never
        // reached the password check is a validation failure rather than a security event.
        throw new ValidationError('password too short', 'The new password is too short.', [
          {
            field: 'body.newPassword',
            message: `Must be at least ${MINIMUM_PASSWORD_LENGTH} characters`,
          },
        ]);
      }

      const user = await repository.findUserById(db, userId);
      if (user === null) {
        throw new UnauthorizedError('user not found', 'Please sign in again.');
      }

      if (!(await verifyPassword(user.passwordHash, currentPassword))) {
        /**
         * Audited, so repeated wrong current passwords are visible to someone reading the
         * trail. Review finding I5: this route verifies a password with argon2 and had
         * neither a throttle nor any record of a failure, so an attacker holding a stolen
         * access token could guess unobserved for the token's whole life, and a successful
         * guess revokes every session and takes the account. The throttle is the limiter on
         * the route; this is the visibility half.
         *
         * No password, no hash and no patient data in the payload: the user id is the
         * actor, taken from context by `audit.record`, and that is the whole record.
         */
        await audit.record(db, {
          action: 'auth.change-password.rejected',
          entityType: 'user',
          entityId: userId,
          metadata: { reason: 'current-password-incorrect' },
        });
        logger.warn({ userId }, 'password change rejected: current password incorrect');
        return { kind: 'wrong-current-password' };
      }

      await repository.updatePassword(db, userId, await hashPassword(newPassword));

      // Changing a password ends every session for this user, not just this family: if
      // the reason for the change was a compromise, leaving other sessions alive defeats
      // it. (An earlier version passed the user id to the family revoker, which matches
      // no family and would have revoked nothing.)
      const revoked = await repository.revokeAllTokensForUser(db, userId);
      logger.info({ userId, revoked }, 'password changed');
      return { kind: 'ok' };
    },
  );

  if (outcome.kind === 'wrong-current-password') {
    throw new ForbiddenError('current password incorrect', 'Current password is incorrect.');
  }
};

export const currentUser = async (userId: string) =>
  asSystem('auth.me', async (db) => {
    const user = await repository.findUserById(db, userId);
    if (user === null) {
      throw new UnauthorizedError('user not found', 'Please sign in again.');
    }
    return {
      id: user.id,
      organisationId: user.organisationId,
      role: user.role,
      fullName: user.fullName,
      mustChangePassword: user.mustChangePassword,
    };
  });
