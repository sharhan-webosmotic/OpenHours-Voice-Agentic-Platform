import { createHash } from 'node:crypto';
import {
  aiHoursOverlap,
  isValidAiHoursWindow,
  type AiHoursChanges,
  type AiHoursFields,
} from '@clinicai/shared';
import {
  AiHoursOverlapError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  StaleVersionError,
  ValidationError,
} from '../../common/errors.js';
import { organisationInScope } from '../../common/organisation-scope.js';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { uuidV7 } from '../../common/uuid.js';
import { lockClinicAiHours } from '../../db/advisory-lock.js';
import { withOrganisationScope } from '../../db/principal-scope.js';
import type { TenantDb } from '../../db/tenant-client.js';
import { record } from '../audit/audit.service.js';
import * as repository from './devices.repository.js';
import type {
  AiHoursView,
  ClinicAiHoursList,
  ClinicAiHoursView,
  DashboardCreateAiHoursBody,
  DashboardUpdateAiHoursBody,
  DeviceAiHoursResponse,
} from './devices.schemas.js';

/**
 * The clinic's AI hours (D-042): set on the dashboard, each window for every phone (including
 * one signed in later) or for the phones chosen, and followed by every SIM of each phone it
 * reaches. The phone only reads them.
 *
 * The rules:
 *  - a start equal to the end is refused, and an end before the start runs past midnight
 *  - a window is for every phone, or names at least one phone of this clinic, never both
 *  - two enabled windows that reach a common phone may not overlap, checked under a lock on
 *    the clinic's hours so two owners saving together cannot both get through
 *  - every edit and delete names the version it saw, and a stale one is refused rather than
 *    overwriting a change its author never saw
 *  - a window can be removed from one SIM and put back, which changes what that SIM follows
 *    and leaves the window, its version and every other SIM as they were. Removing a phone
 *    from a window forgets the removals for that phone's SIMs
 *
 * Nothing here is patient data: times, days and a name the clinic gave the window.
 */

