import {
  aiHoursOverlap,
  isValidAiHoursWindow,
  type AiHoursChanges,
  type AiHoursFields,
} from '@clinicai/shared';
import {
  AiHoursOverlapError,
  ConflictError,
  NotFoundError,
  StaleVersionError,
  ValidationError,
} from '../../common/errors.js';
import { organisationInScope } from '../../common/organisation-scope.js';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { uuidV7 } from '../../common/uuid.js';
import { lockSimAiHours } from '../../db/advisory-lock.js';
import { withOrganisationScope } from '../../db/principal-scope.js';
import type { TenantDb } from '../../db/tenant-client.js';
import { record } from '../audit/audit.service.js';
import { uniqueViolationTarget } from '../organisations/organisations.repository.js';
import * as repository from './devices.repository.js';
import type {
  AiHoursView,
  DashboardCreateAiHoursBody,
  DashboardUpdateAiHoursBody,
  DeviceAiHoursResponse,
  DeviceCreateAiHoursBody,
  DeviceUpdateAiHoursBody,
} from './devices.schemas.js';

/**
 * AI hours on a CallFlow phone (D-034), created, changed and deleted from the phone itself or
 * from the dashboard. ONE SET OF RULES FOR BOTH: the two callers differ only in how they name
 * the SIM (the phone by its slot, the dashboard by its id) and in who is recorded as the
 * author.
 *
 * The rules:
 *  - a window belongs to one SIM of one phone, and that SIM must still be in the phone
 *  - a start equal to the end is refused, and an end before the start runs past midnight
 *  - two enabled windows on one SIM may not overlap, checked under a lock on that SIM so the
 *    phone and the dashboard saving together cannot both get through
 *  - every edit and delete names the version it saw, and a stale one is refused rather than
 *    overwriting a change its author never saw
 *
 * Nothing here is patient data: times, days, a name the clinic gave the window, and SIM
 * details of the clinic's own phone.
 */

/** Who is making the change. */
type Author = { readonly kind: 'DEVICE' } | { readonly kind: 'DASHBOARD'; readonly userId: string };

const originOf = (author: Author): repository.AiHoursOrigin =>
  author.kind === 'DEVICE'
    ? { source: 'DEVICE', userId: null }
    : { source: 'DASHBOARD', userId: author.userId };

/** How the caller names a SIM: the phone by slot, the dashboard by id. */
type SimRef = { readonly slot: number } | { readonly id: string };

const toView = (row: repository.AiHoursRow): AiHoursView => ({
  id: row.id,
  deviceId: row.deviceId,
  simId: row.deviceSimId,
  simSlot: row.deviceSim.slot,
  name: row.name,
  daysMask: row.daysMask,
  startMinute: row.startMinute,
  endMinute: row.endMinute,
  enabled: row.enabled,
  version: row.version,
  createdFrom: {
    source: row.source,
    userName: row.source === 'DASHBOARD' ? (row.createdByUser?.fullName ?? null) : null,
  },
  updatedFrom: {
    source: row.updatedSource,
    userName: row.updatedSource === 'DASHBOARD' ? (row.updatedByUser?.fullName ?? null) : null,
  },
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export const listAiHoursViews = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
): Promise<AiHoursView[]> =>
  (await repository.listAiHours(db, organisationId, deviceId)).map(toView);

/** A SIM of this phone that is still in it, or the reason it cannot hold AI hours. */
const usableSim = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
  ref: SimRef,
): Promise<repository.SimRow> => {
  const sim = await repository.findSim(db, organisationId, deviceId, ref);

  if (sim === null) {
    throw new NotFoundError(
      'ai hours named a SIM the phone does not have',
      'That SIM was not found on this phone.',
    );
  }

  if (sim.removedAt !== null) {
    throw new ConflictError(
      'ai hours named a SIM the phone no longer reports',
      'That SIM is no longer in the phone.',
    );
  }

  return sim;
};

const assertWindow = (values: repository.AiHoursValues): void => {
  if (!isValidAiHoursWindow(values.startMinute, values.endMinute)) {
    throw new ValidationError(
      'ai hours start equals end',
      'AI hours must stop at a different time from when they start.',
      [{ field: 'body.endMinute', message: 'must differ from startMinute' }],
    );
  }
};

/**
 * Refuses a window that would overlap another enabled window on the same SIM.
 *
 * TAKES THE SIM'S LOCK FIRST, and reads the other windows only after it, so a save that
 * arrives at the same moment waits and then sees this one. A disabled window overlaps nothing.
 */
const assertNoOverlap = async (
  db: TenantDb,
  organisationId: string,
  values: repository.AiHoursValues,
  excludingId: string | undefined,
): Promise<void> => {
  if (!values.enabled) {
    return;
  }

  await lockSimAiHours(db, organisationId, values.deviceSimId);

  const others = await repository.listEnabledOnSim(db, organisationId, values.deviceSimId);
  const clash = others.find((other) => other.id !== excludingId && aiHoursOverlap(other, values));

  if (clash !== undefined) {
    throw new AiHoursOverlapError(
      `ai hours overlap ${clash.id}`,
      clash.name === null
        ? 'These hours overlap other AI hours on this SIM.'
        : `These hours overlap "${clash.name}" on this SIM.`,
    );
  }
};

