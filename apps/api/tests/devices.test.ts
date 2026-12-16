import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody, problemBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';

/**
 * CallFlow phones (D-034): signing in with the owner's password, the device token and what
 * ends it, the phone's SIMs, the dashboard's view of every phone, and the clinic's AI hours
 * (D-042), set on the dashboard and read by every phone.
 *
 * THE TESTS THAT MATTER MOST ARE THE REFUSALS. A phone that keeps routing calls after its
 * owner is gone, a phone that can still change the hours, a clinic that can reach another
 * clinic's hours, two overlapping windows that both get saved, and an edit that silently
 * overwrites one it never saw are the failures this feature must not have, and each has a test
 * here.
 */

const PASSWORD = 'correct-horse-battery-staple';
const app = createApp({ readiness: () => Promise.resolve() });

const PROBLEM = 'https://clinicai.health/problems';

let clinic: OrganisationGraph;
let other: OrganisationGraph;
/** Its own clinic, so the AI hours tests can clear the clinic's hours without touching others. */
let hoursClinic: OrganisationGraph;

type Person = { readonly id: string; readonly email: string };
const people = new Map<string, Person>();

const person = (key: string): Person => {
  const found = people.get(key);
  if (found === undefined) {
    throw new Error(`no fixture user ${key}`);
  }
  return found;
};

let installCounter = 0;
const newInstallId = (): string => {
  installCounter += 1;
  return `install-${Date.now()}-${String(installCounter)}`;
};

const DEVICE = {
  manufacturer: 'Xiaomi',
  model: 'Redmi Note 12',
  androidVersion: '14',
  appVersion: '1.0.0',
} as const;

const JIO = {
  slot: 2,
  simName: 'Jio True5G',
  carrierName: 'Jio',
  phoneNumber: null,
  forwardingStatus: 'VERIFIED',
} as const;

const VI = {
  slot: 1,
  simName: 'Vi',
  carrierName: 'Vi',
  phoneNumber: '+919812345678',
  forwardingStatus: 'NOT_SET',
} as const;

/** The second SIM with its forwarding tested, so the clinic's AI hours reach it too. */
const VI_TESTED = { ...VI, forwardingStatus: 'VERIFIED' } as const;

type SignedIn = {
  readonly deviceId: string;
  readonly deviceToken: string;
  readonly clinic: { readonly id: string; readonly name: string; readonly timezone: string };
  readonly serverTime: string;
};

/** One clinic window as the phone reads it, once per SIM. */
type AiHours = {
  readonly id: string;
  readonly deviceId: string;
  readonly simId: string;
  readonly simSlot: number;
  readonly name: string | null;
  readonly daysMask: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly enabled: boolean;
  readonly version: number;
  readonly createdFrom: { readonly source: string; readonly userName: string | null };
  readonly updatedFrom: { readonly source: string; readonly userName: string | null };
};

type Sim = {
  readonly id: string;
  readonly slot: number;
  readonly carrierName: string | null;
  readonly phoneNumber: string | null;
  readonly forwardingStatus: string;
  readonly verifiedAt: string | null;
  readonly removed: boolean;
};

type DeviceSummary = {
  readonly id: string;
  readonly label: string;
  readonly model: string | null;
  readonly signedIn: boolean;
  readonly signedInBy: string | null;
  readonly sims: readonly Sim[];
};

type DeviceDetail = DeviceSummary & { readonly timezone: string };

/** One clinic window as the dashboard reads it. */
type ClinicAiHours = {
  readonly id: string;
  readonly name: string | null;
  readonly daysMask: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly enabled: boolean;
  readonly allPhones: boolean;
  readonly phones: readonly { readonly id: string; readonly label: string }[];
  readonly version: number;
  readonly createdBy: string | null;
  readonly updatedBy: string | null;
};

const signIn = (
  email: string,
  overrides: Record<string, unknown> = {},
  password = PASSWORD,
): request.Test =>
  request(app)
    .post('/api/v1/devices/sign-in')
    .send({
      email,
      password,
      installId: newInstallId(),
      device: DEVICE,
      sims: [JIO],
      ...overrides,
    });

/** Signs a phone in as the clinic's owner and returns what the app would store. */
const signedInPhone = async (
  ownerKey = 'owner',
  overrides: Record<string, unknown> = {},
): Promise<SignedIn> => {
  const response = await signIn(person(ownerKey).email, overrides);
  expect(response.status).toBe(201);
  return jsonBody<SignedIn>(response);
};

const userToken = async (key: string): Promise<string> => {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: person(key).email, password: PASSWORD });
  expect(response.status).toBe(200);
  return jsonBody<{ accessToken: string }>(response).accessToken;
};

const createHours = (token: string, body: Record<string, unknown>): request.Test =>
  request(app)
    .post('/api/v1/ai-hours')
    .set('Authorization', `Bearer ${token}`)
    .send({ daysMask: 63, ...body });

const phoneHours = async (deviceToken: string): Promise<{ timezone: string; items: AiHours[] }> =>
  jsonBody<{ timezone: string; items: AiHours[] }>(
    await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', deviceToken)
      .expect(200),
  );

const at = (hours: number, minutes = 0): number => hours * 60 + minutes;

const addUser = async (
  organisationId: string | null,
  key: string,
  role: 'CLINIC_OWNER' | 'CLINIC_MANAGER' | 'STAFF',
  options: { readonly mustChangePassword?: boolean } = {},
): Promise<void> => {
  const passwordHash = await hashPassword(PASSWORD);
  const id = uuidV7();
  const email = `devices.${key}.${Date.now()}@test.invalid`;

  await asPlatform(ownerClient(), (tx) =>
    tx.user.create({
      data: {
        id,
        organisationId,
        email,
        passwordHash,
        fullName: `Devices ${key}`,
        role,
        mustChangePassword: options.mustChangePassword ?? false,
      },
    }),
  );

  people.set(key, { id, email });
};

