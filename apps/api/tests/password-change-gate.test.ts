import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { PASSWORD_CHANGE_REQUIRED_TYPE } from '../src/common/errors.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { CSRF_HEADER } from '../src/common/csrf.js';
import { getRegisteredRoutes, type RouteDescriptor } from '../src/common/route-registry.js';
import { jsonBody, problemBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';

/**
 * A user holding an administrator-issued temporary password reaches nothing but the
 * endpoints needed to replace it.
 *
 * D-003: there is no email provider, so a new user is created with a one-time password
 * handed over out of band and `mustChangePassword` set. Before this, the flag was read
 * from the database, returned in three response payloads, and enforced by nothing: a user
 * who ignored the prompt kept a password someone else had chosen, and possibly still
 * remembered, as a fully working credential.
 *
 * THE REGISTRY WALK IS THE POINT. Asserting the gate on the three routes that exist today
 * would pass for ever while new routes quietly skipped it. Instead every registered route
 * is checked, and a new one must either be driven here or be listed as exempt with a
 * reason. That is the same shape as `declared-permissions-are-enforced.test.ts` and
 * `phi-routes-are-audited.test.ts`.
 */

const PASSWORD = 'correct-horse-battery-staple';
/** A well-formed id that names nothing: the gate answers before any lookup. */
const GATE_ID = '00000000-0000-7000-8000-000000000000';
const app = createApp({ readiness: () => Promise.resolve() });

let org: OrganisationGraph;
let gatedEmail: string;
let clearedEmail: string;

/**
 * The four routes a gated user must still reach, each with the reason it is exempt.
 *
 * Exactly four, and the list is meant to stay that way. Adding to it is a decision about
 * what a password someone else chose, and may still remember, is allowed to do, so every
 * entry carries its reasoning. Three of these are the way into and out of the state. The
 * fourth is how the client discovers it is in the state at all.
 */
const EXEMPT = new Map<string, string>([
  ['GET /api/v1/auth/me', 'how the client discovers the state it has to resolve'],
  ['POST /api/v1/auth/change-password', 'the way out of the state'],
  ['POST /api/v1/auth/refresh', 'authenticates from the cookie, not an access token'],
  ['POST /api/v1/auth/logout', 'signing out must always be possible'],
]);

/**
 * Routes no user access token authenticates at all, each driven to prove it.
 *
 * These are NOT exemptions, and keeping them out of EXEMPT is the point. An exemption
 * says a gated user may call the route. These say a user access token is not a credential
 * here, gated or not, so there is no gate to apply and nothing a temporary password could
 * unlock. Each is driven below with a gated user's token, which is a stronger claim than
 * a comment: mounting `requireAuth` on one of them later would turn its refusal into a
 * success and fail this suite.
 *
 * PHONE SIGN-IN deserves the explicit statement, because issuing a device token is
 * privileged and a temporary password may have been read off a screen or forwarded.
 * `POST /devices/sign-in` takes an email and password, not a session, and refuses a
 * temporary password itself (D-034). The phone's own `/devices/me` routes take a device
 * token, which a user access token is not.
 */
const VOICE_TOOL_PATHS = [
  'book',
  'cancel',
  'check-availability',
  'clinic-info',
  'identify-caller',
  'lookup-patient',
  'reschedule',
] as const;

/**
 * The voice tool endpoints, which authenticate with a per-clinic secret and nothing else.
 *
 * NOT exemptions, for the reason above: a user's access token is not a credential there at
 * all, so there is no gate to apply. The proof is the same for all seven, so it is written
 * once: present a gated user's token as the bearer and watch it refused with a 401. If
 * anybody ever mounted `requireAuth` on these, that 401 would become a 200 or a 403 and
 * this suite would say so.
 *
 * The first-login gate is genuinely wrong for these routes rather than merely inapplicable.
 * It exists so a person who was handed a temporary password cannot use the product until
 * they have chosen their own. The agent has no password, and a clinic whose owner has not
 * signed in yet still has patients ringing it.
 */
const voiceToolEntries = VOICE_TOOL_PATHS.map(
  (
    path,
  ): [string, { readonly reason: string; readonly prove: (token: string) => Promise<void> }] => [
    `POST /voice/tools/${path}`,
    {
      reason: 'authenticated by the per-clinic voice tool secret; a user access token is not one',
      prove: async (token: string) => {
        const response = await request(app)
          .post(`/voice/tools/${path}`)
          .set('Authorization', `Bearer ${token}`)
          .send({});

        expect(response.status).toBe(401);
      },
    },
  ],
);

/**
 * The CallFlow phone's own routes (D-034), which authenticate with a device token and
 * nothing else. NOT exemptions, for the same reason as the voice tools: a user access token
 * is not a credential there, so the proof is that one is refused with a 401.
 */
const DEVICE_APP_ROUTES = [
  ['PUT', '/api/v1/devices/me', '/api/v1/devices/me'],
  ['POST', '/api/v1/devices/me/sign-out', '/api/v1/devices/me/sign-out'],
  ['GET', '/api/v1/devices/me/ai-hours', '/api/v1/devices/me/ai-hours'],
  ['POST', '/api/v1/devices/me/ai-hours', '/api/v1/devices/me/ai-hours'],
  [
    'PATCH',
    '/api/v1/devices/me/ai-hours/:aiHoursId',
    '/api/v1/devices/me/ai-hours/00000000-0000-7000-8000-000000000000',
  ],
  [
    'DELETE',
    '/api/v1/devices/me/ai-hours/:aiHoursId',
    '/api/v1/devices/me/ai-hours/00000000-0000-7000-8000-000000000000?version=1',
  ],
] as const;

const deviceAppEntries = DEVICE_APP_ROUTES.map(
  ([method, path, url]): [
    string,
    { readonly reason: string; readonly prove: (token: string) => Promise<void> },
  ] => [
    `${method} ${path}`,
    {
      reason: 'authenticated by a CallFlow device token; a user access token is not one',
      prove: async (token: string) => {
        const agent = request(app);
        const call =
          method === 'GET'
            ? agent.get(url)
            : method === 'PUT'
              ? agent.put(url)
              : method === 'PATCH'
                ? agent.patch(url)
                : method === 'DELETE'
                  ? agent.delete(url)
                  : agent.post(url);
        const response = await call.set('Authorization', `Bearer ${token}`).send({});

        expect(response.status).toBe(401);
      },
    },
  ],
);

const NO_USER_SESSION = new Map<
  string,
  { readonly reason: string; readonly prove: (token: string, email: string) => Promise<void> }
>([
  [
    'POST /api/v1/auth/login',
    {
      reason: 'the credential exchange itself: no access token is presented',
      prove: async (token, email) => {
        // Presenting a gated token alongside valid credentials cannot launder it. The
        // header is ignored, and the session issued is still a gated one.
        const response = await request(app)
          .post('/api/v1/auth/login')
          .set('Authorization', `Bearer ${token}`)
          .send({ email, password: PASSWORD });

        expect(response.status).toBe(200);
        expect(jsonBody<{ mustChangePassword: boolean }>(response).mustChangePassword).toBe(true);
      },
    },
  ],
  [
    'POST /api/v1/devices/sign-in',
    {
      reason: 'a credential exchange, which ignores an Authorization header',
      prove: async (token, email) => {
        // The header is ignored, and the credentials are checked on their own merits: this
        // user is not a clinic owner, so the phone is refused rather than signed in.
        const response = await request(app)
          .post('/api/v1/devices/sign-in')
          .set('Authorization', `Bearer ${token}`)
          .send({
            email,
            password: PASSWORD,
            installId: 'gate-install-0001',
            device: {
              manufacturer: 'Test',
              model: 'Phone',
              androidVersion: '14',
              appVersion: '1.0.0',
            },
            sims: [],
          });

        expect(response.status).toBe(403);
      },
    },
  ],
  ...deviceAppEntries,
  ...voiceToolEntries,
  [
    'POST /webhooks/sarvam/:secret',
    {
      reason: 'authenticated by the secret in its own URL path (D-006); no token is read',
      prove: async (token: string) => {
        /**
         * A gated user's token in the header changes nothing, because the URL is the
         * credential. The 404 is for the secret `not-a-secret-at-all` matching no clinic,
         * which is the same answer any wrong URL gets.
         */
        const response = await request(app)
          .post('/webhooks/sarvam/not-a-secret-at-all-but-long-enough')
          .set('Authorization', `Bearer ${token}`)
          .send({ interaction_id: '20261102/gate' });

        expect(response.status).toBe(404);
      },
    },
  ],
]);

/** Drives one route as the holder of `token`, returning the status. */
const RECIPES = new Map<string, (token: string) => Promise<number>>([
  [
    'GET /api/v1/audit-logs',
    async (token) =>
      (await request(app).get('/api/v1/audit-logs').set('Authorization', `Bearer ${token}`)).status,
  ],
  /**
   * The dashboard's view of the clinic's phones (D-034) and the clinic's AI hours (D-042). A
   * temporary password may not list, sign out or change a phone, or read or change the hours. The gate answers before the body is
   * read, so the ids need not exist.
   */
  [
    'GET /api/v1/devices',
    async (token) =>
      (await request(app).get('/api/v1/devices').set('Authorization', `Bearer ${token}`)).status,
  ],
  [
    'GET /api/v1/devices/:deviceId',
    async (token) =>
      (await request(app).get(`/api/v1/devices/${GATE_ID}`).set('Authorization', `Bearer ${token}`))
        .status,
  ],
  [
    'POST /api/v1/devices/:deviceId/sign-out',
    async (token) =>
      (
        await request(app)
          .post(`/api/v1/devices/${GATE_ID}/sign-out`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'PUT /api/v1/devices/:deviceId/call-routing',
    async (token) =>
      (
        await request(app)
          .put(`/api/v1/devices/${GATE_ID}/call-routing`)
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
      (await request(app).post('/api/v1/ai-hours').set('Authorization', `Bearer ${token}`).send({}))
        .status,
  ],
  [
    'PATCH /api/v1/ai-hours/:aiHoursId',
    async (token) =>
      (
        await request(app)
          .patch(`/api/v1/ai-hours/${GATE_ID}`)
          .set('Authorization', `Bearer ${token}`)
          .send({})
      ).status,
  ],
  [
    'DELETE /api/v1/ai-hours/:aiHoursId',
    async (token) =>
      (
        await request(app)
          .delete(`/api/v1/ai-hours/${GATE_ID}?version=1`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'PUT /api/v1/ai-hours/:aiHoursId/removed-sims/:simId',
    async (token) =>
      (
        await request(app)
          .put(`/api/v1/ai-hours/${GATE_ID}/removed-sims/${GATE_ID}`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'DELETE /api/v1/ai-hours/:aiHoursId/removed-sims/:simId',
    async (token) =>
      (
        await request(app)
          .delete(`/api/v1/ai-hours/${GATE_ID}/removed-sims/${GATE_ID}`)
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    // A temporary password must not be enough to fetch the app, which is the step before
    // signing a phone in to the clinic.
    'GET /api/v1/devices/android-apk-url',
    async (token) =>
      (
        await request(app)
          .get('/api/v1/devices/android-apk-url')
          .set('Authorization', `Bearer ${token}`)
      ).status,
  ],
  [
    'POST /api/v1/support-sessions',
    async (token) =>
      (
        await request(app)
          .post('/api/v1/support-sessions')
          .set('Authorization', `Bearer ${token}`)
          .send({ organisationId: org.organisationId, reason: 'checking a booking problem' })
      ).status,
  ],

  /**
   * Clinic configuration. A gated user may not read or change a clinic, which is worth
   * stating rather than assuming: a temporary password is handed over out of band and may
   * have been read off a screen or forwarded, and these routes expose every clinic on the
   * platform plus the Sarvam mapping that authenticates its agent.
   *
   * THE BODIES ARE DELIBERATELY MINIMAL, which is safe here and would not be in the
   * permission guard. `requirePasswordChangeComplete` runs before `validate` on every one of
   * these routes, so the gate answers first and the body is never parsed. If that order were
   * ever reversed, these would start returning 400 instead of 403 and this suite would fail,
   * which is the behaviour worth having.
   */
  ...clinicConfigurationRecipes(),

  /**
   * Patients and appointments: the first PHI routes to reach this guard.
   *
   * A temporary password is handed over out of band, so it may have been read off a screen,
   * forwarded in a message, or typed by someone standing beside the person it was meant for.
   * Patient records are the last thing it should open, which is why these are driven rather
   * than assumed.
   *
   * THE BODIES ARE MINIMAL for the same reason as the clinic configuration ones above:
   * `requirePasswordChangeComplete` runs before `validate`, so the gate answers first and the
   * body is never parsed. If that order were ever reversed these would return 400 and this
   * suite would fail, which is exactly the signal worth having.
   */
  ...patientAndAppointmentRecipes(),
]);

/** One recipe per patient, appointment and call route, built from a table. */
function patientAndAppointmentRecipes(): readonly [string, (token: string) => Promise<number>][] {
  const patients = '/api/v1/patients';
  const appointments = '/api/v1/appointments';
  const calls = '/api/v1/calls';
  const patientId = () => org.ids.patients ?? '';
  const appointmentId = () => org.ids.appointments ?? '';
  const callId = () => org.ids.calls ?? '';

  const routes: readonly {
    readonly method: 'get' | 'post' | 'patch' | 'put' | 'delete';
    readonly registered: string;
    readonly path: () => string;
  }[] = [
    { method: 'get', registered: patients, path: () => patients },
    { method: 'get', registered: `${patients}/summary`, path: () => `${patients}/summary` },
    { method: 'post', registered: patients, path: () => patients },
    {
      method: 'get',
      registered: `${patients}/:patientId`,
      path: () => `${patients}/${patientId()}`,
    },
    {
      method: 'patch',
      registered: `${patients}/:patientId`,
      path: () => `${patients}/${patientId()}`,
    },
    { method: 'get', registered: appointments, path: () => appointments },
    { method: 'post', registered: appointments, path: () => appointments },
    { method: 'get', registered: `${appointments}/agenda`, path: () => `${appointments}/agenda` },
    {
      method: 'get',
      registered: `${appointments}/availability`,
      path: () => `${appointments}/availability`,
    },
    {
      method: 'get',
      registered: `${appointments}/:appointmentId`,
      path: () => `${appointments}/${appointmentId()}`,
    },
    {
      method: 'post',
      registered: `${appointments}/:appointmentId/cancel`,
      path: () => `${appointments}/${appointmentId()}/cancel`,
    },
    {
      method: 'patch',
      registered: `${appointments}/:appointmentId`,
      path: () => `${appointments}/${appointmentId()}`,
    },
    {
      method: 'post',
      registered: `${appointments}/:appointmentId/correction`,
      path: () => `${appointments}/${appointmentId()}/correction`,
    },
    {
      method: 'post',
      registered: `${appointments}/:appointmentId/reschedule`,
      path: () => `${appointments}/${appointmentId()}/reschedule`,
    },
    {
      method: 'post',
      registered: `${appointments}/:appointmentId/status`,
      path: () => `${appointments}/${appointmentId()}/status`,
    },
    // Closing a visit (D-024): a temporary password records no prescription and reads none.
    {
      method: 'post',
      registered: `${appointments}/:appointmentId/prescription`,
      path: () => `${appointments}/${appointmentId()}/prescription`,
    },
    {
      method: 'post',
      registered: `${appointments}/:appointmentId/visit`,
      path: () => `${appointments}/${appointmentId()}/visit`,
    },
    // A visit's bill (D-031): a temporary password corrects no charges.
    {
      method: 'put',
      registered: `${appointments}/:appointmentId/charges`,
      path: () => `${appointments}/${appointmentId()}/charges`,
    },
    {
      method: 'get',
      registered: `${appointments}/:appointmentId/charges/history`,
      path: () => `${appointments}/${appointmentId()}/charges/history`,
    },
    {
      method: 'get',
      registered: '/api/v1/prescriptions/:prescriptionId/file-url',
      path: () => `/api/v1/prescriptions/${appointmentId()}/file-url`,
    },
    // A patient's previous reports (D-028): gated exactly as a prescription file is.
    {
      method: 'post',
      registered: `${patients}/:patientId/reports`,
      path: () => `${patients}/${patientId()}/reports`,
    },
    {
      method: 'get',
      registered: `${patients}/:patientId/reports`,
      path: () => `${patients}/${patientId()}/reports`,
    },
    {
      method: 'get',
      registered: '/api/v1/patient-reports/:reportId/file-url',
      path: () => `/api/v1/patient-reports/${patientId()}/file-url`,
    },
    // Importing patients (D-030): a temporary password adds nobody and reads no template.
    { method: 'post', registered: `${patients}/import`, path: () => `${patients}/import` },
    {
      method: 'get',
      registered: `${patients}/import-template`,
      path: () => `${patients}/import-template`,
    },
    // Reports (D-029): a temporary password reads no report and exports none.
    {
      method: 'get',
      registered: '/api/v1/reports/:type',
      path: () => '/api/v1/reports/patients?from=2026-11-01&to=2026-11-30',
    },
    {
      method: 'get',
      registered: '/api/v1/reports/:type/pdf',
      path: () => '/api/v1/reports/patients/pdf?from=2026-11-01&to=2026-11-30',
    },
    {
      method: 'get',
      registered: '/api/v1/reports/:type/xlsx',
      path: () => '/api/v1/reports/patients/xlsx?from=2026-11-01&to=2026-11-30',
    },
    {
      method: 'get',
      registered: '/api/v1/analytics/overview',
      path: () => '/api/v1/analytics/overview',
    },
    {
      method: 'get',
      registered: '/api/v1/analytics/figures',
      path: () => '/api/v1/analytics/figures',
    },
    {
      method: 'get',
      registered: '/api/v1/platform/agents',
      path: () => '/api/v1/platform/agents',
    },
    // D-050: the ClinicAI team.
    {
      method: 'get',
      registered: '/api/v1/platform/me/permissions',
      path: () => '/api/v1/platform/me/permissions',
    },
    {
      method: 'get',
      registered: '/api/v1/platform/team',
      path: () => '/api/v1/platform/team',
    },
    {
      method: 'post',
      registered: '/api/v1/platform/team',
      path: () => '/api/v1/platform/team',
    },
    {
      method: 'patch',
      registered: '/api/v1/platform/team/:userId',
      path: () => `/api/v1/platform/team/${GATE_ID}`,
    },
    {
      method: 'delete',
      registered: '/api/v1/platform/team/:userId',
      path: () => `/api/v1/platform/team/${GATE_ID}`,
    },
    {
      method: 'post',
      registered: '/api/v1/platform/team/:userId/password',
      path: () => `/api/v1/platform/team/${GATE_ID}/password`,
    },
    {
      method: 'get',
      registered: '/api/v1/audit-logs/activity',
      path: () => '/api/v1/audit-logs/activity',
    },
    // D-044: the clinic's Activity log.
    {
      method: 'get',
      registered: '/api/v1/change-history',
      path: () => '/api/v1/change-history',
    },
    // The call history is as gated as everything else: a user holding a temporary password
    // reads nothing, including the call that came in while they were being set up.
    { method: 'get', registered: calls, path: () => calls },
    { method: 'get', registered: `${calls}/:callId`, path: () => `${calls}/${callId()}` },
    {
      method: 'get',
      registered: `${calls}/:callId/recording-url`,
      path: () => `${calls}/${callId()}/recording-url`,
    },
  ];

  return routes.map(
    (route) =>
      [
        `${route.method.toUpperCase()} ${route.registered}`,
        async (token: string) =>
          (
            await request(app)
              [route.method](route.path())
              .set('Authorization', `Bearer ${token}`)
              .send({})
          ).status,
      ] as const,
  );
}

/**
 * One recipe per clinic configuration route, built from a table rather than written out
 * fifteen times.
 *
 * The keys must match the registry exactly, and `accounts for every registered route`
 * above is what catches a drift between this list and the real one.
 */
function clinicConfigurationRecipes(): readonly [string, (token: string) => Promise<number>][] {
  const base = '/api/v1/organisations';
  const id = () => org.organisationId;

  const routes: readonly {
    readonly method: 'get' | 'post' | 'patch' | 'put';
    readonly registered: string;
    readonly path: () => string;
  }[] = [
    { method: 'get', registered: base, path: () => base },
    { method: 'post', registered: base, path: () => base },
    { method: 'get', registered: `${base}/:organisationId`, path: () => `${base}/${id()}` },
    { method: 'patch', registered: `${base}/:organisationId`, path: () => `${base}/${id()}` },
    {
      method: 'put',
      registered: `${base}/:organisationId/profile`,
      path: () => `${base}/${id()}/profile`,
    },
    {
      method: 'put',
      registered: `${base}/:organisationId/hours`,
      path: () => `${base}/${id()}/hours`,
    },
    {
      method: 'put',
      registered: `${base}/:organisationId/booking-policy`,
      path: () => `${base}/${id()}/booking-policy`,
    },
    {
      method: 'put',
      registered: `${base}/:organisationId/agent-profile`,
      path: () => `${base}/${id()}/agent-profile`,
    },
    {
      method: 'put',
      registered: `${base}/:organisationId/telephony`,
      path: () => `${base}/${id()}/telephony`,
    },
    // The weekly report (D-048): a temporary password reads, changes and sends none of it.
    {
      method: 'get',
      registered: `${base}/:organisationId/weekly-report`,
      path: () => `${base}/${id()}/weekly-report`,
    },
    {
      method: 'put',
      registered: `${base}/:organisationId/weekly-report`,
      path: () => `${base}/${id()}/weekly-report`,
    },
    {
      method: 'post',
      registered: `${base}/:organisationId/weekly-report/test`,
      path: () => `${base}/${id()}/weekly-report/test`,
    },
    {
      method: 'put',
      registered: `${base}/:organisationId/faqs`,
      path: () => `${base}/${id()}/faqs`,
    },
    {
      method: 'put',
      registered: `${base}/:organisationId/sarvam-mapping`,
      path: () => `${base}/${id()}/sarvam-mapping`,
    },
    {
      method: 'get',
      registered: `${base}/:organisationId/prompt-preview`,
      path: () => `${base}/${id()}/prompt-preview`,
    },
    {
      method: 'get',
      registered: `${base}/:organisationId/users`,
      path: () => `${base}/${id()}/users`,
    },
    {
      method: 'post',
      registered: `${base}/:organisationId/owners`,
      path: () => `${base}/${id()}/owners`,
    },
    {
      method: 'post',
      registered: `${base}/:organisationId/services`,
      path: () => `${base}/${id()}/services`,
    },
    {
      method: 'patch',
      registered: `${base}/:organisationId/services/:serviceId`,
      path: () => `${base}/${id()}/services/${org.ids.services ?? ''}`,
    },
    {
      method: 'post',
      registered: `${base}/:organisationId/doctors`,
      path: () => `${base}/${id()}/doctors`,
    },
    {
      method: 'patch',
      registered: `${base}/:organisationId/doctors/:doctorId`,
      path: () => `${base}/${id()}/doctors/${org.ids.doctors ?? ''}`,
    },
    {
      method: 'get',
      registered: `${base}/:organisationId/doctors/:doctorId/hours`,
      path: () => `${base}/${id()}/doctors/${org.ids.doctors ?? ''}/hours`,
    },
    {
      method: 'put',
      registered: `${base}/:organisationId/doctors/:doctorId/hours`,
      path: () => `${base}/${id()}/doctors/${org.ids.doctors ?? ''}/hours`,
    },
  ];

  return routes.map(
    (route) =>
      [
        `${route.method.toUpperCase()} ${route.registered}`,
        async (token: string) =>
          (await request(app)[route.method](route.path()).set('Authorization', `Bearer ${token}`))
            .status,
      ] as const,
  );
}

const keyOf = (route: RouteDescriptor): string => `${route.method.toUpperCase()} ${route.path}`;

const createUser = async (
  label: string,
  mustChangePassword: boolean,
  role: 'CLINIC_OWNER' | 'SUPER_ADMIN',
): Promise<string> => {
  const email = `gate.${label}.${Date.now()}@test.invalid`;
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), (tx) =>
    tx.user.create({
      data: {
        id: uuidV7(),
        organisationId: role === 'SUPER_ADMIN' ? null : org.organisationId,
        email,
        passwordHash,
        fullName: `Gate ${label}`,
        role,
        status: 'ACTIVE',
        mustChangePassword,
      },
    }),
  );

  return email;
};

const tokenFor = async (email: string): Promise<string> => {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: PASSWORD });

  expect(response.status).toBe(200);
  return jsonBody<{ accessToken: string }>(response).accessToken;
};

beforeAll(async () => {
  await asPlatform(ownerClient(), async (tx) => {
    org = await createOrganisationGraph(tx, 'PasswordGate');
  });

  // SUPER_ADMIN, because it is the only role the matrix grants every route driven here.
  // A gated CLINIC_OWNER would be refused by the permission check on some of them, and a
  // 403 for the wrong reason would make this suite pass without proving anything.
  gatedEmail = await createUser('gated', true, 'SUPER_ADMIN');
  clearedEmail = await createUser('cleared', false, 'SUPER_ADMIN');
}, 180_000);

afterAll(async () => {
  await disconnectAll();
});

describe('every authenticated route is gated until the temporary password is changed', () => {
  const routes = getRegisteredRoutes();

  it('accounts for every registered route', () => {
    const unaccounted = routes
      .map(keyOf)
      .filter((key) => !RECIPES.has(key) && !EXEMPT.has(key) && !NO_USER_SESSION.has(key));

    /**
     * If this fails, a route was added without deciding whether a user holding a
     * temporary password may call it. Add a RECIPES entry that drives it with a bearer
     * token and expects a refusal, a NO_USER_SESSION entry that proves a user access
     * token is not a credential there, or, if a gated user genuinely must reach it, an
     * EXEMPT entry with the reason. Do not delete the route from the registry to make
     * this pass.
     */
    expect(unaccounted).toEqual([]);
  });

  it('exempts only the four routes needed to leave the state', () => {
    /**
     * The count is asserted, not just the contents, so widening the list is a visible
     * decision rather than one line added to a map during an unrelated change.
     */
    expect([...EXEMPT.keys()].sort()).toEqual([
      'GET /api/v1/auth/me',
      'POST /api/v1/auth/change-password',
      'POST /api/v1/auth/logout',
      'POST /api/v1/auth/refresh',
    ]);
  });

  it('gives a gated user no credential on the routes that take no user session', async () => {
    // A user of its own, because the shared gated user's password is changed further down
    // and these proofs sign in with it.
    const email = await createUser('nosession', true, 'SUPER_ADMIN');
    const token = await tokenFor(email);

    for (const { prove } of NO_USER_SESSION.values()) {
      await prove(token, email);
    }
  });

  it('refuses a gated user on every non-exempt route', async () => {
    const token = await tokenFor(gatedEmail);

    for (const [key, drive] of RECIPES) {
      expect(await drive(token), `${key} did not refuse a gated user`).toBe(403);
    }
  });

  it('answers with a type the client can act on, not a generic forbidden', async () => {
    const token = await tokenFor(gatedEmail);

    const response = await request(app)
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${token}`);

    // The client routes to the password-change screen off this type. A generic 403 would
    // be a dead end, which is why this is its own error class.
    expect(problemBody(response).type).toBe(PASSWORD_CHANGE_REQUIRED_TYPE);
    expect(problemBody(response).detail).toBe(
      'Please change your temporary password before continuing.',
    );
  });

  it('lets the same user through once the password is changed', async () => {
    const token = await tokenFor(gatedEmail);

    // The way out of the state, which must work while the gate is closed.
    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: PASSWORD, newPassword: 'a-replacement-password-long-enough' });

    expect(changed.status).toBe(204);

    // A fresh token, because changing the password revoked every session. The new one
    // carries pwd=false, which is what opens the gate.
    const after = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: gatedEmail, password: 'a-replacement-password-long-enough' });

    expect(after.status).toBe(200);
    expect(jsonBody<{ mustChangePassword: boolean }>(after).mustChangePassword).toBe(false);

    const response = await request(app)
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${jsonBody<{ accessToken: string }>(after).accessToken}`);

    expect(response.status).toBe(200);
  });

  it('does not gate a user who never had a temporary password', async () => {
    const token = await tokenFor(clearedEmail);

    expect(
      (await request(app).get('/api/v1/audit-logs').set('Authorization', `Bearer ${token}`)).status,
    ).toBe(200);
  });

  it('lets a gated user read /me and sign out', async () => {
    const email = await createUser('exempt', true, 'SUPER_ADMIN');
    const session = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD });

    const token = jsonBody<{ accessToken: string }>(session).accessToken;

    // /me is how the client learns it must change the password at all.
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(jsonBody<{ mustChangePassword: boolean }>(me).mustChangePassword).toBe(true);

    expect((await request(app).post('/api/v1/auth/logout').set(CSRF_HEADER, '1')).status).toBe(204);
  });
});