const requireAiHours = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
  id: string,
): Promise<repository.AiHoursRow> => {
  const row = await repository.findAiHours(db, organisationId, deviceId, id);

  if (row === null) {
    throw new NotFoundError(`ai hours ${id} not reachable`, 'Those AI hours were not found.');
  }

  return row;
};

const audit = async (
  db: TenantDb,
  organisationId: string,
  action: 'ai_hours.created' | 'ai_hours.updated' | 'ai_hours.deleted',
  target: { readonly deviceId: string; readonly id: string },
  author: Author,
  changedFields?: string[],
): Promise<void> => {
  await record(db, {
    organisationId,
    action,
    entityType: 'ai_hours',
    entityId: target.id,
    metadata: {
      deviceId: target.deviceId,
      from: author.kind,
      ...(changedFields === undefined ? {} : { changedFields }),
    },
  });
};

type CreateInput = {
  readonly id: string;
  readonly sim: SimRef;
  readonly fields: AiHoursFields;
};

/** The result of a create, and whether it made a row or found the one a resend already made. */
export type CreateResult = { readonly view: AiHoursView; readonly created: boolean };

const create = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
  input: CreateInput,
  author: Author,
): Promise<CreateResult> => {
  // A resend of a create that already succeeded answers with the row it made. Only the phone
  // chooses ids, and only within its own rows, so this cannot hand back another phone's hours.
  const existing = await repository.findAiHours(db, organisationId, deviceId, input.id);

  if (existing !== null) {
    return { view: toView(existing), created: false };
  }

  if (await repository.aiHoursIdExists(db, organisationId, input.id)) {
    throw new ConflictError(
      'ai hours id taken by another phone',
      'Choose a new id for these AI hours.',
    );
  }

  const sim = await usableSim(db, organisationId, deviceId, input.sim);
  const values: repository.AiHoursValues = {
    deviceSimId: sim.id,
    name: input.fields.name ?? null,
    daysMask: input.fields.daysMask,
    startMinute: input.fields.startMinute,
    endMinute: input.fields.endMinute,
    enabled: input.fields.enabled ?? true,
  };

  assertWindow(values);
  await assertNoOverlap(db, organisationId, values, undefined);

  try {
    await repository.createAiHours(
      db,
      organisationId,
      { ...values, id: input.id, deviceId },
      originOf(author),
    );
  } catch (error) {
    // The id is held by a row this scope cannot see, which is another clinic's. Answered
    // like the same-clinic case so the response says nothing about other clinics.
    if (uniqueViolationTarget(error) !== undefined) {
      throw new ConflictError('ai hours id taken', 'Choose a new id for these AI hours.');
    }

    throw error;
  }

  await audit(db, organisationId, 'ai_hours.created', { deviceId, id: input.id }, author);

  return {
    view: toView(await requireAiHours(db, organisationId, deviceId, input.id)),
    created: true,
  };
};

type UpdateInput = {
  readonly id: string;
  readonly version: number;
  readonly sim?: SimRef;
  readonly changes: AiHoursChanges;
};

const update = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
  input: UpdateInput,
  author: Author,
): Promise<AiHoursView> => {
  const current = await requireAiHours(db, organisationId, deviceId, input.id);

  if (current.version !== input.version) {
    throw new StaleVersionError(
      `ai hours ${input.id} at version ${String(current.version)}, edit named ${String(input.version)}`,
      'These AI hours were changed somewhere else. Reload them and try again.',
    );
  }

  const deviceSimId =
    input.sim === undefined
      ? current.deviceSimId
      : (await usableSim(db, organisationId, deviceId, input.sim)).id;
  const values: repository.AiHoursValues = {
    deviceSimId,
    name: input.changes.name === undefined ? current.name : input.changes.name,
    daysMask: input.changes.daysMask ?? current.daysMask,
    startMinute: input.changes.startMinute ?? current.startMinute,
    endMinute: input.changes.endMinute ?? current.endMinute,
    enabled: input.changes.enabled ?? current.enabled,
  };

  assertWindow(values);
  await assertNoOverlap(db, organisationId, values, current.id);

  const written = await repository.updateAiHoursAtVersion(
    db,
    organisationId,
    { deviceId, id: input.id, version: input.version },
    values,
    originOf(author),
  );

  if (!written) {
    // Another save moved the version on between the read above and this write.
    throw new StaleVersionError(
      `ai hours ${input.id} changed during the edit`,
      'These AI hours were changed somewhere else. Reload them and try again.',
    );
  }

  const changedFields = [
    ...Object.keys(input.changes).sort(),
    ...(deviceSimId === current.deviceSimId ? [] : ['sim']),
  ];
  await audit(
    db,
    organisationId,
    'ai_hours.updated',
    { deviceId, id: input.id },
    author,
    changedFields,
  );

  return toView(await requireAiHours(db, organisationId, deviceId, input.id));
};

