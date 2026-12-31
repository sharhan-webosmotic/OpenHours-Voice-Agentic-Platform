import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { EVERY_GRANT, READ_ONLY_GRANTS, type AdminGrants, type TeamRole } from '@clinicai/shared';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { config } from '../src/config.js';
import type { Mailer, OutgoingEmail } from '../src/email/mailer.js';
import { jsonBody, problemBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { SARVAM_MAPPING_BODY, uniquePhone, uniqueSuffix } from './support/clinic-bodies.js';

/**
 * The ClinicAI team, and what each internal admin may do (D-050).
 *
 * That each route asks for its own section is proved for all of them in
 * `declared-permissions-are-enforced.test.ts`. Here: who may run the team, how fast a change
 * applies, what a person who was not given a section is told, and the routes with two answers.
 */

/** Keeps what it is given and sends nothing, so a test can read the password as the person would. */
const mailbox = vi.hoisted(() => ({
  configured: true,
  refuses: '',
  sent: [] as OutgoingEmail[],
}));

vi.mock('../src/email/mailer.js', () => ({
  createMailer: (): Mailer => ({
    get configured() {
      return mailbox.configured;
    },
    send: (email) => {
      if (mailbox.refuses !== '' && email.to[0]?.startsWith(mailbox.refuses) === true) {
        return Promise.reject(new Error('refused'));
      }
      mailbox.sent.push(email);
      return Promise.resolve();
    },
  }),
}));

beforeEach(() => {
  Object.assign(mailbox, { configured: true, refuses: '', sent: [] });
});

/**
 * The password out of the email to this person. The only other one is the super admin's
 * confirmation, which has to be without it.
 */
const emailedPassword = (email: string): string => {
  expect(mailbox.sent.map(({ to }) => to)).toEqual([[email], [superAdmin.email]]);
  const [invitation, confirmation] = mailbox.sent;
  const password = /Temporary password: (\S+)/.exec(invitation?.text ?? '')?.[1] ?? '';

  expect(password).not.toBe('');
  expect(confirmation?.text).toContain(email);
  expect(JSON.stringify(confirmation)).not.toContain(password);
  return password;
};

const PASSWORD = 'correct-horse-battery-staple';
const NEW_PASSWORD = 'a-password-of-my-own-choosing';
const TEAM = '/api/v1/platform/team';
const app = createApp({ readiness: () => Promise.resolve() });

type Person = { readonly id: string; readonly email: string };
type Member = {
  readonly userId: string;
  readonly fullName: string;
  readonly role: TeamRole;
  readonly grants: AdminGrants;
  readonly active: boolean;
  readonly lastSignInAt: string | null;
};
type Handover = {
  readonly userId: string;
  readonly email: string;
  readonly delivery: string;
  readonly temporaryPassword: string | null;
};

let passwordHash: string;
let superAdmin: Person;
let superToken: string;
let clinic: OrganisationGraph;

const person = async (role: TeamRole, grants?: AdminGrants): Promise<Person> => {
  const id = uuidV7();
  const email = `team.${role.toLowerCase()}.${uniqueSuffix()}@test.invalid`;
  await asPlatform(ownerClient(), (tx) =>
    tx.user.create({
      data: {
        id,
        organisationId: null,
        email,
        passwordHash,
        fullName: `Team ${role}`,
        role,
        status: 'ACTIVE',
        ...(grants === undefined ? {} : { adminGrants: { ...grants } }),
      },
    }),
  );
  return { id, email };
};

const signIn = (email: string, password = PASSWORD) =>
  request(app).post('/api/v1/auth/login').send({ email, password });

const tokenOf = async (email: string, password = PASSWORD): Promise<string> => {
  const response = await signIn(email, password);
  expect(response.status).toBe(200);
  return jsonBody<{ accessToken: string }>(response).accessToken;
};

const as = (token: string) => {
  const send = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, body?: object) =>
    request(app)[method](path).set('Authorization', `Bearer ${token}`).send(body);
  return {
    get: (path: string) => send('get', path),
    post: (path: string, body?: object) => send('post', path, body),
    patch: (path: string, body: object) => send('patch', path, body),
    put: (path: string, body: object) => send('put', path, body),
    delete: (path: string) => send('delete', path),
  };
};

/** An internal admin with these sections, signed in. */
const internalWith = async (grants: AdminGrants) => {
  const { id, email } = await person('INTERNAL_ADMIN', grants);
  return { id, email, api: as(await tokenOf(email)) };
};

