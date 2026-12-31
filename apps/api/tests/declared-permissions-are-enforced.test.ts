import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import {
  ACTIONS,
  ADMIN_ACTIONS,
  ADMIN_AREA_KEYS,
  EVERY_GRANT,
  RESOURCES,
  USER_ROLES,
  isPlatformRole,
  permissionScope,
  setAdminGrant,
  type Action,
  type AdminGrants,
  type AdminNeed,
  type Resource,
  type UserRole,
} from '@clinicai/shared';
import { createApp } from '../src/app.js';
import { getRegisteredRoutes, type RouteDescriptor } from '../src/common/route-registry.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { markHoursCollected, nextBookableStart } from './support/clinic-schedule.js';
import { recordVisit, uploadPrescription } from './support/visit-requests.js';
import { addReport, uploadReport } from './support/report-requests.js';
import { importPatients, patientWorkbook } from './support/import-requests.js';
import {
  AGENT_PROFILE_BODY,
  BOOKING_POLICY_BODY,
  HOURS_BODY,
  PROFILE_BODY,
  SARVAM_MAPPING_BODY,
  TELEPHONY_BODY,
  uniquePhone,
  uniqueSuffix,
} from './support/clinic-bodies.js';

/**
 * A route that declares a permission must enforce it, for every role.
 *
 * The `permission` field on a route descriptor used to be decorative: nothing read it,
 * `requirePermission` had one caller, and four routes declared a permission they never
 * checked. Two of those named a resource (`self`, `device`) that is not in the matrix at
 * all. The failure mode is a reviewer reading a plausible string as enforcement, which is
 * the mechanism behind the audit-log defect, and M1-11 was about to copy the pattern
 * across every admin endpoint.
 *
 * Those four declarations are gone. This guard keeps the remaining ones honest, and it is
 * also the answer to the review's 64 untested matrix cells: it will not stop that gap
 * existing, but a NEW route cannot add to it, because declaring a permission now requires
 * a recipe and the recipe is checked against the matrix for all six roles.
 *
 * The granted and denied role sets are DERIVED from the shared matrix rather than listed
 * here. A test that hand-lists them would just be a second transcription of the table and
 * would agree with a wrong one.
 */

const PASSWORD = 'correct-horse-battery-staple';
// No S3 server in this suite: storage is stubbed, and the real client has its own test.
vi.mock(import('../src/storage/object-storage.js'), async (importOriginal) => {
  const { storageStub } = await import('./support/storage-stub.js');
  return { ...(await importOriginal()), createObjectStorage: () => storageStub };
});

const app = createApp({ readiness: () => Promise.resolve() });

let org: OrganisationGraph;
const emailByRole = new Map<UserRole, string>();

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), async (tx) => {
    org = await createOrganisationGraph(tx, 'DeclaredPerms');

    // Hours must be marked collected, or every booking recipe would be refused for the right
    // reason and the wrong one, and the guard would prove nothing about permissions.
    await markHoursCollected(tx, org.organisationId);

    /**
     * Recordings switched ON for staff, because this guard reads the matrix and the matrix
     * cell for STAFF is `clinic_opt_in`: a CONDITIONAL grant it cannot evaluate. With the
     * clinic's setting off, the service correctly answers 403 and the guard correctly calls
     * that a contradiction of the matrix. Turning it on lets this suite assert what it is
     * for, that the cell is enforced, and the condition itself is tested in
     * `tests/calls.test.ts`, where a staff member is refused while the clinic has it off.
     */
    await tx.organisation.update({
      where: { id: org.organisationId },
      data: { settings: { recordings_visible_to_staff: true } },
    });

    /**
     * USER_ROLES, because a user row cannot hold `VOICE_AGENT`: the database enum has six
     * values. The voice agent reaches no route with a token at all, so this suite cannot
     * speak for it. Its grants are proven against the voice tool endpoints, which
     * authenticate with a per-clinic secret instead.
     */
    for (const role of USER_ROLES) {
      const email = `perm.${role.toLowerCase()}.${Date.now()}@test.invalid`;
      emailByRole.set(role, email);

      await tx.user.create({
        data: {
          id: uuidV7(),
          // A platform role belongs to no organisation; a clinic role must have one.
          organisationId: isPlatformRole(role) ? null : org.organisationId,
          email,
          passwordHash,
          fullName: `Perm ${role}`,
          role,
          status: 'ACTIVE',
          // Everything, so the matrix alone decides below. What less gives has its own cases.
          ...(role === 'INTERNAL_ADMIN' ? { adminGrants: { ...EVERY_GRANT } } : {}),
        },
      });
    }
  });
}, 180_000);

afterAll(async () => {
  await disconnectAll();
});

const keyOf = (route: RouteDescriptor): string => `${route.method.toUpperCase()} ${route.path}`;

const tokenFor = async (role: UserRole): Promise<string> => {
  const email = emailByRole.get(role);
  if (email === undefined) {
    throw new Error(`no fixture user for ${role}`);
  }
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: PASSWORD });
  expect(response.status).toBe(200);
  return jsonBody<{ accessToken: string }>(response).accessToken;
};

