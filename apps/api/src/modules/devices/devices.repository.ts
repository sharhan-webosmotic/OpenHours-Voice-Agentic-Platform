import type { CallRouting, SimForwardingStatus } from '@clinicai/shared';
import type { TenantDb } from '../../db/tenant-client.js';

/**
 * CallFlow phones, their SIMs and their AI hours (D-034). The only place these rows are read
 * or written.
 *
 * Every query names the organisation as well as the id, as a second layer under row-level
 * security and the tenant extension, never as the control. Sign-in and token checks run under
 * `asSystem`, where nothing is injected, so the explicit organisation is what confines them.
 */

// ─── Authentication ──────────────────────────────────────────────────────────

/** What decides whether the owner who signed a phone in can still keep it signed in. */
export type SigningUser = {
  readonly organisationId: string | null;
  readonly status: string;
  readonly role: string;
  readonly mustChangePassword: boolean;
};

const SIGNING_USER_SELECT = {
  organisationId: true,
  status: true,
  role: true,
  mustChangePassword: true,
} as const;

export type DeviceAuthRow = {
  readonly id: string;
  readonly organisationId: string;
  readonly revokedAt: Date | null;
  readonly organisation: { readonly status: string };
  readonly signedInUser: SigningUser | null;
};

export const findDeviceByTokenHash = async (
  db: TenantDb,
  tokenHash: string,
): Promise<DeviceAuthRow | null> =>
  db.device.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      organisationId: true,
      revokedAt: true,
      organisation: { select: { status: true } },
      signedInUser: { select: SIGNING_USER_SELECT },
    },
  });

export const markSeen = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
  at: Date,
): Promise<void> => {
  await db.device.updateMany({ where: { id: deviceId, organisationId }, data: { lastSeenAt: at } });
};

// ─── Sign-in and sign-out ────────────────────────────────────────────────────

export type ClinicRow = { readonly id: string; readonly name: string; readonly timezone: string };

export const findClinic = async (db: TenantDb, organisationId: string): Promise<ClinicRow | null> =>
  db.organisation.findUnique({
    where: { id: organisationId },
    select: { id: true, name: true, timezone: true },
  });

export const findDeviceIdByInstall = async (
  db: TenantDb,
  organisationId: string,
  installId: string,
): Promise<string | null> => {
  const row = await db.device.findUnique({
    where: { organisationId_installId: { organisationId, installId } },
    select: { id: true },
  });

  return row?.id ?? null;
};

export type DeviceDetailsWrite = {
  readonly manufacturer: string;
  readonly model: string;
  readonly androidVersion: string;
  readonly appVersion: string;
};

export type SignInWrite = DeviceDetailsWrite & {
  readonly tokenHash: string;
  readonly signedInUserId: string;
  readonly signedInAt: Date;
  /** Undefined keeps the existing label on a returning phone. */
  readonly label?: string;
};

export const createSignedInDevice = async (
  db: TenantDb,
  organisationId: string,
  input: SignInWrite & { readonly id: string; readonly installId: string; readonly label: string },
): Promise<void> => {
  await db.device.create({
    data: {
      id: input.id,
      organisationId,
      installId: input.installId,
      label: input.label,
      tokenHash: input.tokenHash,
      manufacturer: input.manufacturer,
      model: input.model,
      androidVersion: input.androidVersion,
      appVersion: input.appVersion,
      signedInUserId: input.signedInUserId,
      signedInAt: input.signedInAt,
      lastSeenAt: input.signedInAt,
    },
    select: { id: true },
  });
};

/** A returning phone: a new token replaces the old one, which stops working at once. */
export const signInExistingDevice = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
  input: SignInWrite,
): Promise<void> => {
  await db.device.updateMany({
    where: { id: deviceId, organisationId },
    data: {
      tokenHash: input.tokenHash,
      manufacturer: input.manufacturer,
      model: input.model,
      androidVersion: input.androidVersion,
      appVersion: input.appVersion,
      signedInUserId: input.signedInUserId,
      signedInAt: input.signedInAt,
      lastSeenAt: input.signedInAt,
      revokedAt: null,
      ...(input.label === undefined ? {} : { label: input.label }),
    },
  });
};

export const updateDeviceDetails = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
  details: DeviceDetailsWrite,
): Promise<void> => {
  await db.device.updateMany({ where: { id: deviceId, organisationId }, data: details });
};