const auditOf = (entityId: string) =>
  asPlatform(ownerClient(), (tx) =>
    tx.auditLog.findMany({
      where: { entityId, action: { startsWith: 'platform_user.' } },
      orderBy: { createdAt: 'asc' },
      select: { action: true, actorUserId: true, organisationId: true, metadata: true },
    }),
  );

const clinicPath = (rest = ''): string => `/api/v1/organisations/${clinic.organisationId}${rest}`;

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
  superAdmin = await person('SUPER_ADMIN');
  superToken = await tokenOf(superAdmin.email);
  clinic = await asPlatform(ownerClient(), (tx) => createOrganisationGraph(tx, 'Team'));
}, 180_000);

afterAll(async () => {
  await disconnectAll();
});

describe('the team list', () => {
  it('shows the platform team with what each may do, and no clinic login', async () => {
    const internal = await person('INTERNAL_ADMIN', READ_ONLY_GRANTS);
    const response = await as(superToken).get(TEAM);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const { items } = jsonBody<{ items: Member[] }>(response);
    expect(items.find(({ userId }) => userId === internal.id)).toMatchObject({
      role: 'INTERNAL_ADMIN',
      grants: READ_ONLY_GRANTS,
      active: true,
      lastSignInAt: null,
    });
    expect(items.find(({ userId }) => userId === superAdmin.id)?.grants).toEqual({});
    expect(items.map(({ userId }) => userId)).not.toContain(clinic.ids.users);
    expect(JSON.stringify(items)).not.toContain('argon2');
  });

  it('is refused to an internal admin who was given everything', async () => {
    const { api } = await internalWith(EVERY_GRANT);

    expect((await api.get(TEAM)).status).toBe(403);
  });
});

describe('adding a person', () => {
  it('emails a password, which has to be replaced, and gives only what was ticked', async () => {
    const email = `team.new.${uniqueSuffix()}@test.invalid`;
    const grants = { clinics: ['read'], hours: ['read', 'update'] };
    const added = await as(superToken).post(TEAM, {
      fullName: 'New Person',
      email,
      role: 'INTERNAL_ADMIN',
      grants,
    });

    expect(added.status).toBe(201);
    expect(added.headers['cache-control']).toBe('no-store');
    const { userId, delivery, temporaryPassword: returned } = jsonBody<Handover>(added);
    const temporaryPassword = emailedPassword(email);
    // The invitation and the confirmation, under the team's name and not the weekly report's.
    expect(mailbox.sent.map(({ fromName }) => fromName)).toEqual([
      config.TEAM_EMAIL_FROM_NAME,
      config.TEAM_EMAIL_FROM_NAME,
    ]);
    // Emailed, so not even the super admin who added them sees it.
    expect({ delivery, returned }).toEqual({ delivery: 'EMAILED', returned: null });
    expect(JSON.stringify(added.body)).not.toContain(temporaryPassword);

    const held = as(await tokenOf(email, temporaryPassword));
    expect((await held.get('/api/v1/organisations')).status).toBe(403);
    expect(
      (
        await held.post('/api/v1/auth/change-password', {
          currentPassword: temporaryPassword,
          newPassword: NEW_PASSWORD,
        })
      ).status,
    ).toBeLessThan(300);

    const api = as(await tokenOf(email, NEW_PASSWORD));
    const mine = await api.get('/api/v1/platform/me/permissions');
    expect(jsonBody<{ grants: AdminGrants }>(mine).grants).toEqual(grants);
    expect((await api.get('/api/v1/organisations')).status).toBe(200);
    expect((await api.get(clinicPath('/users'))).status).toBe(403);

    const [row] = await auditOf(userId);
    expect(row).toMatchObject({
      action: 'platform_user.created',
      actorUserId: superAdmin.id,
      organisationId: null,
      metadata: {
        role: 'INTERNAL_ADMIN',
        sections: ['clinics:read', 'hours:read', 'hours:update'],
      },
    });
    expect(JSON.stringify(row)).not.toContain(email);
    expect(JSON.stringify(row)).not.toContain(temporaryPassword);
  });

  it.each([
    ['NOT_CONFIGURED', { configured: false }],
    ['FAILED', { refuses: 'team.new.' }],
  ])(
    'still adds them when the email is %s, and hands the password back',
    async (delivery, state) => {
      Object.assign(mailbox, state);
      const email = `team.new.${uniqueSuffix()}@test.invalid`;
      const added = await as(superToken).post(TEAM, {
        fullName: 'New Person',
        email,
        role: 'INTERNAL_ADMIN',
        grants: {},
      });

      expect(added.status).toBe(201);
      const handover = jsonBody<Handover>(added);
      expect(handover.delivery).toBe(delivery);
      expect((await signIn(email, handover.temporaryPassword ?? '')).status).toBe(200);
      // A refused address is not a way to add somebody without the super admin hearing of it.
      expect(mailbox.sent.map(({ to }) => to)).toEqual(
        delivery === 'FAILED' ? [[superAdmin.email]] : [],
      );
    },
  );

  it('refuses an email that already signs in somewhere', async () => {
    const response = await as(superToken).post(TEAM, {
      fullName: 'Twice',
      email: superAdmin.email.toUpperCase(),
      role: 'INTERNAL_ADMIN',
      grants: {},
    });

    expect(response.status).toBe(409);
  });

  it.each([
    [{ role: 'CLINIC_OWNER', grants: {} }, 'a clinic role'],
    [{ role: 'INTERNAL_ADMIN', grants: { team: ['read'] } }, 'the team page'],
    [{ role: 'INTERNAL_ADMIN', grants: { hours: ['update'] } }, 'a change without read'],
  ])('refuses %j: %s', async (access, _why) => {
    const response = await as(superToken).post(TEAM, {
      fullName: 'Nobody',
      email: `team.bad.${uniqueSuffix()}@test.invalid`,
      ...access,
    });

    expect(response.status).toBe(400);
  });
});

