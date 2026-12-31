import type { CallRouting } from '@clinicai/shared';
import { config } from '../../config.js';
import { logger } from '../../common/logger.js';
import {
  ForbiddenError,
  NotFoundError,
  PasswordChangeRequiredError,
  UnauthorizedError,
} from '../../common/errors.js';
import { organisationInScope } from '../../common/organisation-scope.js';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { uuidV7 } from '../../common/uuid.js';
import { generateOpaqueToken, hashToken } from '../../common/tokens.js';
import { lockDeviceInstall } from '../../db/advisory-lock.js';
import { withOrganisationScope } from '../../db/principal-scope.js';
import { asSystem, type TenantDb } from '../../db/tenant-client.js';
import { createObjectStorage, type StorageClient } from '../../storage/object-storage.js';
import { record } from '../audit/audit.service.js';
import * as authRepository from '../auth/auth.repository.js';
import { loginFailed, verifyCredentials } from '../auth/auth.service.js';
import * as repository from './devices.repository.js';
import type {
  AndroidApkUrl,
  DeviceDetailResponse,
  DeviceListQuery,
  DeviceListResponse,
  DeviceStateBody,
  DeviceStateResponse,
  DeviceSummary,
  SignInBody,
  SignInResponse,
  SimReport,
  SimView,
} from './devices.schemas.js';

/**
 * CallFlow phones (D-034).
 *
 * THE CLINIC OWNER SIGNS A PHONE IN with their email and password, and gets back a device
 * token. No user session is created: the token is the phone's only credential, it reaches the
 * device endpoints and nothing else, and it carries no role, so a phone cannot read patient
 * data. Once signed in, anyone at the clinic may use the phone.
 *
 * A SIGNED-IN PHONE STAYS SIGNED IN ONLY WHILE THE OWNER COULD SIGN IT IN AGAIN. Every request
 * checks the clinic is active and the owner is still an active owner of that clinic without a
 * temporary password. When any of that stops being true the token is refused and the phone
 * rings every call, which is the safe way for a reception phone to fail.
 */

/** Who may sign a phone in. The owner only, until a feature needs another role (D-034). */
const SIGN_IN_ROLES: ReadonlySet<string> = new Set(['CLINIC_OWNER']);

/** Whether this user may keep a phone of this clinic signed in. */
const userMayHoldDevice = (user: repository.SigningUser | null, organisationId: string): boolean =>
  user !== null &&
  user.organisationId === organisationId &&
  user.status === 'ACTIVE' &&
  SIGN_IN_ROLES.has(user.role) &&
  !user.mustChangePassword;

export type DevicePrincipal = {
  readonly deviceId: string;
  readonly organisationId: string;
};

const toSimWrites = (sims: readonly SimReport[]): readonly repository.SimWrite[] =>
  sims.map((sim) => ({
    slot: sim.slot,
    simName: sim.simName ?? null,
    carrierName: sim.carrierName ?? null,
    phoneNumber: sim.phoneNumber ?? null,
    forwardingStatus: sim.forwardingStatus,
  }));

const clinicOf = async (db: TenantDb, organisationId: string): Promise<repository.ClinicRow> => {
  const clinic = await repository.findClinic(db, organisationId);

  if (clinic === null) {
    // The device row references the organisation, so this cannot happen without the
    // database being wrong. Not a 404: there is nothing the caller asked for that is missing.
    throw new Error(`organisation ${organisationId} of a device not found`);
  }

  return clinic;
};

// ─── Sign-in ─────────────────────────────────────────────────────────────────

type CredentialOutcome =
  | { readonly kind: 'ok'; readonly userId: string; readonly organisationId: string }
  | { readonly kind: 'failed'; readonly reason: string; readonly userId?: string }
  | { readonly kind: 'not-owner'; readonly userId: string }
  | { readonly kind: 'password-change'; readonly userId: string };

/**
 * Checks the owner's credentials in their own transaction, which commits before any refusal is
 * thrown, so a wrong password is counted towards the lockout (see `verifyCredentials`).
 */