/** Drives one route as the holder of `token`, and returns the status. */
const RECIPES = new Map<string, (token: string) => Promise<number>>([
  [
    'GET /api/v1/audit-logs',
    async (token) => {
      const response = await request(app)
        .get('/api/v1/audit-logs')
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],

  /**
   * Clinic configuration. Fifteen routes across four matrix cells, and the cells are the
   * reason each one needs its own entry rather than a loop: `organisations`,
   * `clinic_settings`, `doctors_services_hours` and `phone_voice_mapping` grant different
   * roles, so the expected answer differs per route and is derived from the matrix above.
   *
   * EVERY BODY HERE IS VALID. A recipe that sent a malformed body would get a 400, which is
   * not a 403, so the test would pass while proving nothing about the permission. The one
   * thing these must not do is fail validation.
   *
   * The ids are unique per call where a unique constraint exists, so a second invocation
   * (the guard drives each route once per role) does not collide and return a 409 for a
   * reason unrelated to permissions.
   */
  [
    'GET /api/v1/organisations',
    async (token) => {
      const response = await request(app)
        .get('/api/v1/organisations')
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'POST /api/v1/organisations',
    async (token) => {
      const response = await request(app)
        .post('/api/v1/organisations')
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: `Permission Probe ${uniqueSuffix()}`,
          timezone: 'Asia/Kolkata',
          clinicPhone: uniquePhone(),
        });
      return response.status;
    },
  ],
  [
    'GET /api/v1/organisations/:organisationId',
    async (token) => {
      const response = await request(app)
        .get(`/api/v1/organisations/${org.organisationId}`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'PATCH /api/v1/organisations/:organisationId',
    async (token) => {
      const response = await request(app)
        .patch(`/api/v1/organisations/${org.organisationId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ timezone: 'Asia/Kolkata' });
      return response.status;
    },
  ],
  [
    'PUT /api/v1/organisations/:organisationId/profile',
    async (token) => {
      const response = await request(app)
        .put(`/api/v1/organisations/${org.organisationId}/profile`)
        .set('Authorization', `Bearer ${token}`)
        .send(PROFILE_BODY);
      return response.status;
    },
  ],
  [
    'PUT /api/v1/organisations/:organisationId/hours',
    async (token) => {
      const response = await request(app)
        .put(`/api/v1/organisations/${org.organisationId}/hours`)
        .set('Authorization', `Bearer ${token}`)
        .send(HOURS_BODY);
      return response.status;
    },
  ],
  [
    'PUT /api/v1/organisations/:organisationId/booking-policy',
    async (token) => {
      const response = await request(app)
        .put(`/api/v1/organisations/${org.organisationId}/booking-policy`)
        .set('Authorization', `Bearer ${token}`)
        .send(BOOKING_POLICY_BODY);
      return response.status;
    },
  ],
  [
    'PUT /api/v1/organisations/:organisationId/agent-profile',
    async (token) => {
      const response = await request(app)
        .put(`/api/v1/organisations/${org.organisationId}/agent-profile`)
        .set('Authorization', `Bearer ${token}`)
        .send(AGENT_PROFILE_BODY);
      return response.status;
    },
  ],
  [
    'PUT /api/v1/organisations/:organisationId/telephony',
    async (token) => {
      const response = await request(app)
        .put(`/api/v1/organisations/${org.organisationId}/telephony`)
        .set('Authorization', `Bearer ${token}`)
        .send(TELEPHONY_BODY);
      return response.status;
    },
  ],
  // The weekly report (D-048). The fixture clinic has no recipients, so the test send is a 400.
  [
    'GET /api/v1/organisations/:organisationId/weekly-report',
    async (token) =>
      (
        await request(app)
          .get(`/api/v1/organisations/${org.organisationId}/weekly-report`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'PUT /api/v1/organisations/:organisationId/weekly-report',
    async (token) =>
      (
        await request(app)
          .put(`/api/v1/organisations/${org.organisationId}/weekly-report`)
          .set('Authorization', `Bearer ${token}`)
          .send({ enabled: false, recipients: [], sendDay: 'MONDAY', sendTime: '09:00' })
      ).status,
  ],
  [
    'POST /api/v1/organisations/:organisationId/weekly-report/test',
    async (token) =>
      (
        await request(app)
          .post(`/api/v1/organisations/${org.organisationId}/weekly-report/test`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'PUT /api/v1/organisations/:organisationId/faqs',
    async (token) => {
      const response = await request(app)
        .put(`/api/v1/organisations/${org.organisationId}/faqs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ faqs: [{ question: 'Parking?', answer: 'Behind the building.', active: true }] });
      return response.status;
    },
  ],
  [
    'PUT /api/v1/organisations/:organisationId/sarvam-mapping',
    async (token) => {
      const response = await request(app)
        .put(`/api/v1/organisations/${org.organisationId}/sarvam-mapping`)
        .set('Authorization', `Bearer ${token}`)
        // No agent phone: it is platform-unique, and a fixed one would collide across the
        // six roles this is driven as, producing a 409 unrelated to permissions.
        .send({ mapping: { ...SARVAM_MAPPING_BODY, sarvamAppId: `app-${uniqueSuffix()}` } });
      return response.status;
    },
  ],
  [
    'GET /api/v1/organisations/:organisationId/prompt-preview',
    async (token) =>
      (
        await request(app)
          .get(`/api/v1/organisations/${org.organisationId}/prompt-preview`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'GET /api/v1/organisations/:organisationId/users',
    async (token) =>
      (
        await request(app)
          .get(`/api/v1/organisations/${org.organisationId}/users`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'POST /api/v1/organisations/:organisationId/owners',
    async (token) =>
      (
        await request(app)
          .post(`/api/v1/organisations/${org.organisationId}/owners`)
          .set('Authorization', `Bearer ${token}`)
          // A fresh email per role: one fixed address would answer 409 from the second
          // granted role onwards, which says nothing about permissions.
          .send({ fullName: 'Perm Owner', email: `perm.owner.${uniqueSuffix()}@test.invalid` })
      ).status,
  ],
  [
    'POST /api/v1/organisations/:organisationId/services',
    async (token) => {
      const response = await request(app)
        .post(`/api/v1/organisations/${org.organisationId}/services`)
        .set('Authorization', `Bearer ${token}`)
        // Name is unique per organisation, so it varies per call.
        .send({
          name: `Probe Service ${uniqueSuffix()}`,
          durationMinutes: 30,
          priceMinor: null,
          active: true,
        });
      return response.status;
    },
  ],
  [
    'PATCH /api/v1/organisations/:organisationId/services/:serviceId',
    async (token) => {
      const response = await request(app)
        .patch(`/api/v1/organisations/${org.organisationId}/services/${org.ids.services ?? ''}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ active: true });
      return response.status;
    },
  ],
  [
    'GET /api/v1/organisations/:organisationId/doctors/:doctorId/hours',
    async (token) => {
      const response = await request(app)
        .get(`/api/v1/organisations/${org.organisationId}/doctors/${org.ids.doctors ?? ''}/hours`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'PUT /api/v1/organisations/:organisationId/doctors/:doctorId/hours',
    async (token) => {
      const response = await request(app)
        .put(`/api/v1/organisations/${org.organisationId}/doctors/${org.ids.doctors ?? ''}/hours`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].map(
            (weekday) => ({
              weekday,
              segments:
                weekday === 'SATURDAY' || weekday === 'SUNDAY'
                  ? []
                  : [{ opensAtMinute: 540, closesAtMinute: 1020 }],
            }),
          ),
        });
      return response.status;
    },
  ],
  [
    'POST /api/v1/organisations/:organisationId/doctors',
    async (token) => {
      const response = await request(app)
        .post(`/api/v1/organisations/${org.organisationId}/doctors`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          fullName: `Probe Doctor ${uniqueSuffix()}`,
          specialty: null,
          bufferMinutes: 0,
          active: true,
        });
      return response.status;
    },
  ],
  [
    'PATCH /api/v1/organisations/:organisationId/doctors/:doctorId',
    async (token) => {
      const response = await request(app)
        .patch(`/api/v1/organisations/${org.organisationId}/doctors/${org.ids.doctors ?? ''}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ active: true });
      return response.status;
    },
  ],

  /**
   * Patients and appointments.
   *
   * THE PLATFORM ROLES ARE THE INTERESTING PART. The matrix grants SUPER_ADMIN and
   * INTERNAL_ADMIN `read: 'masked'` on both resources, so the guard requires these reads NOT
   * to answer 403 for them. They have no organisation of their own, so every read recipe
   * names one with `?organisationId=`, which is what `common/organisation-scope.ts` requires
   * of a platform principal. A clinic role naming the same id is naming its own clinic, which
   * is allowed.
   *
   * THE WRITE RECIPES SEND VALID BODIES AND REAL SLOTS. A malformed body answers 400, which is
   * not 403, so the guard would pass while proving nothing. Every booking takes a fresh slot
   * from `nextBookableStart`, because the guard drives each recipe once per role and a
   * repeated slot would be refused by the exclusion constraint for a reason unrelated to
   * permissions.
   */
  [
    'GET /api/v1/patients',
    async (token) => {
      const response = await request(app)
        .get(`/api/v1/patients?organisationId=${org.organisationId}`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/patients/summary',
    async (token) => {
      const response = await request(app)
        .get(`/api/v1/patients/summary?organisationId=${org.organisationId}`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'POST /api/v1/patients',
    async (token) => {
      const response = await request(app)
        .post('/api/v1/patients')
        .set('Authorization', `Bearer ${token}`)
        .send({
          fullName: 'Permission Probe Patient',
          phone: uniquePhone(),
          dateOfBirth: '1990-01-01',
          notes: '',
        });
      return response.status;
    },
  ],
  [
    'GET /api/v1/patients/:patientId',
    async (token) => {
      const response = await request(app)
        .get(`/api/v1/patients/${org.ids.patients ?? ''}?organisationId=${org.organisationId}`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'PATCH /api/v1/patients/:patientId',
    async (token) => {
      const response = await request(app)
        .patch(`/api/v1/patients/${org.ids.patients ?? ''}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ notes: 'Updated by the permission guard.' });
      return response.status;
    },
  ],
  [
    'GET /api/v1/analytics/overview',
    async (token) => {
      // A platform role reads it at scope `usage` and must name the clinic; a clinic role's
      // own organisation wins and the parameter is ignored.
      const response = await request(app)
        .get(`/api/v1/analytics/overview?organisationId=${org.organisationId}`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/analytics/figures',
    async (token) =>
      (
        await request(app)
          .get(`/api/v1/analytics/figures?organisationId=${org.organisationId}`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    // Sarvam is not configured in tests, so this answers from our own records.
    'GET /api/v1/platform/agents',
    async (token) =>
      (await request(app).get('/api/v1/platform/agents').set('Authorization', `Bearer ${token}`))
        .status,
  ],
  // The team (D-050). The id names nobody, so a permitted caller gets a 404 and nobody changes.
  [
    'GET /api/v1/platform/team',
    async (token) =>
      (await request(app).get('/api/v1/platform/team').set('Authorization', `Bearer ${token}`))
        .status,
  ],
  [
    'POST /api/v1/platform/team',
    async (token) =>
      (
        await request(app)
          .post('/api/v1/platform/team')
          .set('Authorization', `Bearer ${token}`)
          .send({
            fullName: 'Probe Person',
            email: `perm.team.${uniqueSuffix()}@test.invalid`,
            role: 'INTERNAL_ADMIN',
            grants: {},
          })
      ).status,
  ],
  [
    'PATCH /api/v1/platform/team/:userId',
    async (token) =>
      (
        await request(app)
          .patch(`/api/v1/platform/team/${uuidV7()}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ active: false })
      ).status,
  ],
  [
    'DELETE /api/v1/platform/team/:userId',
    async (token) =>
      (
        await request(app)
          .delete(`/api/v1/platform/team/${uuidV7()}`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'POST /api/v1/platform/team/:userId/password',
    async (token) =>
      (
        await request(app)
          .post(`/api/v1/platform/team/${uuidV7()}/password`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'GET /api/v1/audit-logs/activity',
    async (token) =>
      (
        await request(app)
          .get('/api/v1/audit-logs/activity')
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  // D-030: importing patients is writing patients, checked as a dry run so it adds nobody.
  [
    'POST /api/v1/patients/import',
    async (token) =>
      (await importPatients(app, token, await patientWorkbook([['Guard Synthetic', '9800000001']])))
        .status,
  ],
  [
    'GET /api/v1/patients/import-template',
    async (token) => {
      const response = await request(app)
        .get('/api/v1/patients/import-template')
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  // D-029: reports name patients, so they are the clinic owner's alone.
  [
    'GET /api/v1/reports/:type',
    async (token) => {
      const response = await request(app)
        .get('/api/v1/reports/appointments?from=2026-11-01&to=2026-11-30')
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/reports/:type/pdf',
    async (token) => {
      const response = await request(app)
        .get('/api/v1/reports/patients/pdf?from=2026-11-01&to=2026-11-30')
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/reports/:type/xlsx',
    async (token) => {
      const response = await request(app)
        .get('/api/v1/reports/patients/xlsx?from=2026-11-01&to=2026-11-30')
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/calls',
    async (token) => {
      const response = await request(app)
        .get(`/api/v1/calls?organisationId=${org.organisationId}`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/change-history',
    async (token) => {
      const response = await request(app)
        .get('/api/v1/change-history')
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/calls/:callId',
    async (token) => {
      /**
       * The fixture's call. A role the matrix grants `call_history:read` must reach it, and
       * a DOCTOR is granted `own`, which for a call means one attached to their own
       * appointment: the fixture's call has one, and it is that doctor's.
       */
      const response = await request(app)
        .get(`/api/v1/calls/${org.ids.calls ?? ''}?organisationId=${org.organisationId}`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/devices/android-apk-url',
    async (token) => {
      /**
       * No APK is configured in the test environment, so a permitted role gets the 404 that
       * says the download is unavailable and a denied one gets a 403, which is enough to tell
       * the permission check apart from the missing release.
       */
      const response = await request(app)
        .get('/api/v1/devices/android-apk-url')
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  /**
   * The clinic's CallFlow phones (D-034), driven against the fixture's phone. A granted role
   * reaches the route and may get a 404 for an id that names nothing (an AI hours window or a
   * SIM), which is not a 403 and so proves the permission check let it through.
   */
  [
    'GET /api/v1/devices',
    async (token) =>
      (await request(app).get('/api/v1/devices').set('Authorization', `Bearer ${token}`)).status,
  ],
  [
    'GET /api/v1/devices/:deviceId',
    async (token) =>
      (
        await request(app)
          .get(`/api/v1/devices/${org.ids.devices ?? ''}`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'POST /api/v1/devices/:deviceId/sign-out',
    async (token) =>
      (
        await request(app)
          .post(`/api/v1/devices/${org.ids.devices ?? ''}/sign-out`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'PUT /api/v1/devices/:deviceId/call-routing',
    async (token) =>
      (
        await request(app)
          .put(`/api/v1/devices/${org.ids.devices ?? ''}/call-routing`)
          .set('Authorization', `Bearer ${token}`)
          .send({ callRouting: 'AI_HOURS' })
      ).status,
  ],
  [
    'GET /api/v1/ai-hours',
    async (token) =>
      (await request(app).get('/api/v1/ai-hours').set('Authorization', `Bearer ${token}`)).status,
  ],
  [
    'POST /api/v1/ai-hours',
    async (token) =>
      (
        await request(app)
          .post('/api/v1/ai-hours')
          .set('Authorization', `Bearer ${token}`)
          .send({ daysMask: 1, startMinute: 600, endMinute: 660, enabled: false })
      ).status,
  ],
  [
    'PATCH /api/v1/ai-hours/:aiHoursId',
    async (token) =>
      (
        await request(app)
          .patch(`/api/v1/ai-hours/${uuidV7()}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ version: 1, enabled: false })
      ).status,
  ],
  [
    'DELETE /api/v1/ai-hours/:aiHoursId',
    async (token) =>
      (
        await request(app)
          .delete(`/api/v1/ai-hours/${uuidV7()}?version=1`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'PUT /api/v1/ai-hours/:aiHoursId/removed-sims/:simId',
    async (token) =>
      (
        await request(app)
          .put(`/api/v1/ai-hours/${uuidV7()}/removed-sims/${uuidV7()}`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'DELETE /api/v1/ai-hours/:aiHoursId/removed-sims/:simId',
    async (token) =>
      (
        await request(app)
          .delete(`/api/v1/ai-hours/${uuidV7()}/removed-sims/${uuidV7()}`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'GET /api/v1/calls/:callId/recording-url',
    async (token) => {
      /**
       * The fixture's call has no `recording_key`, so a permitted role gets a 404 and a
       * denied one gets a 403. The guard asserts the DENIALS are 403 and that granting roles
       * are not refused with one, which this distinguishes: a 404 is not a 403.
       */
      const response = await request(app)
        .get(
          `/api/v1/calls/${org.ids.calls ?? ''}/recording-url?organisationId=${org.organisationId}`,
        )
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/appointments',
    async (token) => {
      const response = await request(app)
        .get(`/api/v1/appointments?organisationId=${org.organisationId}`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'POST /api/v1/appointments',
    async (token) => {
      const response = await request(app)
        .post('/api/v1/appointments')
        .set('Authorization', `Bearer ${token}`)
        .send({
          patientId: org.ids.patients,
          doctorId: org.ids.doctors,
          serviceId: org.ids.services,
          startAt: nextBookableStart(),
        });
      return response.status;
    },
  ],
  [
    'GET /api/v1/appointments/agenda',
    async (token) => {
      const response = await request(app)
        .get(
          `/api/v1/appointments/agenda?range=week&on=2026-11-02&organisationId=${org.organisationId}`,
        )
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/appointments/availability',
    async (token) => {
      const response = await request(app)
        .get(
          `/api/v1/appointments/availability?doctorId=${org.ids.doctors ?? ''}&serviceId=${org.ids.services ?? ''}&date=2026-11-09&organisationId=${org.organisationId}`,
        )
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/appointments/:appointmentId',
    async (token) => {
      const response = await request(app)
        .get(
          `/api/v1/appointments/${org.ids.appointments ?? ''}?organisationId=${org.organisationId}`,
        )
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'POST /api/v1/appointments/:appointmentId/cancel',
    async (token) => {
      /**
       * Cancels a FRESH appointment, not the fixture's.
       *
       * The guard drives this once per role and cancelling is terminal, so a shared
       * appointment would answer 409 from the second role onwards. That is not 403, so the
       * guard would still pass, and the same 409 would then hide a real regression. Booking
       * first costs one request and makes every invocation equivalent.
       */
      const id = await bookAsOwner();
      const response = await request(app)
        .post(`/api/v1/appointments/${id}/cancel`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reason: 'Driven by the permission guard.' });
      return response.status;
    },
  ],
  [
    'PATCH /api/v1/appointments/:appointmentId',
    async (token) => {
      const id = await bookAsOwner();
      const response = await request(app)
        .patch(`/api/v1/appointments/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ notes: 'Driven by the permission guard.' });
      return response.status;
    },
  ],
  [
    'POST /api/v1/appointments/:appointmentId/correction',
    async (token) => {
      const id = await bookAsOwner();
      const response = await request(app)
        .post(`/api/v1/appointments/${id}/correction`)
        .set('Authorization', `Bearer ${token}`)
        .send({ notes: 'Driven by the permission guard.', reason: 'Permission guard' });
      return response.status;
    },
  ],
  [
    'POST /api/v1/appointments/:appointmentId/reschedule',
    async (token) => {
      const id = await bookAsOwner();
      const response = await request(app)
        .post(`/api/v1/appointments/${id}/reschedule`)
        .set('Authorization', `Bearer ${token}`)
        .send({ startAt: nextBookableStart(), reason: 'Driven by the permission guard.' });
      return response.status;
    },
  ],
  [
    'POST /api/v1/appointments/:appointmentId/status',
    async (token) => {
      const id = await bookAsOwner();
      const response = await request(app)
        .post(`/api/v1/appointments/${id}/status`)
        .set('Authorization', `Bearer ${token}`)
        .send({ status: 'CONFIRMED' });
      return response.status;
    },
  ],
  /**
   * Closing a visit (D-024). Each books its own appointment, because completing one is
   * terminal. A DOCTOR is granted `own` and the fixture's doctor may not be theirs, so a 404
   * is a granted answer here, which the guard allows: only a 403 or a 5xx is a failure.
   */
  [
    'POST /api/v1/appointments/:appointmentId/prescription',
    // An upload leaves the appointment as it was, so every role can share one.
    async (token) => (await uploadPrescription(app, token, await sharedOpenAppointment())).status,
  ],
  [
    'POST /api/v1/appointments/:appointmentId/visit',
    async (token) => {
      const id = await bookAsOwner();
      const uploaded = await uploadPrescription(app, await tokenFor('CLINIC_OWNER'), id);
      const { prescriptionId } = jsonBody<{ prescriptionId: string }>(uploaded);
      const response = await request(app)
        .post(`/api/v1/appointments/${id}/visit`)
        .set('Authorization', `Bearer ${token}`)
        .send({ prescriptionId });
      return response.status;
    },
  ],
  /**
   * Correcting a closed visit's bill (D-031): the visit is closed by the owner first, so only the
   * caller's own grant decides the answer.
   */
  [
    'PUT /api/v1/appointments/:appointmentId/charges',
    async (token) => {
      const id = await bookAsOwner();
      await recordVisit(app, await tokenFor('CLINIC_OWNER'), id);
      const response = await request(app)
        .put(`/api/v1/appointments/${id}/charges`)
        .set('Authorization', `Bearer ${token}`)
        .send({ charges: [], paymentMode: null });
      return response.status;
    },
  ],
  /** The history of a bill's corrections (D-033): read under the bill's own grant. */
  [
    'GET /api/v1/appointments/:appointmentId/charges/history',
    async (token) => {
      const id = await bookAsOwner();
      await recordVisit(app, await tokenFor('CLINIC_OWNER'), id);
      const response = await request(app)
        .get(`/api/v1/appointments/${id}/charges/history`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  /**
   * A patient's previous reports (D-028). The fixture patient may not be a DOCTOR's own, so a
   * 404 is a granted answer for that role, as it is for closing a visit.
   */
  [
    'POST /api/v1/patients/:patientId/reports',
    async (token) => (await uploadReport(app, token, org.ids.patients ?? '')).status,
  ],
  [
    'GET /api/v1/patients/:patientId/reports',
    async (token) => {
      const response = await request(app)
        .get(`/api/v1/patients/${org.ids.patients ?? ''}/reports`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/patient-reports/:reportId/file-url',
    async (token) => {
      // A read: one uploaded report serves every role.
      sharedReportId ??= await addReport(
        app,
        await tokenFor('CLINIC_OWNER'),
        org.ids.patients ?? '',
      );
      const response = await request(app)
        .get(`/api/v1/patient-reports/${sharedReportId}/file-url`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
  [
    'GET /api/v1/prescriptions/:prescriptionId/file-url',
    async (token) => {
      // A read: one recorded visit serves every role.
      sharedPrescriptionId ??= await recordVisit(
        app,
        await tokenFor('CLINIC_OWNER'),
        await bookAsOwner(),
      );
      const response = await request(app)
        .get(`/api/v1/prescriptions/${sharedPrescriptionId}/file-url`)
        .set('Authorization', `Bearer ${token}`);
      return response.status;
    },
  ],
]);

/**
 * One appointment and one recorded visit shared by the recipes that do not change them. A
 * fresh booking per role ran the fixture clinic's calendar out of free slots.
 */
let sharedAppointmentId: string | undefined;
let sharedPrescriptionId: string | undefined;
/** One uploaded report, read by every role (D-028). */
let sharedReportId: string | undefined;

const sharedOpenAppointment = async (): Promise<string> => {
  sharedAppointmentId ??= await bookAsOwner();
  return sharedAppointmentId;
};

/**
 * Books an appointment as the clinic owner and returns its id.
 *
 * The owner holds `appointments:write` in every relevant cell of the matrix, so this never
 * fails for a permission reason and the recipe calling it tests only the route it names.
 */
const bookAsOwner = async (): Promise<string> => {
  const token = await tokenFor('CLINIC_OWNER');
  const response = await request(app)
    .post('/api/v1/appointments')
    .set('Authorization', `Bearer ${token}`)
    .send({
      patientId: org.ids.patients,
      doctorId: org.ids.doctors,
      serviceId: org.ids.services,
      startAt: nextBookableStart(),
    });

  if (response.status !== 201) {
    throw new Error(`booking failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return jsonBody<{ appointmentId: string }>(response).appointmentId;
};

const parsePermission = (
  value: string,
): { readonly resource: Resource; readonly action: Action } | undefined => {
  const [resource, action, ...rest] = value.split(':');
  if (rest.length > 0 || resource === undefined || action === undefined) {
    return undefined;
  }
  if (!(RESOURCES as readonly string[]).includes(resource)) {
    return undefined;
  }
  if (!(ACTIONS as readonly string[]).includes(action)) {
    return undefined;
  }
  return { resource: resource as Resource, action: action as Action };
};

/**
 * The matrix cell each route MUST be governed by, stated by hand.
 *
 * NOT READ FROM THE ROUTE. This guard used to take the expected cell from each route's own
 * `permission` field, which meant it checked the code against itself: moving services from
 * `doctors_services_hours` to `clinic_settings` in both the route declaration and the service
 * would have let an internal admin add services, with every case here still green. The cells
 * below come from the specs instead: the section table in `docs/features/pilot-clinic.md` for
 * the clinic configuration routes, and the resource each feature document names for the rest.
 *
 * A NEW ROUTE MUST BE ADDED HERE, by someone deciding which cell governs it. Copying the value
 * from the route declaration defeats the point.
 */
const EXPECTED_CELLS: Readonly<Record<string, `${Resource}:${Action}`>> = {
  'GET /api/v1/analytics/overview': 'analytics:read',
  'GET /api/v1/analytics/figures': 'analytics:read',
  'GET /api/v1/reports/:type': 'reports:read',
  'POST /api/v1/patients/import': 'patients:write',
  'GET /api/v1/patients/import-template': 'patients:write',
  'GET /api/v1/reports/:type/pdf': 'reports:read',
  'GET /api/v1/reports/:type/xlsx': 'reports:read',
  'GET /api/v1/appointments': 'appointments:read',
  'POST /api/v1/appointments': 'appointments:write',
  'GET /api/v1/appointments/:appointmentId': 'appointments:read',
  'POST /api/v1/appointments/:appointmentId/cancel': 'appointments:write',
  'PATCH /api/v1/appointments/:appointmentId': 'appointments:write',
  'POST /api/v1/appointments/:appointmentId/correction': 'appointment_corrections:write',
  'POST /api/v1/appointments/:appointmentId/reschedule': 'appointments:write',
  'POST /api/v1/appointments/:appointmentId/status': 'appointments:write',
  // D-024: closing a visit is governed by the prescription it records.
  'POST /api/v1/appointments/:appointmentId/prescription': 'prescriptions:write',
  'POST /api/v1/appointments/:appointmentId/visit': 'prescriptions:write',
  // D-031: correcting a closed visit's bill.
  'PUT /api/v1/appointments/:appointmentId/charges': 'visit_charges:write',
  // D-033: the history of those corrections.
  'GET /api/v1/appointments/:appointmentId/charges/history': 'visit_charges:read',
  'GET /api/v1/prescriptions/:prescriptionId/file-url': 'prescriptions:read',
  // D-028: a patient's previous reports are handled as a prescription file is.
  'POST /api/v1/patients/:patientId/reports': 'prescriptions:write',
  'GET /api/v1/patients/:patientId/reports': 'prescriptions:read',
  'GET /api/v1/patient-reports/:reportId/file-url': 'prescriptions:read',
  'GET /api/v1/appointments/agenda': 'appointments:read',
  'GET /api/v1/appointments/availability': 'appointments:read',
  'GET /api/v1/audit-logs': 'audit_log:read',
  'GET /api/v1/audit-logs/activity': 'audit_log:read',
  'GET /api/v1/calls': 'call_history:read',
  'GET /api/v1/calls/:callId': 'call_history:read',
  'GET /api/v1/calls/:callId/recording-url': 'recordings:read',
  // D-044: the Activity log, the clinic owner's alone.
  'GET /api/v1/change-history': 'change_history:read',
  // The cell that admits a user to the dashboard's Mobile App page (2026-12-08).
  'GET /api/v1/devices/android-apk-url': 'clinic_settings:read',
  // D-034: the clinic's CallFlow phones.
  'GET /api/v1/devices': 'devices:read',
  'GET /api/v1/devices/:deviceId': 'devices:read',
  'POST /api/v1/devices/:deviceId/sign-out': 'devices:write',
  'PUT /api/v1/devices/:deviceId/call-routing': 'devices:write',
  // D-042: the clinic's AI hours. They declare `devices:read`, the owner's cell for the phones
  // they drive. The service then checks the `forwarding_schedules` action too.
  'GET /api/v1/ai-hours': 'devices:read',
  'POST /api/v1/ai-hours': 'devices:read',
  'PATCH /api/v1/ai-hours/:aiHoursId': 'devices:read',
  'DELETE /api/v1/ai-hours/:aiHoursId': 'devices:read',
  'PUT /api/v1/ai-hours/:aiHoursId/removed-sims/:simId': 'devices:read',
  'DELETE /api/v1/ai-hours/:aiHoursId/removed-sims/:simId': 'devices:read',
  'GET /api/v1/patients': 'patients:read',
  'POST /api/v1/patients': 'patients:write',
  'GET /api/v1/patients/:patientId': 'patients:read',
  'PATCH /api/v1/patients/:patientId': 'patients:write',
  'GET /api/v1/patients/summary': 'patients:read',
  // Clinic name, time zone and status: the `organisations` row of pilot-clinic.md.
  'GET /api/v1/organisations': 'organisations:read',
  'POST /api/v1/organisations': 'organisations:write',
  'GET /api/v1/organisations/:organisationId': 'organisations:read',
  'PATCH /api/v1/organisations/:organisationId': 'organisations:write',
  // Address, hours, policy, agent behaviour, answers, consent: `clinic_settings`.
  'PUT /api/v1/organisations/:organisationId/profile': 'clinic_settings:write',
  'PUT /api/v1/organisations/:organisationId/hours': 'clinic_settings:write',
  'PUT /api/v1/organisations/:organisationId/booking-policy': 'clinic_settings:write',
  'PUT /api/v1/organisations/:organisationId/agent-profile': 'clinic_settings:write',
  'PUT /api/v1/organisations/:organisationId/telephony': 'clinic_settings:write',
  'GET /api/v1/organisations/:organisationId/weekly-report': 'organisations:read',
  'PUT /api/v1/organisations/:organisationId/weekly-report': 'organisations:write',
  'POST /api/v1/organisations/:organisationId/weekly-report/test': 'organisations:write',
  'PUT /api/v1/organisations/:organisationId/faqs': 'clinic_settings:write',
  // Services and doctors, and a doctor's working week: `doctors_services_hours`.
  'POST /api/v1/organisations/:organisationId/services': 'doctors_services_hours:write',
  'PATCH /api/v1/organisations/:organisationId/services/:serviceId': 'doctors_services_hours:write',
  'POST /api/v1/organisations/:organisationId/doctors': 'doctors_services_hours:write',
  'PATCH /api/v1/organisations/:organisationId/doctors/:doctorId': 'doctors_services_hours:write',
  'GET /api/v1/organisations/:organisationId/doctors/:doctorId/hours':
    'doctors_services_hours:read',
  'PUT /api/v1/organisations/:organisationId/doctors/:doctorId/hours':
    'doctors_services_hours:write',
  // The Sarvam mapping: `phone_voice_mapping`.
  'PUT /api/v1/organisations/:organisationId/sarvam-mapping': 'phone_voice_mapping:write',
  // Every clinic's agent, for the platform roles. A clinic owner is told there is no such page.
  'GET /api/v1/platform/agents': 'phone_voice_mapping:read',
  // The rendered prompt: the same cell as the clinic page it is shown on.
  'GET /api/v1/organisations/:organisationId/prompt-preview': 'organisations:read',
  // A clinic's logins: `clinic_users`, which grants the two platform roles the page allows.
  'GET /api/v1/organisations/:organisationId/users': 'clinic_users:read',
  'POST /api/v1/organisations/:organisationId/owners': 'clinic_users:write',
  // D-050: the ClinicAI team, a super admin's alone.
  'GET /api/v1/platform/team': 'platform_users:read',
  'POST /api/v1/platform/team': 'platform_users:write',
  'PATCH /api/v1/platform/team/:userId': 'platform_users:write',
  'DELETE /api/v1/platform/team/:userId': 'platform_users:write',
  'POST /api/v1/platform/team/:userId/password': 'platform_users:write',
};

/**
 * What an internal admin must have been given to use each route the matrix lets them reach
 * (D-050), for the request its recipe sends. Stated by hand, for the reason the cells are.
 *
 * A route with two answers, such as saving a doctor, has its other one in `tests/team.test.ts`.
 */
const EXPECTED_SECTIONS: Readonly<Record<string, AdminNeed>> = {
  'GET /api/v1/analytics/overview': 'reports:read',
  'GET /api/v1/analytics/figures': 'reports:read',
  'GET /api/v1/appointments': 'appointments:read',
  'GET /api/v1/appointments/:appointmentId': 'appointments:read',
  'GET /api/v1/appointments/agenda': 'appointments:read',
  'GET /api/v1/appointments/availability': 'appointments:read',
  'GET /api/v1/audit-logs': 'activity:read',
  'GET /api/v1/audit-logs/activity': 'activity:read',
  'GET /api/v1/calls': 'calls:read',
  'GET /api/v1/calls/:callId': 'calls:read',
  'GET /api/v1/devices/android-apk-url': 'clinics:read',
  'GET /api/v1/patients': 'patients:read',
  'GET /api/v1/patients/:patientId': 'patients:read',
  'GET /api/v1/patients/summary': 'patients:read',
  'GET /api/v1/organisations': 'clinics:read',
  'POST /api/v1/organisations': 'clinics:write',
  'GET /api/v1/organisations/:organisationId': 'clinics:read',
  'PATCH /api/v1/organisations/:organisationId': 'clinics:update',
  'PUT /api/v1/organisations/:organisationId/profile': 'profile:update',
  'PUT /api/v1/organisations/:organisationId/hours': 'hours:update',
  'PUT /api/v1/organisations/:organisationId/booking-policy': 'booking:update',
  'PUT /api/v1/organisations/:organisationId/agent-profile': 'greeting:update',
  'PUT /api/v1/organisations/:organisationId/telephony': 'recording:update',
  'PUT /api/v1/organisations/:organisationId/faqs': 'answers:update',
  'GET /api/v1/organisations/:organisationId/weekly-report': 'weekly_report:read',
  'PUT /api/v1/organisations/:organisationId/weekly-report': 'weekly_report:update',
  'POST /api/v1/organisations/:organisationId/weekly-report/test': 'weekly_report:update',
  'POST /api/v1/organisations/:organisationId/services': 'services:write',
  'PATCH /api/v1/organisations/:organisationId/services/:serviceId': 'services:update',
  'POST /api/v1/organisations/:organisationId/doctors': 'doctors:write',
  'PATCH /api/v1/organisations/:organisationId/doctors/:doctorId': 'doctors:update',
  'GET /api/v1/organisations/:organisationId/doctors/:doctorId/hours': 'doctors:read',
  'PUT /api/v1/organisations/:organisationId/doctors/:doctorId/hours': 'doctors:update',
  'GET /api/v1/platform/agents': 'agent:read',
  'PUT /api/v1/organisations/:organisationId/sarvam-mapping': 'agent:update',
  'GET /api/v1/organisations/:organisationId/prompt-preview': 'agent:read',
  'GET /api/v1/organisations/:organisationId/users': 'people:read',
  'POST /api/v1/organisations/:organisationId/owners': 'people:write',
};

const setGrants = async (grants: AdminGrants): Promise<void> => {
  await asPlatform(ownerClient(), (tx) =>
    tx.user.update({
      where: { email: emailByRole.get('INTERNAL_ADMIN') ?? '' },
      data: { adminGrants: { ...grants } },
    }),
  );
};

/** Everything except one action. Taking `read` away takes the whole section, as the form does. */
const everythingBut = (need: AdminNeed): AdminGrants => {
  const area = ADMIN_AREA_KEYS.find((key) => need.startsWith(`${key}:`));
  const action = ADMIN_ACTIONS.find((name) => need.endsWith(`:${name}`));
  if (area === undefined || action === undefined) {
    throw new Error(`${need} names no section`);
  }
  // The clinic list cannot be switched off under the sections that need it, so by hand.
  return need === 'clinics:read'
    ? { ...EVERY_GRANT, clinics: [] }
    : setAdminGrant(EVERY_GRANT, area, action, false);
};

describe('an internal admin reaches only the sections they were given', () => {
  beforeAll(async () => {
    // The fixture's agent has no secret, so saving it would be connecting one: `agent:write`.
    const connect = RECIPES.get('PUT /api/v1/organisations/:organisationId/sarvam-mapping');
    expect(await connect?.(await tokenFor('SUPER_ADMIN'))).toBe(200);
  });

  afterAll(async () => {
    await setGrants(EVERY_GRANT);
  });

  it('states a section for every route the matrix lets an internal admin reach', () => {
    const reachable = Object.entries(EXPECTED_CELLS)
      .filter(([, cell]) => {
        const parsed = parsePermission(cell);
        return (
          parsed !== undefined &&
          permissionScope('INTERNAL_ADMIN', parsed.resource, parsed.action) !== false
        );
      })
      .map(([key]) => key);

    expect(Object.keys(EXPECTED_SECTIONS).sort()).toEqual(reachable.sort());
  });

  for (const [key, need] of Object.entries(EXPECTED_SECTIONS)) {
    it(`${key} is closed by taking away ${need}, and by having nothing`, async () => {
      const drive = RECIPES.get(key);
      if (drive === undefined) {
        throw new Error(`no recipe for ${key}`);
      }
      const token = await tokenFor('INTERNAL_ADMIN');

      await setGrants(everythingBut(need));
      expect(await drive(token), `without ${need}`).toBe(403);
      await setGrants({});
      expect(await drive(token), 'with nothing').toBe(403);
      // The same session, given it back: the change applies to the very next request.
      await setGrants(EVERY_GRANT);
      expect(await drive(token), 'given back').not.toBe(403);
    }, 60_000);
  }
});

describe('every declared route permission is a real matrix cell and is enforced', () => {
  const declaring = getRegisteredRoutes().filter((route) => route.permission !== undefined);

  it('found at least one route declaring a permission', () => {
    expect(declaring.length).toBeGreaterThan(0);
  });

  it('declares only permissions that exist in the shared matrix', () => {
    const invalid = declaring
      .filter((route) => parsePermission(route.permission ?? '') === undefined)
      .map((route) => `${keyOf(route)} declares ${String(route.permission)}`);

    // `self:update` and `device:create` failed exactly here: neither resource exists.
    expect(invalid).toEqual([]);
  });

  it('declares exactly the cell the spec assigns each route', () => {
    const declared = Object.fromEntries(
      declaring.map((route) => [keyOf(route), String(route.permission)]),
    );

    // If a route is missing on the right, add it to EXPECTED_CELLS from its spec. If the two
    // disagree, the route or the spec is wrong, and changing EXPECTED_CELLS to match the code
    // is the one fix that is never right without a decision behind it.
    expect(declared).toEqual(EXPECTED_CELLS);
  });

  it('has a recipe for every route declaring a permission', () => {
    const withoutRecipe = declaring.filter((route) => !RECIPES.has(keyOf(route))).map(keyOf);

    // If this fails, add a recipe below that drives the new route with a bearer token.
    // Removing the `permission` field instead is correct ONLY if the route genuinely is
    // not gated by the matrix, and then the comment must say what gates it.
    expect(withoutRecipe).toEqual([]);
  });

  it('has no recipe for a route that no longer declares a permission', () => {
    const declared = new Set(declaring.map(keyOf));
    expect([...RECIPES.keys()].filter((key) => !declared.has(key))).toEqual([]);
  });

  for (const route of getRegisteredRoutes().filter(
    (candidate) => candidate.permission !== undefined,
  )) {
    const key = keyOf(route);

    const expected = EXPECTED_CELLS[key] ?? 'no expected cell stated';

    it(`${key} enforces ${expected} for all ${USER_ROLES.length} user roles`, async () => {
      const drive = RECIPES.get(key);
      // The expected answer per role comes from the hand-stated cell and the matrix, never from
      // the route's own declaration.
      const cell = parsePermission(expected);

      expect(drive).toBeDefined();
      expect(cell).toBeDefined();
      if (drive === undefined || cell === undefined) {
        return;
      }

      const wrong: string[] = [];

      for (const role of USER_ROLES) {
        const scope = permissionScope(role, cell.resource, cell.action);
        const status = await drive(await tokenFor(role));

        if (scope === false) {
          // Denied by the matrix, so the route must refuse. 403 specifically: the
          // resource is not tenant-addressed, so there is nothing to conceal with a 404.
          if (status !== 403) {
            wrong.push(`${role} is denied by the matrix but got ${status}, expected 403`);
          }
          continue;
        }

        // Granted. The status may legitimately be a 404 or a 409 for the data the recipe
        // used, so this asserts that the permission check did not reject it AND that the
        // route did not crash: a 500 says nothing about whether the role got through.
        if (status === 403 || status >= 500) {
          wrong.push(`${role} is granted "${scope}" by the matrix but got ${status}`);
        }
      }

      expect(wrong).toEqual([]);
    }, 120_000);
  }
});