const toView = (row: repository.ClinicAiHoursRow): ClinicAiHoursView => ({
  id: row.id,
  name: row.name,
  daysMask: row.daysMask,
  startMinute: row.startMinute,
  endMinute: row.endMinute,
  enabled: row.enabled,
  allPhones: row.allPhones,
  phones: row.phones.map((phone) => ({ id: phone.device.id, label: phone.device.label })),
  removedSimIds: row.removedSims.map((removed) => removed.deviceSimId),
  version: row.version,
  createdBy: row.createdByUser?.fullName ?? null,
  updatedBy: row.updatedByUser?.fullName ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const clinicTimezone = async (db: TenantDb, organisationId: string): Promise<string> => {
  const clinic = await repository.findClinic(db, organisationId);

  if (clinic === null) {
    // Every caller here is scoped to an organisation that exists, so this cannot happen
    // without the database being wrong.
    throw new Error(`organisation ${organisationId} not found`);
  }

  return clinic.timezone;
};

const assertWindow = (values: repository.ClinicAiHoursValues): void => {
  if (!isValidAiHoursWindow(values.startMinute, values.endMinute)) {
    throw new ValidationError(
      'ai hours start equals end',
      'AI hours must stop at a different time from when they start.',
      [{ field: 'body.endMinute', message: 'must differ from startMinute' }],
    );
  }
};

/** The phones a window is for, by id. Empty when it is for every phone. */
type Target = { readonly allPhones: boolean; readonly deviceIds: readonly string[] };

/** Whether two windows reach at least one phone in common. */
const shareAPhone = (a: Target, b: Target): boolean =>
  a.allPhones || b.allPhones || a.deviceIds.some((id) => b.deviceIds.includes(id));

/**
 * Who the window is for, from what was sent merged with what is stored.
 *
 * Refused: naming phones while asking for every phone, choosing no phone, and naming a phone
 * that is not this clinic's, which is answered as not found (rule 7).
 */
const resolveTarget = async (
  db: TenantDb,
  organisationId: string,
  sent: {
    readonly allPhones?: boolean | undefined;
    readonly phoneIds?: readonly string[] | undefined;
  },
  current: Target | undefined,
): Promise<Target> => {
  const allPhones = sent.allPhones ?? current?.allPhones ?? true;

  if (allPhones) {
    if (sent.phoneIds !== undefined && sent.phoneIds.length > 0) {
      throw new ValidationError(
        'ai hours named phones and every phone',
        'Choose every phone, or choose the phones. Not both.',
        [{ field: 'body.phoneIds', message: 'must be empty when allPhones is true' }],
      );
    }
    return { allPhones: true, deviceIds: [] };
  }

  const deviceIds = sent.phoneIds ?? current?.deviceIds ?? [];

  if (deviceIds.length === 0) {
    throw new ValidationError('ai hours named no phone', 'Choose at least one phone.', [
      { field: 'body.phoneIds', message: 'must name a phone when allPhones is false' },
    ]);
  }

  if ((await repository.countDevices(db, organisationId, deviceIds)) !== deviceIds.length) {
    throw new NotFoundError(
      'ai hours named a phone not reachable',
      'One of those phones was not found.',
    );
  }

  return { allPhones: false, deviceIds };
};

const sameTarget = (a: Target, b: Target): boolean =>
  a.allPhones === b.allPhones &&
  a.deviceIds.length === b.deviceIds.length &&
  a.deviceIds.every((id) => b.deviceIds.includes(id));

const targetOf = (row: repository.ClinicAiHoursRow): Target => ({
  allPhones: row.allPhones,
  deviceIds: row.phones.map((phone) => phone.device.id),
});

/**
 * Refuses a window that would overlap another enabled window reaching a phone it reaches.
 * Windows for different phones may share time: each phone follows only its own.
 *
 * TAKES THE LOCK FIRST, and reads the other windows only after it, so a save that arrives at
 * the same moment waits and then sees this one. A disabled window overlaps nothing.
 */
const assertNoOverlap = async (
  db: TenantDb,
  organisationId: string,
  values: repository.ClinicAiHoursValues,
  target: Target,
  excludingId: string | undefined,
): Promise<void> => {
  if (!values.enabled) {
    return;
  }

  await lockClinicAiHours(db, organisationId);

  const others = await repository.listEnabledClinicAiHours(db, organisationId);
  const clash = others.find(
    (other) =>
      other.id !== excludingId &&
      aiHoursOverlap(other, values) &&
      shareAPhone(target, {
        allPhones: other.allPhones,
        deviceIds: other.phones.map((phone) => phone.deviceId),
      }),
  );

  if (clash !== undefined) {
    throw new AiHoursOverlapError(
      `ai hours overlap ${clash.id}`,
      clash.name === null
        ? 'These hours overlap other AI hours.'
        : `These hours overlap "${clash.name}".`,
    );
  }
};

const requireAiHours = async (
  db: TenantDb,
  organisationId: string,
  id: string,
): Promise<repository.ClinicAiHoursRow> => {
  const row = await repository.findClinicAiHours(db, organisationId, id);

  if (row === null) {
    throw new NotFoundError(
      `clinic ai hours ${id} not reachable`,
      'Those AI hours were not found.',
    );
  }

  return row;
};

const STALE_DETAIL = 'These AI hours were changed by someone else. Reload them and try again.';

const audit = async (
  db: TenantDb,
  organisationId: string,
  action: 'ai_hours.created' | 'ai_hours.updated' | 'ai_hours.deleted',
  id: string,
  changedFields?: string[],
): Promise<void> => {
  await record(db, {
    organisationId,
    action,
    entityType: 'clinic_ai_hours',
    entityId: id,
    metadata: { from: 'DASHBOARD', ...(changedFields === undefined ? {} : { changedFields }) },
  });
};

/** A removal from, or return to, one SIM: the SIM and its phone by id, never its number. */
const auditSim = async (
  db: TenantDb,
  organisationId: string,
  action: 'ai_hours.sim_removed' | 'ai_hours.sim_restored',
  id: string,
  sim: { readonly id: string; readonly deviceId: string },
): Promise<void> => {
  await record(db, {
    organisationId,
    action,
    entityType: 'clinic_ai_hours',
    entityId: id,
    metadata: { from: 'DASHBOARD', simId: sim.id, deviceId: sim.deviceId },
  });
};

/**
 * Reading needs `devices:read`, the owner's cell for the phones these hours drive, and the AI
 * hours action being taken.
 */
const inScope = async <T>(
  principal: Principal,
  action: 'read' | 'write' | 'delete',
  reason: string,
  fn: (db: TenantDb, organisationId: string) => Promise<T>,
): Promise<T> => {
  requirePermission('devices', 'read', principal);
  requirePermission('forwarding_schedules', action, principal);
  const organisationId = organisationInScope(principal, undefined);

  return withOrganisationScope(principal, organisationId, reason, (db) => fn(db, organisationId));
};

// ─── The dashboard ───────────────────────────────────────────────────────────

export const listClinicAiHours = async (principal: Principal): Promise<ClinicAiHoursList> =>
  inScope(principal, 'read', 'ai_hours.list', async (db, organisationId) => ({
    timezone: await clinicTimezone(db, organisationId),
    items: (await repository.listClinicAiHours(db, organisationId)).map(toView),
  }));

export const createClinicAiHours = async (
  principal: Principal,
  body: DashboardCreateAiHoursBody,
): Promise<ClinicAiHoursView> =>
  inScope(principal, 'write', 'ai_hours.create', async (db, organisationId) => {
    const { allPhones, phoneIds, ...rest } = body;
    const fields: AiHoursFields = rest;
    const target = await resolveTarget(db, organisationId, { allPhones, phoneIds }, undefined);
    const values: repository.ClinicAiHoursValues = {
      name: fields.name ?? null,
      daysMask: fields.daysMask,
      startMinute: fields.startMinute,
      endMinute: fields.endMinute,
      enabled: fields.enabled ?? true,
      allPhones: target.allPhones,
    };

    assertWindow(values);
    await assertNoOverlap(db, organisationId, values, target, undefined);

    const id = uuidV7();
    await repository.createClinicAiHours(db, organisationId, { ...values, id }, principal.userId);
    await repository.replaceClinicAiHoursPhones(
      db,
      organisationId,
      id,
      target.deviceIds.map((deviceId) => ({ id: uuidV7(), deviceId })),
    );
    await audit(db, organisationId, 'ai_hours.created', id);

    return toView(await requireAiHours(db, organisationId, id));
  });

export const updateClinicAiHours = async (
  principal: Principal,
  id: string,
  body: DashboardUpdateAiHoursBody,
): Promise<ClinicAiHoursView> =>
  inScope(principal, 'write', 'ai_hours.update', async (db, organisationId) => {
    const { version, allPhones, phoneIds, ...rest } = body;
    const changes: AiHoursChanges = rest;
    const current = await requireAiHours(db, organisationId, id);
    const currentTarget = targetOf(current);

    if (current.version !== version) {
      throw new StaleVersionError(
        `clinic ai hours ${id} at version ${String(current.version)}, edit named ${String(version)}`,
        STALE_DETAIL,
      );
    }

    const values: repository.ClinicAiHoursValues = {
      name: changes.name === undefined ? current.name : changes.name,
      daysMask: changes.daysMask ?? current.daysMask,
      startMinute: changes.startMinute ?? current.startMinute,
      endMinute: changes.endMinute ?? current.endMinute,
      enabled: changes.enabled ?? current.enabled,
      allPhones: current.allPhones,
    };
    const target = await resolveTarget(db, organisationId, { allPhones, phoneIds }, currentTarget);
    const moved = !sameTarget(target, currentTarget);
    const next = { ...values, allPhones: target.allPhones };

    assertWindow(next);
    await assertNoOverlap(db, organisationId, next, target, current.id);

    const written = await repository.updateClinicAiHoursAtVersion(
      db,
      organisationId,
      { id, version },
      next,
      principal.userId,
    );

    if (!written) {
      // Another save moved the version on between the read above and this write.
      throw new StaleVersionError(`clinic ai hours ${id} changed during the edit`, STALE_DETAIL);
    }

    if (moved) {
      await repository.replaceClinicAiHoursPhones(
        db,
        organisationId,
        id,
        target.deviceIds.map((deviceId) => ({ id: uuidV7(), deviceId })),
      );
      if (!target.allPhones) {
        await repository.pruneSimExclusions(db, organisationId, id, target.deviceIds);
      }
    }

    await audit(db, organisationId, 'ai_hours.updated', id, [
      ...Object.keys(changes).sort(),
      ...(moved ? ['phones'] : []),
    ]);

    return toView(await requireAiHours(db, organisationId, id));
  });

/** A SIM of this clinic, or the 404 another clinic's SIM also gets (rule 7). */
const requireSim = async (
  db: TenantDb,
  organisationId: string,
  simId: string,
): Promise<{ readonly id: string; readonly deviceId: string }> => {
  const sim = await repository.findClinicSim(db, organisationId, simId);

  if (sim === null) {
    throw new NotFoundError(`sim ${simId} not reachable`, 'That SIM was not found.');
  }

  return sim;
};

/**
 * Stops a window reaching one SIM. The window stays, for the dashboard list and for every
 * other SIM it reaches, and its version does not move: nothing about the window changed.
 * Removing it again changes nothing and records nothing.
 */
export const removeClinicAiHoursFromSim = async (
  principal: Principal,
  id: string,
  simId: string,
): Promise<ClinicAiHoursView> =>
  inScope(principal, 'write', 'ai_hours.remove_sim', async (db, organisationId) => {
    const row = await requireAiHours(db, organisationId, id);
    const sim = await requireSim(db, organisationId, simId);

    if (!row.allPhones && !row.phones.some((phone) => phone.device.id === sim.deviceId)) {
      throw new ConflictError(
        `clinic ai hours ${id} do not reach the phone of sim ${simId}`,
        "These AI hours are not on that SIM's phone.",
      );
    }

    const changed = await repository.addSimExclusion(db, organisationId, {
      id: uuidV7(),
      clinicAiHoursId: id,
      deviceSimId: sim.id,
    });
    if (changed) {
      await auditSim(db, organisationId, 'ai_hours.sim_removed', id, sim);
    }

    return toView(await requireAiHours(db, organisationId, id));
  });

/** Lets a window reach a SIM again. Putting back one never removed changes nothing. */
export const restoreClinicAiHoursToSim = async (
  principal: Principal,
  id: string,
  simId: string,
): Promise<ClinicAiHoursView> =>
  inScope(principal, 'write', 'ai_hours.restore_sim', async (db, organisationId) => {
    await requireAiHours(db, organisationId, id);
    const sim = await requireSim(db, organisationId, simId);

    if (await repository.deleteSimExclusion(db, organisationId, id, sim.id)) {
      await auditSim(db, organisationId, 'ai_hours.sim_restored', id, sim);
    }

    return toView(await requireAiHours(db, organisationId, id));
  });

export const deleteClinicAiHours = async (
  principal: Principal,
  id: string,
  version: number,
): Promise<void> =>
  inScope(principal, 'delete', 'ai_hours.delete', async (db, organisationId) => {
    const deleted = await repository.deleteClinicAiHoursAtVersion(db, organisationId, {
      id,
      version,
    });

    if (!deleted) {
      // Either it is not there (404) or it changed since the caller looked (409).
      await requireAiHours(db, organisationId, id);
      throw new StaleVersionError(
        `clinic ai hours ${id} delete named a stale version`,
        STALE_DETAIL,
      );
    }

    await audit(db, organisationId, 'ai_hours.deleted', id);
  });

// ─── The phone ───────────────────────────────────────────────────────────────

/** The phone the request authenticated as. Never taken from the request body. */
type Device = { readonly deviceId: string; readonly organisationId: string };

/**
 * A stable id for one clinic window on one SIM, in the UUID form the phone's contract has
 * always used. The phone keys its local copy by id, so the same window on the same SIM must
 * come back with the same id on every read, and differ from SIM to SIM. Derived by hashing,
 * shaped as a version 5 UUID.
 */
export const phoneItemId = (clinicAiHoursId: string, simId: string): string => {
  const bytes = createHash('sha1').update(`clinic_ai_hours:${clinicAiHoursId}:${simId}`).digest();
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.subarray(0, 16).toString('hex');

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/**
 * What the phone is sent: every clinic window that reaches it (those for every phone, and
 * those naming it), once per SIM still in the phone with its forwarding tested, in the shape
 * the phone has always read.
 * The phone's contract is unchanged. Only who sets the hours is.
 */
export const listForDevice = async (
  db: TenantDb,
  device: Device,
): Promise<DeviceAiHoursResponse> => {
  const phone = await repository.findDevice(db, device.organisationId, device.deviceId);

  if (phone === null) {
    // The device principal was resolved from this row a moment ago.
    throw new Error(`device ${device.deviceId} of a device principal not found`);
  }

  const windows = await repository.listClinicAiHoursForPhone(
    db,
    device.organisationId,
    device.deviceId,
  );
  // A SIM whose forwarding is not tested sends no calls to the AI, so hours on it would show
  // on the phone without doing anything. They reach it once the phone reports it tested.
  const sims = phone.sims.filter(
    (sim) => sim.removedAt === null && sim.forwardingStatus === 'VERIFIED',
  );
  const items: AiHoursView[] = sims.flatMap((sim) =>
    windows
      .filter((row) => !row.removedSims.some((removed) => removed.deviceSimId === sim.id))
      .map((row) => {
        const createdFrom = {
          source: 'DASHBOARD' as const,
          userName: row.createdByUser?.fullName ?? null,
        };
        const updatedFrom = {
          source: 'DASHBOARD' as const,
          userName: row.updatedByUser?.fullName ?? null,
        };

        return {
          id: phoneItemId(row.id, sim.id),
          deviceId: phone.id,
          simId: sim.id,
          simSlot: sim.slot,
          name: row.name,
          daysMask: row.daysMask,
          startMinute: row.startMinute,
          endMinute: row.endMinute,
          enabled: row.enabled,
          version: row.version,
          createdFrom,
          updatedFrom,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        };
      }),
  );

  return {
    timezone: await clinicTimezone(db, device.organisationId),
    serverTime: new Date().toISOString(),
    callRouting: phone.callRouting,
    items,
  };
};

/**
 * The phone's old add, edit and delete. Refused, so an app that still offers them is told
 * plainly why rather than getting a 404 it would read as a missing row.
 */
export const refuseDeviceWrite = (): never => {
  throw new ForbiddenError(
    'ai hours are read-only on the phone',
    'AI hours are set on the clinic dashboard.',
  );
};