const checkOwner = async (email: string, password: string): Promise<CredentialOutcome> =>
  asSystem('devices.sign_in.credentials', async (db): Promise<CredentialOutcome> => {
    const checked = await verifyCredentials(db, email, password);

    if (checked.kind === 'failed') {
      return checked;
    }

    const { user } = checked;

    // After the password verified, as login's audience check: it costs a correct password to
    // learn which role an address has, which is a fact the caller already holds.
    if (!SIGN_IN_ROLES.has(user.role) || user.organisationId === null) {
      return { kind: 'not-owner', userId: user.id };
    }

    if (user.mustChangePassword) {
      return { kind: 'password-change', userId: user.id };
    }

    await authRepository.recordSuccessfulLogin(db, user.id);

    return { kind: 'ok', userId: user.id, organisationId: user.organisationId };
  });

export const signIn = async (body: SignInBody): Promise<SignInResponse> => {
  const outcome = await checkOwner(body.email, body.password);

  if (outcome.kind === 'failed') {
    logger.warn({ reason: outcome.reason, userId: outcome.userId }, 'device sign-in failed');
    throw loginFailed();
  }

  if (outcome.kind === 'not-owner') {
    logger.info({ userId: outcome.userId }, 'device sign-in refused: not the clinic owner');
    throw new ForbiddenError(
      'device sign-in by a role other than the owner',
      'Only the clinic owner can sign in on this app.',
    );
  }

  if (outcome.kind === 'password-change') {
    logger.info({ userId: outcome.userId }, 'device sign-in refused: temporary password');
    throw new PasswordChangeRequiredError(
      'device sign-in with a temporary password',
      'Sign in on the clinic dashboard and change your password first.',
    );
  }

  const { organisationId, userId } = outcome;
  const deviceToken = generateOpaqueToken();
  const now = new Date();

  const signedIn = await asSystem('devices.sign_in', async (db) => {
    await lockDeviceInstall(db, organisationId, body.installId);

    const write: repository.SignInWrite = {
      ...body.device,
      tokenHash: hashToken(deviceToken),
      signedInUserId: userId,
      signedInAt: now,
      ...(body.label === undefined ? {} : { label: body.label }),
    };
    const existingId = await repository.findDeviceIdByInstall(db, organisationId, body.installId);
    const deviceId = existingId ?? uuidV7();

    if (existingId === null) {
      await repository.createSignedInDevice(db, organisationId, {
        ...write,
        id: deviceId,
        installId: body.installId,
        label: body.label ?? body.device.model,
      });
    } else {
      await repository.signInExistingDevice(db, organisationId, deviceId, write);
    }

    await repository.syncSims(db, organisationId, deviceId, toSimWrites(body.sims), now, uuidV7);

    // The request is unauthenticated, so the context names no actor: the owner is recorded
    // by id here instead.
    await record(db, {
      organisationId,
      action: 'device.signed_in',
      entityType: 'device',
      entityId: deviceId,
      metadata: {
        signedInUserId: userId,
        returningDevice: existingId !== null,
        simCount: body.sims.length,
      },
    });

    return { deviceId, clinic: await clinicOf(db, organisationId) };
  });

  logger.info({ organisationId, deviceId: signedIn.deviceId, userId }, 'device signed in');

  return {
    deviceId: signedIn.deviceId,
    deviceToken,
    clinic: signedIn.clinic,
    serverTime: now.toISOString(),
  };
};

// ─── Every device request ────────────────────────────────────────────────────

type AuthenticateOutcome =
  | { readonly kind: 'ok'; readonly principal: DevicePrincipal }
  | { readonly kind: 'refused'; readonly reason: string; readonly deviceId?: string };

/**
 * Resolves a device token, refusing a phone that is signed out or whose owner or clinic can no
 * longer keep it signed in. Such a phone is also recorded as signed out, in the same
 * transaction, so the dashboard does not show it signed in. Every refusal is the same 401, and
 * the app answers every 401 by signing out and ringing every call.
 */