/**
 * Signs a phone out: from the phone, from the dashboard, or when its token is refused because
 * the owner or the clinic can no longer keep it signed in. Returns whether it was signed in,
 * so a repeat changes nothing.
 */
export const signOutDevice = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
  at: Date,
): Promise<boolean> => {
  const result = await db.device.updateMany({
    where: { id: deviceId, organisationId, revokedAt: null },
    data: { revokedAt: at },
  });

  return result.count === 1;
};

/** How the phone routes calls, for the phone itself. */
export const findCallRouting = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
): Promise<CallRouting | null> => {
  const row = await db.device.findFirst({
    where: { id: deviceId, organisationId },
    select: { callRouting: true },
  });

  return row?.callRouting ?? null;
};

/** Sets how the phone routes calls. False when it was already set that way. */
export const setCallRouting = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
  callRouting: CallRouting,
  at: Date,
): Promise<boolean> => {
  const result = await db.device.updateMany({
    where: { id: deviceId, organisationId, callRouting: { not: callRouting } },
    data: { callRouting, callRoutingUpdatedAt: at },
  });

  return result.count === 1;
};

// ─── SIMs ────────────────────────────────────────────────────────────────────

export type SimWrite = {
  readonly slot: number;
  readonly simName: string | null;
  readonly carrierName: string | null;
  readonly phoneNumber: string | null;
  readonly forwardingStatus: SimForwardingStatus;
};

/**
 * Brings the phone's SIM rows in line with the list it reported.
 *
 * A reported slot is created or updated. A stored slot the phone no longer reports is marked
 * removed, never deleted, so its AI hours survive a SIM taken out for a moment. A SIM keeps
 * the time it was first verified for as long as it stays verified.
 */
export const syncSims = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
  sims: readonly SimWrite[],
  at: Date,
  newId: () => string,
): Promise<void> => {
  const stored = await db.deviceSim.findMany({
    where: { organisationId, deviceId },
    select: { id: true, slot: true, forwardingStatus: true, verifiedAt: true, removedAt: true },
  });

  for (const sim of sims) {
    const existing = stored.find((row) => row.slot === sim.slot);
    const verifiedAt =
      sim.forwardingStatus !== 'VERIFIED'
        ? null
        : existing?.forwardingStatus === 'VERIFIED' && existing.verifiedAt !== null
          ? existing.verifiedAt
          : at;
    const fields = {
      simName: sim.simName,
      carrierName: sim.carrierName,
      phoneNumber: sim.phoneNumber,
      forwardingStatus: sim.forwardingStatus,
      verifiedAt,
      removedAt: null,
    };

    if (existing === undefined) {
      await db.deviceSim.create({
        data: { id: newId(), organisationId, deviceId, slot: sim.slot, ...fields },
        select: { id: true },
      });
    } else {
      await db.deviceSim.updateMany({ where: { id: existing.id, organisationId }, data: fields });
    }
  }

  const reported = new Set(sims.map((sim) => sim.slot));
  const gone = stored
    .filter((row) => !reported.has(row.slot) && row.removedAt === null)
    .map((row) => row.id);

  if (gone.length > 0) {
    await db.deviceSim.updateMany({
      where: { id: { in: gone }, organisationId },
      data: { removedAt: at },
    });
  }
};

export type SimRow = {
  readonly id: string;
  readonly slot: number;
  readonly simName: string | null;
  readonly carrierName: string | null;
  readonly phoneNumber: string | null;
  readonly forwardingStatus: SimForwardingStatus;
  readonly verifiedAt: Date | null;
  readonly removedAt: Date | null;
  readonly updatedAt: Date;
};

const SIM_SELECT = {
  id: true,
  slot: true,
  simName: true,
  carrierName: true,
  phoneNumber: true,
  forwardingStatus: true,
  verifiedAt: true,
  removedAt: true,
  updatedAt: true,
} as const;

// ─── Devices, for the dashboard ──────────────────────────────────────────────

export type DeviceRow = {
  readonly id: string;
  readonly label: string;
  readonly manufacturer: string | null;
  readonly model: string | null;
  readonly androidVersion: string | null;
  readonly appVersion: string | null;
  readonly revokedAt: Date | null;
  readonly signedInAt: Date | null;
  readonly lastSeenAt: Date | null;
  readonly createdAt: Date;
  readonly callRouting: CallRouting;
  readonly callRoutingUpdatedAt: Date | null;
  readonly signedInUser: (SigningUser & { readonly fullName: string }) | null;
  readonly sims: readonly SimRow[];
};