describe('changing what a person may do', () => {
  it('applies to the next request of a session that is already open', async () => {
    const { id, api } = await internalWith({ clinics: ['read'] });
    expect((await api.get(clinicPath('/users'))).status).toBe(403);

    const change = { grants: { clinics: ['read'], people: ['read'] } };
    expect((await as(superToken).patch(`${TEAM}/${id}`, change)).status).toBe(204);
    expect((await api.get(clinicPath('/users'))).status).toBe(200);

    expect((await as(superToken).patch(`${TEAM}/${id}`, { grants: {} })).status).toBe(204);
    expect((await api.get(clinicPath('/users'))).status).toBe(403);
  });

  it('ends a session at once when access is removed, and gives back the same sections', async () => {
    const { id, email, api } = await internalWith({ clinics: ['read'] });

    expect((await as(superToken).patch(`${TEAM}/${id}`, { active: false })).status).toBe(204);
    expect((await api.get('/api/v1/organisations')).status).toBe(401);
    expect((await signIn(email)).status).toBe(401);

    expect((await as(superToken).patch(`${TEAM}/${id}`, { active: true })).status).toBe(204);
    const again = as(await tokenOf(email));
    expect((await again.get('/api/v1/organisations')).status).toBe(200);
    expect((await again.get('/api/v1/patients')).status).toBe(403);
  });

  it('ends a session when the role changes, and leaves no sections behind', async () => {
    const { id, email, api } = await internalWith(EVERY_GRANT);

    expect((await as(superToken).patch(`${TEAM}/${id}`, { role: 'SUPER_ADMIN' })).status).toBe(204);
    expect((await api.get('/api/v1/organisations')).status).toBe(401);
    const promoted = as(await tokenOf(email));
    expect((await promoted.get(TEAM)).status).toBe(200);

    expect((await as(superToken).patch(`${TEAM}/${id}`, { role: 'INTERNAL_ADMIN' })).status).toBe(
      204,
    );
    expect((await promoted.get(TEAM)).status).toBe(401);
    // Back as an internal admin with nothing, not with what they once had.
    expect((await as(await tokenOf(email)).get('/api/v1/organisations')).status).toBe(403);
  });

  it('refuses a change to yourself', async () => {
    const own = `${TEAM}/${superAdmin.id}`;

    expect((await as(superToken).patch(own, { active: false })).status).toBe(409);
    expect((await as(superToken).post(`${own}/password`)).status).toBe(409);
  });

  it('never leaves the team without a super admin when two remove each other', async () => {
    const [one, two] = [await person('SUPER_ADMIN'), await person('SUPER_ADMIN')];
    const [first, second] = [as(await tokenOf(one.email)), as(await tokenOf(two.email))];

    const answers = await Promise.all([
      first.patch(`${TEAM}/${two.id}`, { active: false }),
      second.patch(`${TEAM}/${one.id}`, { active: false }),
    ]);

    expect(answers.map(({ status }) => status).sort()).toEqual([204, 401]);
  });

  it('does not reach a clinic’s own login', async () => {
    const login = `${TEAM}/${String(clinic.ids.users)}`;

    expect((await as(superToken).patch(login, { active: false })).status).toBe(404);
    expect((await as(superToken).post(`${login}/password`)).status).toBe(404);
  });
});