export const authenticateDevice = async (token: string): Promise<DevicePrincipal> => {
  const outcome = await asSystem(
    'devices.authenticate',
    async (db): Promise<AuthenticateOutcome> => {
      const device = await repository.findDeviceByTokenHash(db, hashToken(token));

      if (device === null) {
        return { kind: 'refused', reason: 'unknown' };
      }

      if (device.revokedAt !== null) {
        return { kind: 'refused', reason: 'signed-out', deviceId: device.id };
      }

      const now = new Date();

      if (device.organisation.status !== 'ACTIVE') {
        await repository.signOutDevice(db, device.organisationId, device.id, now);
        return { kind: 'refused', reason: 'organisation-inactive', deviceId: device.id };
      }

      if (!userMayHoldDevice(device.signedInUser, device.organisationId)) {
        await repository.signOutDevice(db, device.organisationId, device.id, now);
        return { kind: 'refused', reason: 'owner-cannot-hold', deviceId: device.id };
      }

      await repository.markSeen(db, device.organisationId, device.id, now);

      return {
        kind: 'ok',
        principal: { deviceId: device.id, organisationId: device.organisationId },
      };
    },
  );

  if (outcome.kind === 'refused') {
    logger.warn({ reason: outcome.reason, deviceId: outcome.deviceId }, 'device token refused');
    throw new UnauthorizedError('invalid device token', 'Device authentication failed.');
  }

  return outcome.principal;
};

// ─── The phone's own endpoints ───────────────────────────────────────────────

/** The phone's details and SIMs, sent when the app opens and whenever they change. */
export const reportState = async (
  db: TenantDb,
  device: DevicePrincipal,
  body: DeviceStateBody,
): Promise<DeviceStateResponse> => {
  const now = new Date();

  await repository.updateDeviceDetails(db, device.organisationId, device.deviceId, body.device);
  await repository.syncSims(
    db,
    device.organisationId,
    device.deviceId,
    toSimWrites(body.sims),
    now,
    uuidV7,
  );

  const callRouting = await repository.findCallRouting(db, device.organisationId, device.deviceId);

  if (callRouting === null) {
    // The device principal was resolved from this row a moment ago.
    throw new Error(`device ${device.deviceId} of a device principal not found`);
  }

  return {
    deviceId: device.deviceId,
    clinic: await clinicOf(db, device.organisationId),
    serverTime: now.toISOString(),
    callRouting,
  };
};

export const signOutSelf = async (db: TenantDb, device: DevicePrincipal): Promise<void> => {
  await repository.signOutDevice(db, device.organisationId, device.deviceId, new Date());

  await record(db, {
    organisationId: device.organisationId,
    action: 'device.signed_out',
    entityType: 'device',
    entityId: device.deviceId,
    metadata: { from: 'DEVICE' },
  });

  logger.info({ deviceId: device.deviceId }, 'device signed itself out');
};

// ─── The dashboard ───────────────────────────────────────────────────────────

const toSimView = (sim: repository.SimRow): SimView => ({
  id: sim.id,
  slot: sim.slot,
  simName: sim.simName,
  carrierName: sim.carrierName,
  phoneNumber: sim.phoneNumber,
  forwardingStatus: sim.forwardingStatus,
  verifiedAt: sim.verifiedAt?.toISOString() ?? null,
  removed: sim.removedAt !== null,
  updatedAt: sim.updatedAt.toISOString(),
});

const toSummary = (row: repository.DeviceRow, organisationId: string): DeviceSummary => ({
  id: row.id,
  label: row.label,
  manufacturer: row.manufacturer,
  model: row.model,
  androidVersion: row.androidVersion,
  appVersion: row.appVersion,
  // A phone whose owner can no longer hold it is signed out, even before it next calls in.
  signedIn: row.revokedAt === null && userMayHoldDevice(row.signedInUser, organisationId),
  signedInBy: row.signedInUser?.fullName ?? null,
  signedInAt: row.signedInAt?.toISOString() ?? null,
  lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  callRouting: row.callRouting,
  callRoutingUpdatedAt: row.callRoutingUpdatedAt?.toISOString() ?? null,
  sims: row.sims.map(toSimView),
});

/** A device of this clinic, or the 404 a device of another clinic also gets (rule 7). */
export const requireDevice = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
): Promise<repository.DeviceRow> => {
  const device = await repository.findDevice(db, organisationId, deviceId);

  if (device === null) {
    throw new NotFoundError(`device ${deviceId} not reachable`, 'That phone was not found.');
  }

  return device;
};

export const listDevices = async (
  principal: Principal,
  query: DeviceListQuery,
): Promise<DeviceListResponse> => {
  requirePermission('devices', 'read', principal);
  const organisationId = organisationInScope(principal, undefined);

  return withOrganisationScope(principal, organisationId, 'devices.list', async (db) => {
    const rows = await repository.listDevices(db, organisationId, {
      take: query.limit + 1,
      ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    });
    const page = rows.slice(0, query.limit);

    return {
      items: page.map((row) => toSummary(row, organisationId)),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    };
  });
};