beforeAll(async () => {
  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'Devices');
    other = await createOrganisationGraph(tx, 'DevicesOther');
    hoursClinic = await createOrganisationGraph(tx, 'DevicesHours');
  });

  await addUser(clinic.organisationId, 'owner', 'CLINIC_OWNER');
  await addUser(clinic.organisationId, 'manager', 'CLINIC_MANAGER');
  await addUser(clinic.organisationId, 'staff', 'STAFF');
  await addUser(clinic.organisationId, 'temporary', 'CLINIC_OWNER', { mustChangePassword: true });
  await addUser(other.organisationId, 'otherOwner', 'CLINIC_OWNER');
  await addUser(hoursClinic.organisationId, 'hoursOwner', 'CLINIC_OWNER');
  await addUser(hoursClinic.organisationId, 'hoursManager', 'CLINIC_MANAGER');
}, 120_000);

afterAll(async () => {
  await disconnectAll();
});

describe('signing a phone in', () => {
  it('signs the owner in and returns a device token and the clinic', async () => {
    const response = await signIn(person('owner').email, { sims: [JIO, VI], label: 'Reception-1' });

    expect(response.status).toBe(201);
    expect(response.headers['cache-control']).toBe('no-store');

    const body = jsonBody<SignedIn>(response);
    expect(body.deviceToken.length).toBeGreaterThan(30);
    expect(body.clinic).toEqual({
      id: clinic.organisationId,
      name: 'Test Clinic Devices',
      timezone: 'Asia/Kolkata',
    });

    const stored = await asPlatform(ownerClient(), (tx) =>
      tx.device.findUniqueOrThrow({
        where: { id: body.deviceId },
        select: {
          label: true,
          tokenHash: true,
          signedInUserId: true,
          sims: {
            select: { slot: true, carrierName: true, verifiedAt: true },
            orderBy: { slot: 'asc' },
          },
        },
      }),
    );

    expect(stored.label).toBe('Reception-1');
    expect(stored.signedInUserId).toBe(person('owner').id);
    // Only the hash is stored.
    expect(stored.tokenHash).not.toContain(body.deviceToken);
    expect(stored.sims.map((sim) => [sim.slot, sim.carrierName])).toEqual([
      [1, 'Vi'],
      [2, 'Jio'],
    ]);
    // Verified SIMs carry when they were verified, and the others do not.
    expect(stored.sims[0]?.verifiedAt).toBeNull();
    expect(stored.sims[1]?.verifiedAt).not.toBeNull();
  });

  it('labels a phone with its model when no label is given', async () => {
    const phone = await signedInPhone();

    const label = await asPlatform(ownerClient(), (tx) =>
      tx.device.findUniqueOrThrow({ where: { id: phone.deviceId }, select: { label: true } }),
    );

    expect(label.label).toBe('Redmi Note 12');
  });

  it('records the sign-in in the audit trail, by id only', async () => {
    const phone = await signedInPhone();

    const rows = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findMany({
        where: { action: 'device.signed_in', entityId: phone.deviceId },
        select: { organisationId: true, metadata: true },
      }),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.organisationId).toBe(clinic.organisationId);
    expect(rows[0]?.metadata).toMatchObject({ signedInUserId: person('owner').id });
  });

  it('gives the same phone its same device back, with a new token that replaces the old', async () => {
    const installId = newInstallId();
    const first = await signedInPhone('owner', { installId });
    const second = await signedInPhone('owner', { installId });

    expect(second.deviceId).toBe(first.deviceId);
    expect(second.deviceToken).not.toBe(first.deviceToken);

    const old = await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', first.deviceToken);
    const current = await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', second.deviceToken);

    expect(old.status).toBe(401);
    expect(current.status).toBe(200);
  });

  it('keeps one clinic’s phone apart from another clinic’s with the same install id', async () => {
    const installId = newInstallId();
    const ours = await signedInPhone('owner', { installId });
    const theirs = await signedInPhone('otherOwner', { installId });

    expect(theirs.deviceId).not.toBe(ours.deviceId);
    expect(theirs.clinic.id).toBe(other.organisationId);
  });

  it('refuses a wrong password like an unknown address, and counts it towards the lockout', async () => {
    const before = await asPlatform(ownerClient(), (tx) =>
      tx.user.findUniqueOrThrow({
        where: { id: person('owner').id },
        select: { failedLoginCount: true },
      }),
    );

    const wrong = await signIn(person('owner').email, {}, 'not-the-password');
    const unknown = await signIn('nobody.at.all@test.invalid');

    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(problemBody(wrong).detail).toBe('Email or password is incorrect.');
    expect(problemBody(unknown).detail).toBe(problemBody(wrong).detail);

    const after = await asPlatform(ownerClient(), (tx) =>
      tx.user.findUniqueOrThrow({
        where: { id: person('owner').id },
        select: { failedLoginCount: true },
      }),
    );
    expect(after.failedLoginCount).toBe(before.failedLoginCount + 1);

    // A correct sign-in clears the count again, as a dashboard login does.
    await signedInPhone();
  });

  it.each(['manager', 'staff'])('refuses a %s with the right password', async (key) => {
    const response = await signIn(person(key).email);

    expect(response.status).toBe(403);
    expect(problemBody(response).type).toBe(`${PROBLEM}/forbidden`);
    expect(problemBody(response).detail).toBe('Only the clinic owner can sign in on this app.');
  });

  it('refuses an owner who still holds a temporary password', async () => {
    const response = await signIn(person('temporary').email);

    expect(response.status).toBe(403);
    expect(problemBody(response).type).toBe(`${PROBLEM}/password-change-required`);
  });

  it.each([
    ['an install id with spaces', { installId: 'not a valid id' }],
    ['an install id too short', { installId: 'short' }],
    ['a slot repeated', { sims: [JIO, { ...JIO, simName: 'Again' }] }],
    ['a slot past four', { sims: [{ ...JIO, slot: 5 }] }],
    ['a phone number that is not E.164', { sims: [{ ...JIO, phoneNumber: '98123 45678' }] }],
    ['an unknown forwarding status', { sims: [{ ...JIO, forwardingStatus: 'DONE' }] }],
    ['no device details', { device: undefined }],
  ])('refuses %s', async (_label, overrides) => {
    const response = await signIn(person('owner').email, overrides);

    expect(response.status).toBe(400);
  });
});

