import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { READ_ONLY_GRANTS, USER_ROLES, allowsAdmin, type Role } from '@clinicai/shared';
import { FORBIDDEN_TYPE, type ApiClient } from '@clinicai/api-client';
import { problem, renderWith, stubClient, user } from '../test-support/harness';
import type { Allows } from '../lib/useCan';
import { ADMIN_NAV, landingPath } from './navigation';
import { AppRoutes } from './routes';

/**
 * The clinic API is stubbed, because "/clinics" is a real screen now rather than a
 * placeholder and would otherwise attempt a live request from jsdom.
 *
 * This file is about WHO REACHES WHICH PAGE, so the clinic list only needs to render. Its
 * own behaviour is covered in `features/clinics/clinics.test.tsx`.
 */
vi.mock('../lib/clinicsApi', () => ({
  clinicsApi: { list: () => Promise.resolve({ items: [], nextCursor: null }) },
}));

/**
 * Who reaches which page in the admin console, driven from `allowsAdmin`, which is the same rule
 * the sidebar and `useCan` use.
 *
 * The clinic-role cases are the interesting ones here. In the dashboard no current role is shut
 * out entirely; in this console all four are, so the no-access path is exercised by the product's
 * real shape rather than by a contrived fixture.
 */

const signedIn = (role: Role) =>
  stubClient({
    user: user(role),
    bootSucceeds: true,
    answers: {
      '/audit-logs/activity': { items: [], nextCursor: null },
      '/platform/team': { items: [] },
    },
  });

const accessOf =
  (role: Role): Allows =>
  (section, action) =>
    allowsAdmin(role, READ_ONLY_GRANTS, section, action);

describe('the landing route', () => {
  // USER_ROLES: no session can carry the voice agent's role, so there is no render of the
  // console to test for it. `navigation.test.ts` asserts it reaches no menu item.
  it.each(USER_ROLES)('puts %s on a page their role can read, or explains', async (role) => {
    renderWith(<AppRoutes />, signedIn(role), ['/']);

    const expected = landingPath(ADMIN_NAV, accessOf(role));
    const item = ADMIN_NAV.find((candidate) => candidate.path === expected);

    if (item === undefined) {
      expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument();
      // Named plainly, and pointing at the other application rather than leaving them stuck.
      expect(screen.getByText(/clinic dashboard instead/)).toBeInTheDocument();
      return;
    }

    expect(await screen.findByRole('heading', { name: item.label })).toBeInTheDocument();
  });
});

describe('every page, for every role', () => {
  const cases = USER_ROLES.flatMap((role) => ADMIN_NAV.map((item) => ({ role, item })));

  it.each(cases)('$role at $item.path', async ({ role, item }) => {
    renderWith(<AppRoutes />, signedIn(role), [item.path]);

    if (accessOf(role)(item.section, 'read')) {
      expect(await screen.findByRole('heading', { name: item.label })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'No access' })).not.toBeInTheDocument();
      return;
    }

    expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: item.label })).not.toBeInTheDocument();
  });
});

describe('an internal admin and what they were given', () => {
  it('is told to ask when that is nothing yet', async () => {
    renderWith(
      <AppRoutes />,
      stubClient({ user: user('INTERNAL_ADMIN'), bootSucceeds: true, grants: {} }),
      ['/'],
    );

    expect(await screen.findByText(/You have not been given any section yet/)).toBeVisible();
  });

  it('is offered another try when it could not be read, rather than told "no access"', async () => {
    const stub = stubClient({ user: user('INTERNAL_ADMIN'), bootSucceeds: true });
    const { request } = stub.client;
    let down = true;
    const client: ApiClient = {
      ...stub.client,
      request: (path, ...rest) =>
        down && path.endsWith('/me/permissions')
          ? Promise.reject(problem(403, FORBIDDEN_TYPE, 'Not now.'))
          : request(path, ...rest),
    };
    renderWith(<AppRoutes />, { ...stub, client }, ['/']);

    expect(await screen.findByText('Your access could not be loaded.')).toBeVisible();
    down = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Clinics' })).toBeVisible();
  });
});

describe('the shell', () => {
  it('marks itself as the admin console so the two are not confused', async () => {
    renderWith(<AppRoutes />, signedIn('SUPER_ADMIN'), ['/']);

    // The accent differs too, but a colour is not something a user can be told. The word is.
    expect(await screen.findByText('Admin')).toBeInTheDocument();
  });
});

describe('a clinic account at the console sign-in', () => {
  it('is told to use the dashboard rather than signed in', async () => {
    const stub = stubClient({
      loginError: problem(
        403,
        FORBIDDEN_TYPE,
        'This account is for the ClinicAI clinic dashboard. Please sign in there instead.',
      ),
    });
    renderWith(<AppRoutes />, stub, ['/sign-in']);

    const typist = userEvent.setup();
    await typist.type(await screen.findByLabelText('Email address'), 'owner@clinic.example');
    await typist.type(screen.getByLabelText('Password'), 'password');
    await typist.click(screen.getByRole('button', { name: 'Sign in' }));

    /**
     * Refused by the API before a token is issued, which is the point of the audience
     * field: checking in the front end alone would leave a valid refresh cookie set for a
     * session this application then rejects. ADR-0001 records that this is user experience
     * and defence in depth, not the boundary; the matrix is the boundary.
     */
    expect(await screen.findByRole('alert')).toHaveTextContent('clinic dashboard');
  });
});

describe('the sign-in screen', () => {
  it('names this application, so a user knows which one they are at', async () => {
    renderWith(<AppRoutes />, stubClient(), ['/sign-in']);

    expect(await screen.findByText('ClinicAI admin console')).toBeInTheDocument();
  });
});