export const getDevice = async (
  principal: Principal,
  deviceId: string,
): Promise<DeviceDetailResponse> => {
  requirePermission('devices', 'read', principal);
  const organisationId = organisationInScope(principal, undefined);

  return withOrganisationScope(principal, organisationId, 'devices.read', async (db) => {
    const device = await requireDevice(db, organisationId, deviceId);
    const clinic = await clinicOf(db, organisationId);

    return { ...toSummary(device, organisationId), timezone: clinic.timezone };
  });
};

/** Signs a phone out from the dashboard, for a phone that is lost or no longer used. */
export const signOutFromDashboard = async (
  principal: Principal,
  deviceId: string,
): Promise<void> => {
  requirePermission('devices', 'write', principal);
  const organisationId = organisationInScope(principal, undefined);

  await withOrganisationScope(principal, organisationId, 'devices.sign_out', async (db) => {
    await requireDevice(db, organisationId, deviceId);
    const changed = await repository.signOutDevice(db, organisationId, deviceId, new Date());

    if (changed) {
      await record(db, {
        action: 'device.signed_out',
        entityType: 'device',
        entityId: deviceId,
        metadata: { from: 'DASHBOARD' },
      });
    }
  });
};

/**
 * Sets how a phone routes calls (D-043): ring at reception, follow the AI hours, or always the
 * AI. The phone reads it with its AI hours and follows it, and cannot change it. A signed-out
 * phone may be set too, and follows the setting once signed in again.
 *
 * `devices:write`, the owner's cell for the phones, as for signing one out. Audited with the
 * old and new values only when it changes, and a repeat changes nothing.
 */
export const setCallRouting = async (
  principal: Principal,
  deviceId: string,
  callRouting: CallRouting,
): Promise<DeviceSummary> => {
  requirePermission('devices', 'write', principal);
  const organisationId = organisationInScope(principal, undefined);

  return withOrganisationScope(principal, organisationId, 'devices.call_routing', async (db) => {
    const before = await requireDevice(db, organisationId, deviceId);
    const changed = await repository.setCallRouting(
      db,
      organisationId,
      deviceId,
      callRouting,
      new Date(),
    );

    if (changed) {
      await record(db, {
        action: 'device.call_routing_changed',
        entityType: 'device',
        entityId: deviceId,
        metadata: { from: before.callRouting, to: callRouting },
      });
    }

    return toSummary(await requireDevice(db, organisationId, deviceId), organisationId);
  });
};

/**
 * The Android app's object key in the recordings bucket. Fixed in code on purpose: shipping a
 * renamed file is a redeploy, and nothing configurable or sent by a caller can change what the
 * download endpoint signs in a bucket that also holds recordings, prescriptions and reports.
 */
export const ANDROID_APK_OBJECT_KEY = 'ClinicAI.apk';

/**
 * A short-lived link to download the Android app, for whoever may open the dashboard's
 * Mobile App page (2026-12-08).
 *
 * THE KEY IS A CONSTANT AND NEVER COMES FROM THE REQUEST. The APK lives in the private
 * bucket beside recordings, prescriptions and reports, so a caller who could name the object
 * could have this sign a link to any of them. Nothing the caller sends reaches `presignGet`.
 *
 * `clinic_settings:read` because that is what admits a user to the page (navigation.ts), so
 * the page and the link cannot disagree about who may download. The app holds no patient
 * data and works only once the clinic owner signs it in (D-034), so a link that leaks within
 * its five minutes yields an app that can do nothing. That is also why it is not audited,
 * unlike a recording link. Neither the key nor the URL is logged.
 */
export const androidApkUrl = async (
  principal: Principal,
  storage: StorageClient = createObjectStorage(),
): Promise<AndroidApkUrl> => {
  requirePermission('clinic_settings', 'read', principal, 'clinics:read');

  const url = await storage.presignGet({
    bucket: config.RECORDINGS_BUCKET,
    key: ANDROID_APK_OBJECT_KEY,
    expiresInSeconds: config.PRESIGNED_URL_TTL_SECONDS,
  });

  return { url, expiresInSeconds: config.PRESIGNED_URL_TTL_SECONDS };
};