describe('the device token', () => {
  it('is not a user credential, and a user token is not a device credential', async () => {
    const phone = await signedInPhone();
    const token = await userToken('owner');

    const deviceAsUser = await request(app)
      .get('/api/v1/auth/me')
      .set('X-Device-Token', phone.deviceToken)
      .set('Authorization', `Bearer ${phone.deviceToken}`);
    const userAsDevice = await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('Authorization', `Bearer ${token}`);
    const deviceOnDashboard = await request(app)
      .get('/api/v1/devices')
      .set('X-Device-Token', phone.deviceToken);

    expect(deviceAsUser.status).toBe(401);
    expect(userAsDevice.status).toBe(401);
    expect(deviceOnDashboard.status).toBe(401);
  });

  it('stops working when the phone signs itself out', async () => {
    const phone = await signedInPhone();

    const out = await request(app)
      .post('/api/v1/devices/me/sign-out')
      .set('X-Device-Token', phone.deviceToken);
    const after = await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', phone.deviceToken);
    const again = await request(app)
      .post('/api/v1/devices/me/sign-out')
      .set('X-Device-Token', phone.deviceToken);

    expect(out.status).toBe(204);
    expect(after.status).toBe(401);
    expect(again.status).toBe(401);
  });

  it('stops working, and the phone shows signed out, once the owner is deactivated', async () => {
    await addUser(clinic.organisationId, 'leaving', 'CLINIC_OWNER');
    const phone = await signedInPhone('leaving');

    await asPlatform(ownerClient(), (tx) =>
      tx.user.update({ where: { id: person('leaving').id }, data: { status: 'DEACTIVATED' } }),
    );

    // The dashboard already shows it signed out, before the phone calls in.
    const owner = await userToken('owner');
    const before = await request(app)
      .get(`/api/v1/devices/${phone.deviceId}`)
      .set('Authorization', `Bearer ${owner}`);
    expect(jsonBody<DeviceDetail>(before).signedIn).toBe(false);

    const refused = await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', phone.deviceToken);
    expect(refused.status).toBe(401);

    const stored = await asPlatform(ownerClient(), (tx) =>
      tx.device.findUniqueOrThrow({ where: { id: phone.deviceId }, select: { revokedAt: true } }),
    );
    expect(stored.revokedAt).not.toBeNull();
  });

  it('stops working once the owner is given a temporary password', async () => {
    await addUser(clinic.organisationId, 'reset', 'CLINIC_OWNER');
    const phone = await signedInPhone('reset');

    await asPlatform(ownerClient(), (tx) =>
      tx.user.update({ where: { id: person('reset').id }, data: { mustChangePassword: true } }),
    );

    const refused = await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', phone.deviceToken);
    expect(refused.status).toBe(401);
  });

  it('stops working when the clinic is suspended', async () => {
    let suspended: OrganisationGraph | undefined;
    await asPlatform(ownerClient(), async (tx) => {
      suspended = await createOrganisationGraph(tx, 'DevicesSuspended');
    });
    const organisationId = suspended?.organisationId ?? '';
    await addUser(organisationId, 'suspendedOwner', 'CLINIC_OWNER');
    const phone = await signedInPhone('suspendedOwner');

    await asPlatform(ownerClient(), (tx) =>
      tx.organisation.update({ where: { id: organisationId }, data: { status: 'SUSPENDED' } }),
    );

    const refused = await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', phone.deviceToken);
    expect(refused.status).toBe(401);
  });

  it('refuses a missing or made-up token', async () => {
    const missing = await request(app).get('/api/v1/devices/me/ai-hours');
    const madeUp = await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', 'made-up-token-made-up-token-made-up-token');

    expect(missing.status).toBe(401);
    expect(madeUp.status).toBe(401);
  });
});

describe('the phone reporting its state', () => {
  it('updates its details and SIMs, and marks a SIM it no longer reports as removed', async () => {
    const phone = await signedInPhone('owner', { sims: [JIO, VI] });

    const response = await request(app)
      .put('/api/v1/devices/me')
      .set('X-Device-Token', phone.deviceToken)
      .send({
        device: { ...DEVICE, appVersion: '1.0.1' },
        sims: [{ ...JIO, phoneNumber: '+919900011122' }],
      });

    expect(response.status).toBe(200);
    expect(jsonBody<{ deviceId: string; clinic: { timezone: string } }>(response)).toMatchObject({
      deviceId: phone.deviceId,
      clinic: { timezone: 'Asia/Kolkata' },
    });

    const owner = await userToken('owner');
    const detail = jsonBody<DeviceDetail>(
      await request(app)
        .get(`/api/v1/devices/${phone.deviceId}`)
        .set('Authorization', `Bearer ${owner}`),
    );
    const bySlot = new Map(detail.sims.map((sim) => [sim.slot, sim]));

    expect(bySlot.get(2)?.phoneNumber).toBe('+919900011122');
    expect(bySlot.get(2)?.removed).toBe(false);
    expect(bySlot.get(1)?.removed).toBe(true);
  });

  it('keeps when a SIM was first verified while it stays verified, and clears it when not', async () => {
    const phone = await signedInPhone();
    const verifiedAt = async (): Promise<Date | null> =>
      (
        await asPlatform(ownerClient(), (tx) =>
          tx.deviceSim.findFirstOrThrow({
            where: { deviceId: phone.deviceId, slot: 2 },
            select: { verifiedAt: true },
          }),
        )
      ).verifiedAt;

    const first = await verifiedAt();
    await request(app)
      .put('/api/v1/devices/me')
      .set('X-Device-Token', phone.deviceToken)
      .send({ device: DEVICE, sims: [JIO] });
    expect(await verifiedAt()).toEqual(first);

    await request(app)
      .put('/api/v1/devices/me')
      .set('X-Device-Token', phone.deviceToken)
      .send({ device: DEVICE, sims: [{ ...JIO, forwardingStatus: 'SET_NOT_TESTED' }] });
    expect(await verifiedAt()).toBeNull();
  });
});