describe('deleting a person', () => {
  it('needs their access removed first, keeps what they did, and frees their email', async () => {
    const { id, email } = await internalWith({ clinics: ['read'] });
    const path = `${TEAM}/${id}`;

    expect((await as(superToken).delete(path)).status).toBe(409);
    expect((await as(superToken).patch(path, { active: false })).status).toBe(204);
    const before = await auditOf(id);
    expect((await as(superToken).delete(path)).status).toBe(204);

    const { items } = jsonBody<{ items: Member[] }>(await as(superToken).get(TEAM));
    expect(items.map(({ userId }) => userId)).not.toContain(id);
    expect((await as(superToken).delete(path)).status).toBe(404);
    const after = await auditOf(id);
    expect(after).toHaveLength(before.length + 1);
    expect(after.map(({ action }) => action)).toContain('platform_user.deleted');
    expect(JSON.stringify(after)).not.toContain(email);

    const again = await as(superToken).post(TEAM, {
      fullName: 'Back Again',
      email,
      role: 'INTERNAL_ADMIN',
      grants: {},
    });
    expect(again.status).toBe(201);
    expect(jsonBody<Handover>(again).userId).not.toBe(id);
  });

  it('keeps somebody a record of looking at patient names points at', async () => {
    const { id } = await internalWith({ clinics: ['read'], patients: ['read'] });
    await asPlatform(ownerClient(), (tx) =>
      tx.supportSession.create({
        data: {
          id: uuidV7(),
          organisationId: clinic.organisationId,
          platformUserId: id,
          reason: 'A synthetic reason for a test',
          expiresAt: new Date(),
        },
      }),
    );
    await as(superToken).patch(`${TEAM}/${id}`, { active: false });

    const refused = await as(superToken).delete(`${TEAM}/${id}`);

    expect(refused.status).toBe(409);
    expect(problemBody(refused).detail).toContain('must be kept');
  });

  it('is not for yourself, or for a clinic’s own login', async () => {
    expect((await as(superToken).delete(`${TEAM}/${superAdmin.id}`)).status).toBe(409);
    expect((await as(superToken).delete(`${TEAM}/${String(clinic.ids.users)}`)).status).toBe(404);
  });
});

describe('a new temporary password', () => {
  it('replaces the old one and ends the sessions', async () => {
    const { id, email } = await internalWith({ clinics: ['read'] });
    const response = await as(superToken).post(`${TEAM}/${id}/password`);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(jsonBody<Handover>(response).temporaryPassword).toBeNull();
    const temporaryPassword = emailedPassword(email);
    expect((await signIn(email)).status).toBe(401);
    expect(
      jsonBody<{ mustChangePassword: boolean }>(await signIn(email, temporaryPassword))
        .mustChangePassword,
    ).toBe(true);
    const live = await asPlatform(ownerClient(), (tx) =>
      tx.refreshToken.count({ where: { userId: id, revokedAt: null } }),
    );
    // Only the sign-in just above.
    expect(live).toBe(1);
    expect((await auditOf(id)).map(({ action }) => action)).toEqual([
      'platform_user.password_reset',
    ]);
  });

  it('is refused for another super admin, and for a person with no access', async () => {
    const other = await person('SUPER_ADMIN');
    const { id } = await internalWith({});
    await as(superToken).patch(`${TEAM}/${id}`, { active: false });

    expect((await as(superToken).post(`${TEAM}/${other.id}/password`)).status).toBe(409);
    expect((await as(superToken).post(`${TEAM}/${id}/password`)).status).toBe(409);
  });
});

describe('what a section holds', () => {
  type Detail = Readonly<Record<string, unknown>> & {
    readonly organisation: { readonly name: string };
    readonly doctors: readonly unknown[];
    readonly services: readonly unknown[];
    readonly readiness: { readonly totalCount: number };
  };

  it('leaves what was not given out of the clinic, and not only off the screen', async () => {
    const { api } = await internalWith({ clinics: ['read'] });
    const mine = jsonBody<Detail>(await api.get(clinicPath()));
    const full = jsonBody<Detail>(await as(superToken).get(clinicPath()));

    expect(full.doctors.length).toBeGreaterThan(0);
    expect(full.sarvamMapping).not.toBeNull();
    expect(mine.organisation.name).toBe(full.organisation.name);
    expect(mine.readiness).toEqual(full.readiness);
    expect(mine).toMatchObject({
      profile: null,
      bookingPolicy: null,
      agentProfile: null,
      telephony: null,
      sarvamMapping: null,
      faqs: [],
      doctors: [],
      services: [],
      aiHours: [],
    });
  });

  it('gives doctors and services together, because each form saves a choice of the other', async () => {
    const { api } = await internalWith({ clinics: ['read'], doctors: ['read'] });
    const mine = jsonBody<Detail>(await api.get(clinicPath()));

    expect(mine.doctors.length).toBeGreaterThan(0);
    expect(mine.services.length).toBeGreaterThan(0);
  });
});

