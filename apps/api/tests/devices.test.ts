import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody, problemBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';

/**
 * CallFlow phones (D-034): signing in with the owner's password, the device token and what
 * ends it, the phone's SIMs, AI hours from the phone and from the dashboard, and the
 * dashboard's view of every phone.
 *
 * THE TESTS THAT MATTER MOST ARE THE REFUSALS. A phone that keeps routing calls after its
 * owner is gone, a phone that can reach another phone's hours, two overlapping windows that
 * both get saved, and an edit that silently overwrites one it never saw are the failures this
 * feature must not have, and each has a test here.
 */

const PASSWORD = 'correct-horse-battery-staple';
const app = createApp({ readiness: () => Promise.resolve() });

const PROBLEM = 'https://clinicai.health/problems';

let clinic: OrganisationGraph;
let other: OrganisationGraph;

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

type SignedIn = {
  readonly deviceId: string;
  readonly deviceToken: string;
  readonly clinic: { readonly id: string; readonly name: string; readonly timezone: string };
  readonly serverTime: string;
};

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
  readonly aiHoursCount: number;
};

type DeviceDetail = DeviceSummary & {
  readonly timezone: string;
  readonly aiHours: readonly AiHours[];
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
    .post('/api/v1/devices/me/ai-hours')
    .set('X-Device-Token', token)
    .send({ id: uuidV7(), simSlot: 2, daysMask: 63, ...body });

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
  });

  await addUser(clinic.organisationId, 'owner', 'CLINIC_OWNER');
  await addUser(clinic.organisationId, 'manager', 'CLINIC_MANAGER');
  await addUser(clinic.organisationId, 'staff', 'STAFF');
  await addUser(clinic.organisationId, 'temporary', 'CLINIC_OWNER', { mustChangePassword: true });
  await addUser(other.organisationId, 'otherOwner', 'CLINIC_OWNER');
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