const remove = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
  input: { readonly id: string; readonly version: number },
  author: Author,
): Promise<void> => {
  const deleted = await repository.deleteAiHoursAtVersion(db, organisationId, {
    deviceId,
    id: input.id,
    version: input.version,
  });

  if (!deleted) {
    // Either it is not there (404) or it changed since the caller looked (409).
    await requireAiHours(db, organisationId, deviceId, input.id);
    throw new StaleVersionError(
      `ai hours ${input.id} delete named a stale version`,
      'These AI hours were changed somewhere else. Reload them and try again.',
    );
  }

  await audit(db, organisationId, 'ai_hours.deleted', { deviceId, id: input.id }, author);
};

// ─── The phone ───────────────────────────────────────────────────────────────

/** The phone the request authenticated as. Never taken from the request body. */
type Device = { readonly deviceId: string; readonly organisationId: string };

const DEVICE: Author = { kind: 'DEVICE' };

export const listForDevice = async (
  db: TenantDb,
  device: Device,
): Promise<DeviceAiHoursResponse> => {
  const clinic = await repository.findClinic(db, device.organisationId);

  if (clinic === null) {
    // The device row references the organisation, so this cannot happen without the
    // database being wrong.
    throw new Error(`organisation ${device.organisationId} of a device not found`);
  }

  return {
    timezone: clinic.timezone,
    serverTime: new Date().toISOString(),
    items: await listAiHoursViews(db, device.organisationId, device.deviceId),
  };
};

export const createFromDevice = async (
  db: TenantDb,
  device: Device,
  body: DeviceCreateAiHoursBody,
): Promise<CreateResult> => {
  const { id, simSlot, ...fields } = body;

  return create(
    db,
    device.organisationId,
    device.deviceId,
    { id, sim: { slot: simSlot }, fields },
    DEVICE,
  );
};

export const updateFromDevice = async (
  db: TenantDb,
  device: Device,
  id: string,
  body: DeviceUpdateAiHoursBody,
): Promise<AiHoursView> => {
  const { version, simSlot, ...changes } = body;

  return update(
    db,
    device.organisationId,
    device.deviceId,
    { id, version, changes, ...(simSlot === undefined ? {} : { sim: { slot: simSlot } }) },
    DEVICE,
  );
};

export const deleteFromDevice = async (
  db: TenantDb,
  device: Device,
  id: string,
  version: number,
): Promise<void> => remove(db, device.organisationId, device.deviceId, { id, version }, DEVICE);

// ─── The dashboard ───────────────────────────────────────────────────────────

/**
 * The dashboard addresses a phone first, so it needs `devices:read` to reach it at all, and
 * then the AI hours action it is taking.
 */
const inDashboardScope = async <T>(
  principal: Principal,
  deviceId: string,
  action: 'write' | 'delete',
  reason: string,
  fn: (db: TenantDb, organisationId: string, author: Author) => Promise<T>,
): Promise<T> => {
  requirePermission('devices', 'read', principal);
  requirePermission('forwarding_schedules', action, principal);
  const organisationId = organisationInScope(principal, undefined);
  const author: Author = { kind: 'DASHBOARD', userId: principal.userId };

  return withOrganisationScope(principal, organisationId, reason, async (db) => {
    if ((await repository.findDevice(db, organisationId, deviceId)) === null) {
      throw new NotFoundError(`device ${deviceId} not reachable`, 'That phone was not found.');
    }

    return fn(db, organisationId, author);
  });
};

export const createFromDashboard = async (
  principal: Principal,
  deviceId: string,
  body: DashboardCreateAiHoursBody,
): Promise<AiHoursView> =>
  inDashboardScope(
    principal,
    deviceId,
    'write',
    'ai_hours.create',
    async (db, organisationId, author) => {
      const { simId, ...fields } = body;
      const result = await create(
        db,
        organisationId,
        deviceId,
        { id: uuidV7(), sim: { id: simId }, fields },
        author,
      );

      return result.view;
    },
  );

export const updateFromDashboard = async (
  principal: Principal,
  deviceId: string,
  id: string,
  body: DashboardUpdateAiHoursBody,
): Promise<AiHoursView> =>
  inDashboardScope(
    principal,
    deviceId,
    'write',
    'ai_hours.update',
    async (db, organisationId, author) => {
      const { version, simId, ...changes } = body;

      return update(
        db,
        organisationId,
        deviceId,
        { id, version, changes, ...(simId === undefined ? {} : { sim: { id: simId } }) },
        author,
      );
    },
  );

export const deleteFromDashboard = async (
  principal: Principal,
  deviceId: string,
  id: string,
  version: number,
): Promise<void> =>
  inDashboardScope(
    principal,
    deviceId,
    'delete',
    'ai_hours.delete',
    async (db, organisationId, author) =>
      remove(db, organisationId, deviceId, { id, version }, author),
  );