describe('a change whose section depends on what it does', () => {
  const everyBut = (area: 'clinics' | 'doctors' | 'services' | 'agent', action: string) => ({
    ...EVERY_GRANT,
    [area]: EVERY_GRANT[area]?.filter((held) => held !== action),
  });

  it.each([
    ['doctors', () => clinicPath(`/doctors/${String(clinic.ids.doctors)}`)],
    ['services', () => clinicPath(`/services/${String(clinic.ids.services)}`)],
  ] as const)('taking one of the %s out of use needs delete', async (area, path) => {
    const editor = (await internalWith(everyBut(area, 'delete'))).api;
    const remover = (await internalWith(everyBut(area, 'update'))).api;

    expect((await editor.patch(path(), { active: false })).status).toBe(403);
    // Hidden inside an edit, it is still the same thing.
    const edit = area === 'doctors' ? { specialty: 'Dentist' } : { durationMinutes: 45 };
    expect((await editor.patch(path(), { ...edit, active: false })).status).toBe(403);
    expect((await remover.patch(path(), edit)).status).toBe(403);
    expect((await remover.patch(path(), { active: false })).status).toBe(204);
    // Already out of use, so an edit that repeats it changes nothing about that.
    expect((await editor.patch(path(), { ...edit, active: false })).status).toBe(204);
    expect((await remover.patch(path(), { active: true })).status).toBe(403);
    expect((await editor.patch(path(), { active: true })).status).toBe(204);
  });

  it('suspending a clinic needs delete, and its time zone needs update', async () => {
    const editor = (await internalWith(everyBut('clinics', 'delete'))).api;
    const remover = (await internalWith(everyBut('clinics', 'update'))).api;
    const suspend = { status: 'SUSPENDED' };
    const zone = { timezone: 'Asia/Kolkata' };

    expect((await editor.patch(clinicPath(), suspend)).status).toBe(403);
    expect((await editor.patch(clinicPath(), { ...zone, ...suspend })).status).toBe(403);
    expect((await editor.patch(clinicPath(), zone)).status).toBe(204);
    expect((await remover.patch(clinicPath(), zone)).status).toBe(403);
    expect((await remover.patch(clinicPath(), suspend)).status).toBe(204);
    expect((await remover.patch(clinicPath(), { status: 'ACTIVE' })).status).toBe(204);
  });

  it('connecting an agent needs write, and changing it afterwards needs update', async () => {
    const created = await as(superToken).post('/api/v1/organisations', {
      name: `Team Clinic ${uniqueSuffix()}`,
      timezone: 'Asia/Kolkata',
      clinicPhone: uniquePhone(),
    });
    const { organisationId } = jsonBody<{ organisationId: string }>(created);
    const path = `/api/v1/organisations/${organisationId}/sarvam-mapping`;
    const body = { mapping: { ...SARVAM_MAPPING_BODY, sarvamAppId: `app-${uniqueSuffix()}` } };
    const changer = (await internalWith(everyBut('agent', 'write'))).api;
    const connector = (await internalWith(everyBut('agent', 'update'))).api;

    expect((await changer.put(path, body)).status).toBe(403);
    expect((await connector.put(path, body)).status).toBe(200);
    expect((await connector.put(path, body)).status).toBe(403);
    expect((await changer.put(path, body)).status).toBe(200);
  });

  it('tells the person who can change it', async () => {
    const { api } = await internalWith({ clinics: ['read'] });
    const response = await api.get('/api/v1/patients');

    expect(problemBody(response).detail).toContain('super admin');
  });
});

describe('the database', () => {
  it('refuses sections on anybody but an internal admin', async () => {
    await expect(
      asPlatform(ownerClient(), (tx) =>
        tx.user.update({
          where: { id: superAdmin.id },
          data: { adminGrants: { clinics: ['read'] } },
        }),
      ),
    ).rejects.toThrow();
  });
});