const DEVICE_SELECT = {
  id: true,
  label: true,
  manufacturer: true,
  model: true,
  androidVersion: true,
  appVersion: true,
  revokedAt: true,
  signedInAt: true,
  lastSeenAt: true,
  createdAt: true,
  callRouting: true,
  callRoutingUpdatedAt: true,
  signedInUser: { select: { ...SIGNING_USER_SELECT, fullName: true } },
  sims: { select: SIM_SELECT, orderBy: { slot: 'asc' } },
} as const;

/** Newest first, with the id as the tiebreaker so the cursor is total. */
export const listDevices = async (
  db: TenantDb,
  organisationId: string,
  page: { readonly take: number; readonly cursor?: string },
): Promise<readonly DeviceRow[]> =>
  db.device.findMany({
    where: { organisationId },
    select: DEVICE_SELECT,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: page.take,
    ...(page.cursor === undefined ? {} : { cursor: { id: page.cursor }, skip: 1 }),
  });

export const findDevice = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
): Promise<DeviceRow | null> =>
  db.device.findFirst({ where: { id: deviceId, organisationId }, select: DEVICE_SELECT });

// ─── The clinic's AI hours (D-042) ───────────────────────────────────────────

export type ClinicAiHoursRow = {
  readonly id: string;
  readonly name: string | null;
  readonly daysMask: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly enabled: boolean;
  readonly allPhones: boolean;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly createdByUser: { readonly fullName: string } | null;
  readonly updatedByUser: { readonly fullName: string } | null;
  readonly phones: readonly { readonly device: { readonly id: string; readonly label: string } }[];
  readonly removedSims: readonly { readonly deviceSimId: string }[];
};

const CLINIC_AI_HOURS_SELECT = {
  id: true,
  name: true,
  daysMask: true,
  startMinute: true,
  endMinute: true,
  enabled: true,
  allPhones: true,
  version: true,
  phones: {
    select: { device: { select: { id: true, label: true } } },
    orderBy: { createdAt: 'asc' },
  },
  removedSims: { select: { deviceSimId: true } },
  createdAt: true,
  updatedAt: true,
  createdByUser: { select: { fullName: true } },
  updatedByUser: { select: { fullName: true } },
} as const;

/**
 * Every window the clinic has. Bounded: enabled windows may not overlap, so a real week holds
 * a handful, and the cap only guards against a runaway client.
 */
export const CLINIC_AI_HOURS_LIMIT = 200;

export const listClinicAiHours = async (
  db: TenantDb,
  organisationId: string,
): Promise<readonly ClinicAiHoursRow[]> =>
  db.clinicAiHours.findMany({
    where: { organisationId },
    select: CLINIC_AI_HOURS_SELECT,
    orderBy: [{ startMinute: 'asc' }, { id: 'asc' }],
    take: CLINIC_AI_HOURS_LIMIT,
  });

/** The windows one phone follows: every all-phones window, and those naming it. */
export const listClinicAiHoursForPhone = async (
  db: TenantDb,
  organisationId: string,
  deviceId: string,
): Promise<readonly ClinicAiHoursRow[]> =>
  db.clinicAiHours.findMany({
    where: { organisationId, OR: [{ allPhones: true }, { phones: { some: { deviceId } } }] },
    select: CLINIC_AI_HOURS_SELECT,
    orderBy: [{ startMinute: 'asc' }, { id: 'asc' }],
    take: CLINIC_AI_HOURS_LIMIT,
  });

/** How many of these phone ids are phones of this clinic. */
export const countDevices = async (
  db: TenantDb,
  organisationId: string,
  ids: readonly string[],
): Promise<number> => db.device.count({ where: { organisationId, id: { in: [...ids] } } });

export const findClinicAiHours = async (
  db: TenantDb,
  organisationId: string,
  id: string,
): Promise<ClinicAiHoursRow | null> =>
  db.clinicAiHours.findFirst({ where: { id, organisationId }, select: CLINIC_AI_HOURS_SELECT });

export type AiHoursWindowRow = {
  readonly id: string;
  readonly name: string | null;
  readonly daysMask: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly allPhones: boolean;
  readonly phones: readonly { readonly deviceId: string }[];
};