describe('AI hours from the phone', () => {
  it('creates hours, and a resend of the same id returns the row it already made', async () => {
    const phone = await signedInPhone();
    const id = uuidV7();
    const body = {
      id,
      simSlot: 2,
      name: 'Afternoon break',
      daysMask: 63,
      startMinute: at(15),
      endMinute: at(18),
    };

    const created = await request(app)
      .post('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', phone.deviceToken)
      .send(body);
    const resent = await request(app)
      .post('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', phone.deviceToken)
      .send(body);

    expect(created.status).toBe(201);
    expect(resent.status).toBe(200);
    expect(jsonBody<AiHours>(resent)).toEqual(jsonBody<AiHours>(created));
    expect(jsonBody<AiHours>(created)).toMatchObject({
      id,
      deviceId: phone.deviceId,
      simSlot: 2,
      name: 'Afternoon break',
      enabled: true,
      version: 1,
      createdFrom: { source: 'DEVICE', userName: null },
      updatedFrom: { source: 'DEVICE', userName: null },
    });

    const list = await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', phone.deviceToken);
    const listed = jsonBody<{ timezone: string; items: AiHours[] }>(list);
    expect(listed.timezone).toBe('Asia/Kolkata');
    expect(listed.items.map((item) => item.id)).toEqual([id]);
  });

  it('refuses hours that overlap others on the same SIM, and allows hours that only touch', async () => {
    const phone = await signedInPhone('owner', {
      sims: [JIO, { ...VI, forwardingStatus: 'VERIFIED' }],
    });
    await createHours(phone.deviceToken, {
      startMinute: at(15),
      endMinute: at(18),
      name: 'Afternoon',
    }).expect(201);

    const overlapping = await createHours(phone.deviceToken, {
      startMinute: at(17),
      endMinute: at(19),
    });
    const touching = await createHours(phone.deviceToken, {
      startMinute: at(18),
      endMinute: at(20),
    });
    const otherSim = await createHours(phone.deviceToken, {
      simSlot: 1,
      startMinute: at(17),
      endMinute: at(19),
    });

    expect(overlapping.status).toBe(409);
    expect(problemBody(overlapping).type).toBe(`${PROBLEM}/ai-hours-overlap`);
    expect(problemBody(overlapping).detail).toBe('These hours overlap "Afternoon" on this SIM.');
    expect(touching.status).toBe(201);
    expect(otherSim.status).toBe(201);
  });

  it('refuses hours past midnight that run into the next day’s hours', async () => {
    const phone = await signedInPhone();
    // Tuesday 01:00 to 03:00.
    await createHours(phone.deviceToken, {
      daysMask: 2,
      startMinute: at(1),
      endMinute: at(3),
    }).expect(201);

    // Monday 20:00 to Tuesday 02:00.
    const overnight = await createHours(phone.deviceToken, {
      daysMask: 1,
      startMinute: at(20),
      endMinute: at(2),
    });

    expect(overnight.status).toBe(409);
  });

  it('lets disabled hours overlap, and refuses enabling them while they would', async () => {
    const phone = await signedInPhone();
    await createHours(phone.deviceToken, { startMinute: at(9), endMinute: at(12) }).expect(201);
    const disabled = await createHours(phone.deviceToken, {
      startMinute: at(10),
      endMinute: at(11),
      enabled: false,
    });
    expect(disabled.status).toBe(201);

    const enable = await request(app)
      .patch(`/api/v1/devices/me/ai-hours/${jsonBody<AiHours>(disabled).id}`)
      .set('X-Device-Token', phone.deviceToken)
      .send({ version: 1, enabled: true });

    expect(enable.status).toBe(409);
    expect(problemBody(enable).type).toBe(`${PROBLEM}/ai-hours-overlap`);
  });

  it('refuses a start equal to the end', async () => {
    const phone = await signedInPhone();
    const response = await createHours(phone.deviceToken, { startMinute: at(9), endMinute: at(9) });

    expect(response.status).toBe(400);
  });

  it('refuses a SIM slot the phone does not have, and a SIM no longer in the phone', async () => {
    const phone = await signedInPhone('owner', { sims: [JIO, VI] });
    await request(app)
      .put('/api/v1/devices/me')
      .set('X-Device-Token', phone.deviceToken)
      .send({ device: DEVICE, sims: [JIO] });

    const missing = await createHours(phone.deviceToken, {
      simSlot: 3,
      startMinute: at(9),
      endMinute: at(10),
    });
    const removed = await createHours(phone.deviceToken, {
      simSlot: 1,
      startMinute: at(9),
      endMinute: at(10),
    });

    expect(missing.status).toBe(404);
    expect(removed.status).toBe(409);
  });

  it('edits at the current version, and refuses an edit at a stale one', async () => {
    const phone = await signedInPhone();
    const created = jsonBody<AiHours>(
      await createHours(phone.deviceToken, { startMinute: at(9), endMinute: at(10) }).expect(201),
    );
    const path = `/api/v1/devices/me/ai-hours/${created.id}`;

    const edited = await request(app)
      .patch(path)
      .set('X-Device-Token', phone.deviceToken)
      .send({ version: 1, endMinute: at(11), name: 'Morning' });
    const stale = await request(app)
      .patch(path)
      .set('X-Device-Token', phone.deviceToken)
      .send({ version: 1, endMinute: at(12) });

    expect(edited.status).toBe(200);
    expect(jsonBody<AiHours>(edited)).toMatchObject({
      version: 2,
      endMinute: at(11),
      name: 'Morning',
    });
    expect(stale.status).toBe(409);
    expect(problemBody(stale).type).toBe(`${PROBLEM}/stale-version`);

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { action: 'ai_hours.updated', entityId: created.id },
        select: { metadata: true },
      }),
    );
    expect(audited.metadata).toMatchObject({
      from: 'DEVICE',
      changedFields: ['endMinute', 'name'],
    });
  });

  it('deletes at the current version only', async () => {
    const phone = await signedInPhone();
    const created = jsonBody<AiHours>(
      await createHours(phone.deviceToken, { startMinute: at(9), endMinute: at(10) }).expect(201),
    );
    const path = `/api/v1/devices/me/ai-hours/${created.id}`;

    const stale = await request(app)
      .delete(`${path}?version=7`)
      .set('X-Device-Token', phone.deviceToken);
    const deleted = await request(app)
      .delete(`${path}?version=1`)
      .set('X-Device-Token', phone.deviceToken);
    const again = await request(app)
      .delete(`${path}?version=1`)
      .set('X-Device-Token', phone.deviceToken);

    expect(stale.status).toBe(409);
    expect(deleted.status).toBe(204);
    expect(again.status).toBe(404);
  });

  it('never lets one phone reach another phone’s hours', async () => {
    const mine = await signedInPhone();
    const theirs = await signedInPhone();
    const theirHours = jsonBody<AiHours>(
      await createHours(theirs.deviceToken, { startMinute: at(9), endMinute: at(10) }).expect(201),
    );

    const edit = await request(app)
      .patch(`/api/v1/devices/me/ai-hours/${theirHours.id}`)
      .set('X-Device-Token', mine.deviceToken)
      .send({ version: 1, enabled: false });
    const remove = await request(app)
      .delete(`/api/v1/devices/me/ai-hours/${theirHours.id}?version=1`)
      .set('X-Device-Token', mine.deviceToken);
    const reuseId = await createHours(mine.deviceToken, {
      id: theirHours.id,
      startMinute: at(9),
      endMinute: at(10),
    });
    const list = await request(app)
      .get('/api/v1/devices/me/ai-hours')
      .set('X-Device-Token', mine.deviceToken);

    expect(edit.status).toBe(404);
    expect(remove.status).toBe(404);
    expect(reuseId.status).toBe(409);
    expect(jsonBody<{ items: AiHours[] }>(list).items).toEqual([]);
  });

  it('saves exactly one of two overlapping windows sent at the same moment', async () => {
    const phone = await signedInPhone();

    const results = await Promise.all([
      createHours(phone.deviceToken, { startMinute: at(9), endMinute: at(11) }),
      createHours(phone.deviceToken, { startMinute: at(10), endMinute: at(12) }),
    ]);

    expect(results.map((response) => response.status).sort()).toEqual([201, 409]);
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

  it('adds hours to a SIM, which the phone then sees as set from the dashboard', async () => {
    const phone = await signedInPhone();
    const token = await userToken('owner');
    const detail = jsonBody<DeviceDetail>(
      await request(app)
        .get(`/api/v1/devices/${phone.deviceId}`)
        .set('Authorization', `Bearer ${token}`),
    );
    const simId = detail.sims[0]?.id ?? '';

    const created = await request(app)
      .post(`/api/v1/devices/${phone.deviceId}/ai-hours`)
      .set('Authorization', `Bearer ${token}`)
      .send({ simId, daysMask: 96, startMinute: at(13), endMinute: at(14), name: 'Weekend lunch' });

    expect(created.status).toBe(201);
    expect(jsonBody<AiHours>(created)).toMatchObject({
      simSlot: 2,
      createdFrom: { source: 'DASHBOARD', userName: 'Devices owner' },
    });

    const seen = jsonBody<{ items: AiHours[] }>(
      await request(app)
        .get('/api/v1/devices/me/ai-hours')
        .set('X-Device-Token', phone.deviceToken),
    );
    expect(seen.items.map((item) => item.name)).toEqual(['Weekend lunch']);

    // The phone edits it, and the row now says it was last changed on the phone.
    const edited = await request(app)
      .patch(`/api/v1/devices/me/ai-hours/${jsonBody<AiHours>(created).id}`)
      .set('X-Device-Token', phone.deviceToken)
      .send({ version: 1, endMinute: at(15) });
    expect(jsonBody<AiHours>(edited)).toMatchObject({
      createdFrom: { source: 'DASHBOARD', userName: 'Devices owner' },
      updatedFrom: { source: 'DEVICE', userName: null },
    });

    // And the dashboard's copy at version 1 is now stale.
    const stale = await request(app)
      .patch(`/api/v1/devices/${phone.deviceId}/ai-hours/${jsonBody<AiHours>(created).id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ version: 1, enabled: false });
    expect(stale.status).toBe(409);

    const deleted = await request(app)
      .delete(
        `/api/v1/devices/${phone.deviceId}/ai-hours/${jsonBody<AiHours>(created).id}?version=2`,
      )
      .set('Authorization', `Bearer ${token}`);
    expect(deleted.status).toBe(204);
  });

  it('refuses a SIM of another phone', async () => {
    const phone = await signedInPhone();
    const another = await signedInPhone();
    const token = await userToken('owner');
    const anotherSim = jsonBody<DeviceDetail>(
      await request(app)
        .get(`/api/v1/devices/${another.deviceId}`)
        .set('Authorization', `Bearer ${token}`),
    ).sims[0]?.id;

    const response = await request(app)
      .post(`/api/v1/devices/${phone.deviceId}/ai-hours`)
      .set('Authorization', `Bearer ${token}`)
      .send({ simId: anotherSim, daysMask: 1, startMinute: at(9), endMinute: at(10) });

    expect(response.status).toBe(404);
  });

  it('answers 404 for another clinic’s phone on every route', async () => {
    const theirs = await signedInPhone('otherOwner');
    const theirHours = jsonBody<AiHours>(
      await createHours(theirs.deviceToken, { startMinute: at(9), endMinute: at(10) }).expect(201),
    );
    const token = await userToken('owner');
    const auth = { Authorization: `Bearer ${token}` };
    const base = `/api/v1/devices/${theirs.deviceId}`;

    const statuses = [
      (await request(app).get(base).set(auth)).status,
      (await request(app).post(`${base}/sign-out`).set(auth)).status,
      (
        await request(app)
          .post(`${base}/ai-hours`)
          .set(auth)
          .send({ simId: theirHours.simId, daysMask: 1, startMinute: at(11), endMinute: at(12) })
      ).status,
      (
        await request(app)
          .patch(`${base}/ai-hours/${theirHours.id}`)
          .set(auth)
          .send({ version: 1, enabled: false })
      ).status,
      (await request(app).delete(`${base}/ai-hours/${theirHours.id}?version=1`).set(auth)).status,
    ];

    expect(statuses).toEqual([404, 404, 404, 404, 404]);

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

  it('keeps a signed-out phone’s hours, which come back when it signs in again', async () => {
    const installId = newInstallId();
    const phone = await signedInPhone('owner', { installId });
    await createHours(phone.deviceToken, { startMinute: at(9), endMinute: at(10) }).expect(201);
    await request(app)
      .post('/api/v1/devices/me/sign-out')
      .set('X-Device-Token', phone.deviceToken)
      .expect(204);

    const back = await signedInPhone('owner', { installId });
    const list = jsonBody<{ items: AiHours[] }>(
      await request(app).get('/api/v1/devices/me/ai-hours').set('X-Device-Token', back.deviceToken),
    );

    expect(back.deviceId).toBe(phone.deviceId);
    expect(list.items).toHaveLength(1);
  });
});