describe('the clinic’s AI hours', () => {
  let token: string;

  beforeAll(async () => {
    token = await userToken('hoursOwner');
  });

  beforeEach(async () => {
    await asPlatform(ownerClient(), (tx) =>
      tx.clinicAiHours.deleteMany({ where: { organisationId: hoursClinic.organisationId } }),
    );
  });

  it('are sent to every tested SIM of every phone, once per SIM, as set from the dashboard', async () => {
    const twoSims = await signedInPhone('hoursOwner', { sims: [JIO, VI_TESTED] });

    const created = await createHours(token, {
      name: 'Evening',
      daysMask: 127,
      startMinute: at(20),
      endMinute: at(9),
    });

    expect(created.status).toBe(201);
    const window = jsonBody<ClinicAiHours>(created);
    expect(window).toMatchObject({
      name: 'Evening',
      enabled: true,
      allPhones: true,
      phones: [],
      version: 1,
      createdBy: 'Devices hoursOwner',
      updatedBy: 'Devices hoursOwner',
    });

    const seen = await phoneHours(twoSims.deviceToken);
    expect(seen.timezone).toBe('Asia/Kolkata');
    expect(seen.items.map((item) => item.simSlot).sort()).toEqual([1, 2]);
    expect(new Set(seen.items.map((item) => item.id)).size).toBe(2);
    expect(seen.items[0]).toMatchObject({
      deviceId: twoSims.deviceId,
      name: 'Evening',
      daysMask: 127,
      startMinute: at(20),
      endMinute: at(9),
      version: 1,
      createdFrom: { source: 'DASHBOARD', userName: 'Devices hoursOwner' },
      updatedFrom: { source: 'DASHBOARD', userName: 'Devices hoursOwner' },
    });

    // The same window on the same SIM keeps its id from one read to the next.
    expect((await phoneHours(twoSims.deviceToken)).items.map((item) => item.id).sort()).toEqual(
      seen.items.map((item) => item.id).sort(),
    );

    // A phone signed in afterwards follows the same hours with nothing more to do.
    const later = await signedInPhone('hoursOwner');
    expect((await phoneHours(later.deviceToken)).items.map((item) => item.name)).toEqual([
      'Evening',
    ]);
  });

  it('reach only the phones chosen, while hours for all phones reach every phone, new ones too', async () => {
    const reception = await signedInPhone('hoursOwner', { label: 'Reception' });
    const lab = await signedInPhone('hoursOwner', { label: 'Lab' });

    const chosen = await createHours(token, {
      name: 'Reception lunch',
      startMinute: at(13),
      endMinute: at(14),
      allPhones: false,
      phoneIds: [reception.deviceId],
    });
    await createHours(token, { name: 'Night', startMinute: at(20), endMinute: at(8) }).expect(201);

    expect(chosen.status).toBe(201);
    expect(jsonBody<ClinicAiHours>(chosen)).toMatchObject({
      allPhones: false,
      phones: [{ id: reception.deviceId, label: 'Reception' }],
    });

    const names = async (deviceToken: string) =>
      (await phoneHours(deviceToken)).items.map((item) => item.name).sort();
    expect(await names(reception.deviceToken)).toEqual(['Night', 'Reception lunch']);
    expect(await names(lab.deviceToken)).toEqual(['Night']);

    const later = await signedInPhone('hoursOwner');
    expect(await names(later.deviceToken)).toEqual(['Night']);
  });

  const simIdOf = async (deviceId: string, slot: number): Promise<string> =>
    (
      await asPlatform(ownerClient(), (tx) =>
        tx.deviceSim.findFirstOrThrow({ where: { deviceId, slot }, select: { id: true } }),
      )
    ).id;

  const removedSim = (aiHoursId: string, simId: string): string =>
    `/api/v1/ai-hours/${aiHoursId}/removed-sims/${simId}`;

  it('can be removed from one SIM and put back, staying listed and on the other SIM', async () => {
    const phone = await signedInPhone('hoursOwner', { sims: [JIO, VI_TESTED] });
    const window = jsonBody<ClinicAiHours>(
      await createHours(token, { name: 'Evening', startMinute: at(20), endMinute: at(9) }).expect(
        201,
      ),
    );
    const jio = await simIdOf(phone.deviceId, JIO.slot);
    const slots = async () =>
      (await phoneHours(phone.deviceToken)).items.map((item) => item.simSlot).sort();

    const removed = await request(app)
      .put(removedSim(window.id, jio))
      .set('Authorization', `Bearer ${token}`);
    expect(removed.status).toBe(200);
    expect(jsonBody<{ removedSimIds: string[]; version: number }>(removed)).toMatchObject({
      removedSimIds: [jio],
      version: 1,
    });
    expect(await slots()).toEqual([VI.slot]);

    // Still on the dashboard list: removed from a SIM, not deleted.
    const list = jsonBody<{ items: ClinicAiHours[] }>(
      await request(app).get('/api/v1/ai-hours').set('Authorization', `Bearer ${token}`),
    );
    expect(list.items.map((item) => item.id)).toEqual([window.id]);

    // Removing it again changes nothing and records nothing.
    await request(app)
      .put(removedSim(window.id, jio))
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const back = await request(app)
      .delete(removedSim(window.id, jio))
      .set('Authorization', `Bearer ${token}`);
    expect(back.status).toBe(200);
    expect(jsonBody<{ removedSimIds: string[] }>(back).removedSimIds).toEqual([]);
    expect(await slots()).toEqual([VI.slot, JIO.slot].sort());

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findMany({
        where: {
          entityId: window.id,
          action: { in: ['ai_hours.sim_removed', 'ai_hours.sim_restored'] },
        },
        select: { action: true, metadata: true },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(audited).toEqual([
      {
        action: 'ai_hours.sim_removed',
        metadata: { from: 'DASHBOARD', simId: jio, deviceId: phone.deviceId },
      },
      {
        action: 'ai_hours.sim_restored',
        metadata: { from: 'DASHBOARD', simId: jio, deviceId: phone.deviceId },
      },
    ]);
  });

  it('refuses a SIM the hours do not reach, another clinic’s SIM, and the manager', async () => {
    const reception = await signedInPhone('hoursOwner', { label: 'Reception' });
    const lab = await signedInPhone('hoursOwner', { label: 'Lab' });
    const theirs = await signedInPhone('otherOwner');
    const window = jsonBody<ClinicAiHours>(
      await createHours(token, {
        startMinute: at(13),
        endMinute: at(14),
        allPhones: false,
        phoneIds: [reception.deviceId],
      }).expect(201),
    );
    const manager = await userToken('hoursManager');

    const notReached = await request(app)
      .put(removedSim(window.id, await simIdOf(lab.deviceId, JIO.slot)))
      .set('Authorization', `Bearer ${token}`);
    const otherClinic = await request(app)
      .put(removedSim(window.id, await simIdOf(theirs.deviceId, JIO.slot)))
      .set('Authorization', `Bearer ${token}`);
    const byManager = await request(app)
      .put(removedSim(window.id, await simIdOf(reception.deviceId, JIO.slot)))
      .set('Authorization', `Bearer ${manager}`);

    expect(notReached.status).toBe(409);
    expect(otherClinic.status).toBe(404);
    expect(byManager.status).toBe(403);
  });

  it('forgets a SIM’s removal once its phone is no longer chosen', async () => {
    const reception = await signedInPhone('hoursOwner', { label: 'Reception' });
    const lab = await signedInPhone('hoursOwner', { label: 'Lab' });
    const window = jsonBody<ClinicAiHours>(
      await createHours(token, {
        startMinute: at(13),
        endMinute: at(14),
        allPhones: false,
        phoneIds: [reception.deviceId],
      }).expect(201),
    );
    await request(app)
      .put(removedSim(window.id, await simIdOf(reception.deviceId, JIO.slot)))
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const edit = (version: number, phoneIds: string[]) =>
      request(app)
        .patch(`/api/v1/ai-hours/${window.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ version, phoneIds, allPhones: false })
        .expect(200);
    await edit(1, [lab.deviceId]);
    const again = jsonBody<{ removedSimIds: string[] }>(await edit(2, [reception.deviceId]));

    expect(again.removedSimIds).toEqual([]);
    expect((await phoneHours(reception.deviceToken)).items).toHaveLength(1);
  });

  it('lets hours for different phones share time, but not hours that reach a common phone', async () => {
    const one = await signedInPhone('hoursOwner');
    const two = await signedInPhone('hoursOwner');
    const forPhones = (phoneIds: string[]) => ({
      startMinute: at(13),
      endMinute: at(14),
      allPhones: false,
      phoneIds,
    });

    await createHours(token, forPhones([one.deviceId])).expect(201);
    const otherPhone = await createHours(token, forPhones([two.deviceId]));
    const sharedPhone = await createHours(token, forPhones([one.deviceId, two.deviceId]));
    const everyPhone = await createHours(token, { startMinute: at(13), endMinute: at(14) });

    expect(otherPhone.status).toBe(201);
    expect(sharedPhone.status).toBe(409);
    expect(everyPhone.status).toBe(409);
    expect(problemBody(everyPhone).type).toBe(`${PROBLEM}/ai-hours-overlap`);
  });

  it('refuses no phone, phones as well as every phone, and another clinic’s phone', async () => {
    const mine = await signedInPhone('hoursOwner');
    const theirs = await signedInPhone('otherOwner');
    const window = { startMinute: at(9), endMinute: at(10) };

    const none = await createHours(token, { ...window, allPhones: false, phoneIds: [] });
    const both = await createHours(token, {
      ...window,
      allPhones: true,
      phoneIds: [mine.deviceId],
    });
    const foreign = await createHours(token, {
      ...window,
      allPhones: false,
      phoneIds: [mine.deviceId, theirs.deviceId],
    });

    expect(none.status).toBe(400);
    expect(problemBody(none).detail).toBe('Choose at least one phone.');
    expect(both.status).toBe(400);
    expect(foreign.status).toBe(404);
    expect(problemBody(foreign).detail).toBe('One of those phones was not found.');
  });

  it('moves hours from every phone to chosen phones, and records that the phones changed', async () => {
    const reception = await signedInPhone('hoursOwner', { label: 'Reception' });
    const lab = await signedInPhone('hoursOwner', { label: 'Lab' });
    const created = jsonBody<ClinicAiHours>(
      await createHours(token, { startMinute: at(9), endMinute: at(10) }).expect(201),
    );

    const moved = await request(app)
      .patch(`/api/v1/ai-hours/${created.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ version: 1, allPhones: false, phoneIds: [lab.deviceId] });

    expect(moved.status).toBe(200);
    expect(jsonBody<ClinicAiHours>(moved)).toMatchObject({
      version: 2,
      allPhones: false,
      phones: [{ id: lab.deviceId, label: 'Lab' }],
    });
    expect((await phoneHours(reception.deviceToken)).items).toEqual([]);
    expect((await phoneHours(lab.deviceToken)).items).toHaveLength(1);

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { action: 'ai_hours.updated', entityId: created.id },
        select: { metadata: true },
      }),
    );
    expect(audited.metadata).toMatchObject({ changedFields: ['phones'] });

    // And back to every phone, which clears the phones it named.
    const back = await request(app)
      .patch(`/api/v1/ai-hours/${created.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ version: 2, allPhones: true });
    expect(jsonBody<ClinicAiHours>(back)).toMatchObject({ allPhones: true, phones: [] });
    expect((await phoneHours(reception.deviceToken)).items).toHaveLength(1);
  });

  it('are not sent for a SIM no longer in the phone', async () => {
    const phone = await signedInPhone('hoursOwner', { sims: [JIO, VI_TESTED] });
    await createHours(token, { startMinute: at(9), endMinute: at(10) }).expect(201);
    await request(app)
      .put('/api/v1/devices/me')
      .set('X-Device-Token', phone.deviceToken)
      .send({ device: DEVICE, sims: [JIO] })
      .expect(200);

    expect((await phoneHours(phone.deviceToken)).items.map((item) => item.simSlot)).toEqual([2]);
  });

  it('reach only the SIMs with forwarding tested, following each SIM as it is tested or not', async () => {
    const phone = await signedInPhone('hoursOwner', { sims: [JIO, VI] });
    await createHours(token, { startMinute: at(9), endMinute: at(10) }).expect(201);
    const slots = async () =>
      (await phoneHours(phone.deviceToken)).items.map((item) => item.simSlot).sort();
    const report = (sims: readonly Record<string, unknown>[]) =>
      request(app)
        .put('/api/v1/devices/me')
        .set('X-Device-Token', phone.deviceToken)
        .send({ device: DEVICE, sims })
        .expect(200);

    // Forwarding is not set on the second SIM, so only the tested one gets the hours.
    expect(await slots()).toEqual([JIO.slot]);

    await report([JIO, { ...VI, forwardingStatus: 'SET_NOT_TESTED' }]);
    expect(await slots()).toEqual([JIO.slot]);

    await report([JIO, VI_TESTED]);
    expect(await slots()).toEqual([VI.slot, JIO.slot]);

    // Turned off again on the phone: the hours stop reaching that SIM.
    await report([{ ...JIO, forwardingStatus: 'NOT_SET' }, VI_TESTED]);
    expect(await slots()).toEqual([VI.slot]);
  });

  it('lists the clinic’s hours for the dashboard, with the clinic time zone', async () => {
    const window = jsonBody<ClinicAiHours>(
      await createHours(token, { startMinute: at(9), endMinute: at(10) }).expect(201),
    );

    const listed = jsonBody<{ timezone: string; items: ClinicAiHours[] }>(
      await request(app)
        .get('/api/v1/ai-hours')
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
    );

    expect(listed.timezone).toBe('Asia/Kolkata');
    expect(listed.items.map((item) => item.id)).toEqual([window.id]);
  });

  it('refuses hours that overlap others, and allows hours that only touch', async () => {
    await createHours(token, { startMinute: at(15), endMinute: at(18), name: 'Afternoon' }).expect(
      201,
    );

    const overlapping = await createHours(token, { startMinute: at(17), endMinute: at(19) });
    const touching = await createHours(token, { startMinute: at(18), endMinute: at(20) });

    expect(overlapping.status).toBe(409);
    expect(problemBody(overlapping).type).toBe(`${PROBLEM}/ai-hours-overlap`);
    expect(problemBody(overlapping).detail).toBe('These hours overlap "Afternoon".');
    expect(touching.status).toBe(201);
  });

  it('refuses hours past midnight that run into the next day’s hours', async () => {
    // Tuesday 01:00 to 03:00.
    await createHours(token, { daysMask: 2, startMinute: at(1), endMinute: at(3) }).expect(201);

    // Monday 20:00 to Tuesday 02:00.
    const overnight = await createHours(token, {
      daysMask: 1,
      startMinute: at(20),
      endMinute: at(2),
    });

    expect(overnight.status).toBe(409);
  });

  it('lets disabled hours overlap, and refuses enabling them while they would', async () => {
    await createHours(token, { startMinute: at(9), endMinute: at(12) }).expect(201);
    const disabled = await createHours(token, {
      startMinute: at(10),
      endMinute: at(11),
      enabled: false,
    });
    expect(disabled.status).toBe(201);

    const enable = await request(app)
      .patch(`/api/v1/ai-hours/${jsonBody<ClinicAiHours>(disabled).id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ version: 1, enabled: true });

    expect(enable.status).toBe(409);
    expect(problemBody(enable).type).toBe(`${PROBLEM}/ai-hours-overlap`);
  });

  it('refuses a start equal to the end', async () => {
    const response = await createHours(token, { startMinute: at(9), endMinute: at(9) });

    expect(response.status).toBe(400);
  });

  it('edits at the current version, and refuses an edit at a stale one', async () => {
    const created = jsonBody<ClinicAiHours>(
      await createHours(token, { startMinute: at(9), endMinute: at(10) }).expect(201),
    );
    const path = `/api/v1/ai-hours/${created.id}`;

    const edited = await request(app)
      .patch(path)
      .set('Authorization', `Bearer ${token}`)
      .send({ version: 1, endMinute: at(11), name: 'Morning' });
    const stale = await request(app)
      .patch(path)
      .set('Authorization', `Bearer ${token}`)
      .send({ version: 1, endMinute: at(12) });

    expect(edited.status).toBe(200);
    expect(jsonBody<ClinicAiHours>(edited)).toMatchObject({
      version: 2,
      endMinute: at(11),
      name: 'Morning',
    });
    expect(stale.status).toBe(409);
    expect(problemBody(stale).type).toBe(`${PROBLEM}/stale-version`);

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { action: 'ai_hours.updated', entityId: created.id },
        select: { entityType: true, actorUserId: true, metadata: true },
      }),
    );
    expect(audited).toMatchObject({
      entityType: 'clinic_ai_hours',
      actorUserId: person('hoursOwner').id,
      metadata: { from: 'DASHBOARD', changedFields: ['endMinute', 'name'] },
    });
  });

  it('deletes at the current version only, and the phones stop getting the hours', async () => {
    const phone = await signedInPhone('hoursOwner');
    const created = jsonBody<ClinicAiHours>(
      await createHours(token, { startMinute: at(9), endMinute: at(10) }).expect(201),
    );
    const path = `/api/v1/ai-hours/${created.id}`;

    const stale = await request(app)
      .delete(`${path}?version=7`)
      .set('Authorization', `Bearer ${token}`);
    const deleted = await request(app)
      .delete(`${path}?version=1`)
      .set('Authorization', `Bearer ${token}`);
    const again = await request(app)
      .delete(`${path}?version=1`)
      .set('Authorization', `Bearer ${token}`);

    expect(stale.status).toBe(409);
    expect(deleted.status).toBe(204);
    expect(again.status).toBe(404);
    expect((await phoneHours(phone.deviceToken)).items).toEqual([]);
  });

  it('saves exactly one of two overlapping windows sent at the same moment', async () => {
    const results = await Promise.all([
      createHours(token, { startMinute: at(9), endMinute: at(11) }),
      createHours(token, { startMinute: at(10), endMinute: at(12) }),
    ]);

    expect(results.map((response) => response.status).sort()).toEqual([201, 409]);
  });

  it('keeps each clinic’s hours to itself, and answers 404 for another clinic’s', async () => {
    const ours = jsonBody<ClinicAiHours>(
      await createHours(token, { startMinute: at(9), endMinute: at(10) }).expect(201),
    );
    const otherToken = await userToken('otherOwner');
    const theirPhone = await signedInPhone('otherOwner');

    const theirList = jsonBody<{ items: ClinicAiHours[] }>(
      await request(app)
        .get('/api/v1/ai-hours')
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(200),
    );
    const edit = await request(app)
      .patch(`/api/v1/ai-hours/${ours.id}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ version: 1, enabled: false });
    const remove = await request(app)
      .delete(`/api/v1/ai-hours/${ours.id}?version=1`)
      .set('Authorization', `Bearer ${otherToken}`);

    expect(theirList.items.some((item) => item.id === ours.id)).toBe(false);
    expect(edit.status).toBe(404);
    expect(remove.status).toBe(404);
    expect(
      (await phoneHours(theirPhone.deviceToken)).items.some((item) => item.startMinute === at(9)),
    ).toBe(false);
  });

  it('refuses the manager, who may not reach the phones', async () => {
    const managerToken = await userToken('hoursManager');

    const list = await request(app)
      .get('/api/v1/ai-hours')
      .set('Authorization', `Bearer ${managerToken}`);
    const create = await createHours(managerToken, { startMinute: at(9), endMinute: at(10) });

    expect(list.status).toBe(403);
    expect(create.status).toBe(403);
  });

  it('cannot be changed from the phone, which is told where they are set', async () => {
    const phone = await signedInPhone('hoursOwner');
    const id = uuidV7();
    const device = { 'X-Device-Token': phone.deviceToken };

    const responses = [
      await request(app)
        .post('/api/v1/devices/me/ai-hours')
        .set(device)
        .send({ id, simSlot: 2, daysMask: 1, startMinute: at(9), endMinute: at(10) }),
      await request(app)
        .patch(`/api/v1/devices/me/ai-hours/${id}`)
        .set(device)
        .send({ version: 1, enabled: false }),
      await request(app).delete(`/api/v1/devices/me/ai-hours/${id}?version=1`).set(device),
    ];

    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(problemBody(response).detail).toBe('AI hours are set on the clinic dashboard.');
    }

    // A refused token is still told it is signed out first, which is what the app acts on.
    const signedOut = await request(app)
      .post('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', 'not-a-real-token')
      .send({});
    expect(signedOut.status).toBe(401);
  });
});

describe('the dashboard', () => {
  it('lists the clinic’s phones with their SIMs, and none from another clinic', async () => {
    const ours = await signedInPhone('owner', { sims: [JIO, VI] });
    const theirs = await signedInPhone('otherOwner');
    const token = await userToken('owner');

    const response = await request(app)
      .get('/api/v1/devices?limit=100')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    const items = jsonBody<{ items: DeviceSummary[] }>(response).items;
    const listed = items.find((item) => item.id === ours.deviceId);

    expect(listed).toMatchObject({
      signedIn: true,
      signedInBy: 'Devices owner',
      model: 'Redmi Note 12',
    });
    expect(listed?.sims.map((sim) => sim.carrierName)).toEqual(['Vi', 'Jio']);
    expect(items.some((item) => item.id === theirs.deviceId)).toBe(false);
  });

  it('pages through the phones with a cursor', async () => {
    await signedInPhone();
    await signedInPhone();
    const token = await userToken('owner');

    const first = jsonBody<{ items: DeviceSummary[]; nextCursor: string | null }>(
      await request(app).get('/api/v1/devices?limit=1').set('Authorization', `Bearer ${token}`),
    );
    const second = jsonBody<{ items: DeviceSummary[]; nextCursor: string | null }>(
      await request(app)
        .get(`/api/v1/devices?limit=1&cursor=${first.nextCursor ?? ''}`)
        .set('Authorization', `Bearer ${token}`),
    );

    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).not.toBeNull();
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
  });

  it('answers 404 for another clinic’s phone on every route', async () => {
    const theirs = await signedInPhone('otherOwner');
    const token = await userToken('owner');
    const auth = { Authorization: `Bearer ${token}` };
    const base = `/api/v1/devices/${theirs.deviceId}`;

    const statuses = [
      (await request(app).get(base).set(auth)).status,
      (await request(app).post(`${base}/sign-out`).set(auth)).status,
      (await request(app).put(`${base}/call-routing`).set(auth).send({ callRouting: 'ALWAYS_AI' }))
        .status,
    ];

    expect(statuses).toEqual([404, 404, 404]);

    // And the phone is untouched.
    const still = await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', theirs.deviceToken);
    expect(still.status).toBe(200);
  });

  it('refuses the manager and staff', async () => {
    for (const key of ['manager', 'staff']) {
      const token = await userToken(key);
      const response = await request(app)
        .get('/api/v1/devices')
        .set('Authorization', `Bearer ${token}`);

      expect(response.status).toBe(403);
    }
  });

  it('signs a phone out, after which its token stops working', async () => {
    const phone = await signedInPhone();
    const token = await userToken('owner');

    const out = await request(app)
      .post(`/api/v1/devices/${phone.deviceId}/sign-out`)
      .set('Authorization', `Bearer ${token}`);
    const refused = await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', phone.deviceToken);
    const detail = jsonBody<DeviceDetail>(
      await request(app)
        .get(`/api/v1/devices/${phone.deviceId}`)
        .set('Authorization', `Bearer ${token}`),
    );

    expect(out.status).toBe(204);
    expect(refused.status).toBe(401);
    expect(detail.signedIn).toBe(false);

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { action: 'device.signed_out', entityId: phone.deviceId },
        select: { actorUserId: true, metadata: true },
      }),
    );
    expect(audited).toMatchObject({
      actorUserId: person('owner').id,
      metadata: { from: 'DASHBOARD' },
    });
  });

  it('sets how a phone routes calls, which the phone reads and follows', async () => {
    const phone = await signedInPhone();
    const token = await userToken('owner');
    const routing = (value: string): request.Test =>
      request(app)
        .put(`/api/v1/devices/${phone.deviceId}/call-routing`)
        .set('Authorization', `Bearer ${token}`)
        .send({ callRouting: value });
    const phoneRouting = async (): Promise<string> =>
      jsonBody<{ callRouting: string }>(
        await request(app)
          .get('/api/v1/devices/me/ai-hours')
          .set('X-Device-Token', phone.deviceToken)
          .expect(200),
      ).callRouting;

    // A new phone follows the AI hours until the owner says otherwise.
    expect(await phoneRouting()).toBe('AI_HOURS');

    const set = await routing('ALWAYS_AI');
    expect(set.status).toBe(200);
    expect(jsonBody<DeviceDetail>(set)).toMatchObject({ callRouting: 'ALWAYS_AI' });
    expect(jsonBody<{ callRoutingUpdatedAt: string | null }>(set).callRoutingUpdatedAt).not.toBe(
      null,
    );
    expect(await phoneRouting()).toBe('ALWAYS_AI');

    await routing('RECEPTION').expect(200);
    const state = await request(app)
      .put('/api/v1/devices/me')
      .set('X-Device-Token', phone.deviceToken)
      .send({ device: DEVICE, sims: [JIO] });
    expect(state.status).toBe(200);
    expect(jsonBody<{ callRouting: string }>(state).callRouting).toBe('RECEPTION');

    // The same value again changes nothing and records nothing.
    await routing('RECEPTION').expect(200);
    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findMany({
        where: { action: 'device.call_routing_changed', entityId: phone.deviceId },
        select: { actorUserId: true, metadata: true },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(audited).toEqual([
      { actorUserId: person('owner').id, metadata: { from: 'AI_HOURS', to: 'ALWAYS_AI' } },
      { actorUserId: person('owner').id, metadata: { from: 'ALWAYS_AI', to: 'RECEPTION' } },
    ]);
  });

  it('refuses an unknown routing, the manager, and the phone itself', async () => {
    const phone = await signedInPhone();
    const owner = await userToken('owner');
    const manager = await userToken('manager');
    const path = `/api/v1/devices/${phone.deviceId}/call-routing`;

    const unknown = await request(app)
      .put(path)
      .set('Authorization', `Bearer ${owner}`)
      .send({ callRouting: 'SOMETIMES' });
    const byManager = await request(app)
      .put(path)
      .set('Authorization', `Bearer ${manager}`)
      .send({ callRouting: 'ALWAYS_AI' });
    const byPhone = await request(app)
      .put(path)
      .set('X-Device-Token', phone.deviceToken)
      .send({ callRouting: 'ALWAYS_AI' });

    expect(unknown.status).toBe(400);
    expect(byManager.status).toBe(403);
    expect(byPhone.status).toBe(401);
  });

  it('gives a phone signed in again its same record, which follows the clinic’s hours', async () => {
    const installId = newInstallId();
    const phone = await signedInPhone('owner', { installId });
    await request(app)
      .post('/api/v1/devices/me/sign-out')
      .set('X-Device-Token', phone.deviceToken)
      .expect(204);

    const back = await signedInPhone('owner', { installId });

    expect(back.deviceId).toBe(phone.deviceId);
    expect((await phoneHours(back.deviceToken)).timezone).toBe('Asia/Kolkata');
  });
});