/** The clinic's enabled windows, which a new or changed window must not overlap. */
export const listEnabledClinicAiHours = async (
  db: TenantDb,
  organisationId: string,
): Promise<readonly AiHoursWindowRow[]> =>
  db.clinicAiHours.findMany({
    where: { organisationId, enabled: true },
    select: {
      id: true,
      name: true,
      daysMask: true,
      startMinute: true,
      endMinute: true,
      allPhones: true,
      phones: { select: { deviceId: true } },
    },
    take: CLINIC_AI_HOURS_LIMIT,
  });

export type ClinicAiHoursValues = {
  readonly name: string | null;
  readonly daysMask: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly enabled: boolean;
  readonly allPhones: boolean;
};

export const createClinicAiHours = async (
  db: TenantDb,
  organisationId: string,
  input: ClinicAiHoursValues & { readonly id: string },
  userId: string,
): Promise<void> => {
  await db.clinicAiHours.create({
    data: { ...input, organisationId, createdByUserId: userId, updatedByUserId: userId },
    select: { id: true },
  });
};

/** Replaces the phones a window names. Runs inside the caller's transaction. */
export const replaceClinicAiHoursPhones = async (
  db: TenantDb,
  organisationId: string,
  clinicAiHoursId: string,
  deviceIds: readonly { readonly id: string; readonly deviceId: string }[],
): Promise<void> => {
  await db.clinicAiHoursPhone.deleteMany({ where: { organisationId, clinicAiHoursId } });

  if (deviceIds.length > 0) {
    await db.clinicAiHoursPhone.createMany({
      data: deviceIds.map((row) => ({ ...row, organisationId, clinicAiHoursId })),
    });
  }
};

/** A SIM of this clinic, with the phone it is in, or null for any other SIM. */
export const findClinicSim = async (
  db: TenantDb,
  organisationId: string,
  simId: string,
): Promise<{ readonly id: string; readonly deviceId: string } | null> =>
  db.deviceSim.findFirst({
    where: { id: simId, organisationId },
    select: { id: true, deviceId: true },
  });

/** Stops a window reaching one SIM. False when it was already removed from it. */
export const addSimExclusion = async (
  db: TenantDb,
  organisationId: string,
  row: { readonly id: string; readonly clinicAiHoursId: string; readonly deviceSimId: string },
): Promise<boolean> => {
  const result = await db.clinicAiHoursSimExclusion.createMany({
    data: [{ ...row, organisationId }],
    skipDuplicates: true,
  });

  return result.count === 1;
};

/** Lets a window reach a SIM again. False when it had not been removed from it. */
export const deleteSimExclusion = async (
  db: TenantDb,
  organisationId: string,
  clinicAiHoursId: string,
  deviceSimId: string,
): Promise<boolean> => {
  const result = await db.clinicAiHoursSimExclusion.deleteMany({
    where: { organisationId, clinicAiHoursId, deviceSimId },
  });

  return result.count > 0;
};

/**
 * Forgets the removals for SIMs of phones a window no longer reaches, so choosing such a phone
 * again later gives every SIM in it the hours, as a phone newly chosen would get.
 */
export const pruneSimExclusions = async (
  db: TenantDb,
  organisationId: string,
  clinicAiHoursId: string,
  deviceIds: readonly string[],
): Promise<void> => {
  await db.clinicAiHoursSimExclusion.deleteMany({
    where: { organisationId, clinicAiHoursId, deviceSim: { deviceId: { notIn: [...deviceIds] } } },
  });
};

/**
 * Writes an edit only if the row is still at the version the editor saw, and moves it on by
 * one. Returns whether it was written: false means the row is gone or someone saved first.
 */
export const updateClinicAiHoursAtVersion = async (
  db: TenantDb,
  organisationId: string,
  target: { readonly id: string; readonly version: number },
  values: ClinicAiHoursValues,
  userId: string,
): Promise<boolean> => {
  const result = await db.clinicAiHours.updateMany({
    where: { id: target.id, organisationId, version: target.version },
    data: { ...values, version: { increment: 1 }, updatedByUserId: userId },
  });

  return result.count === 1;
};

/** Deletes a window only at the version the caller saw. Returns whether it was deleted. */
export const deleteClinicAiHoursAtVersion = async (
  db: TenantDb,
  organisationId: string,
  target: { readonly id: string; readonly version: number },
): Promise<boolean> => {
  const result = await db.clinicAiHours.deleteMany({
    where: { id: target.id, organisationId, version: target.version },
  });

  return result.count === 1;
};
