import { describe, expect, it } from 'vitest';
import userEvent from '@testing-library/user-event';
import { screen } from '@testing-library/react';
import { isPermitted, roleBelongsInAudience, USER_ROLES, type Role } from '@clinicai/shared';
import { renderWith, stubClient, user } from '../test-support/harness';
import { CLINIC_NAV, landingPath } from './navigation';
import { AppRoutes } from './routes';

/**
 * Who reaches which page, driven from the permission matrix.
 *
 * THIS IS THE "GRANTED REACHES IT, DENIED DOES NOT" REQUIREMENT, at the interface level.
 * The sign-in feature adds no route that declares a matrix permission, so the API's
 * registry-walking guard has nothing new to check; this and `navigation.test.ts` are what
 * satisfy it instead. Every case is derived from `isPermitted` rather than listed, so a
 * permission change moves the test with the product instead of leaving a stale expectation
 * somebody will "fix" by copying whatever the code now does.
 *
 * NONE OF IT IS A SECURITY TEST. The API refuses the data regardless; what is under test is
 * whether the product explains itself or shows a broken screen.
 */

const signedIn = (role: Role) => stubClient({ user: user(role), bootSucceeds: true });

describe('the landing route', () => {
  it.each(USER_ROLES)('puts %s on a page their role can actually read', async (role) => {
    renderWith(<AppRoutes />, signedIn(role), ['/']);

    const expected = landingPath(CLINIC_NAV, role);
    const item = CLINIC_NAV.find((candidate) => candidate.path === expected);

    if (item === undefined) {
      expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument();
      return;
    }

    expect(await screen.findByRole('heading', { name: item.label })).toBeInTheDocument();
  });

  it('does not land STAFF on the overview, which analytics denies them', async () => {
    renderWith(<AppRoutes />, signedIn('STAFF'), ['/']);

    // The concrete consequence of computing the landing route. A constant /dashboard here
    // would show every staff member the no-access page at every sign-in.
    expect(await screen.findByRole('heading', { name: 'Appointments' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Dashboard' })).not.toBeInTheDocument();
  });
});

describe('every page, for every role', () => {
  // USER_ROLES: no session can carry the voice agent's role, so rendering a page for it
  // would be testing a state the application cannot reach. `navigation.test.ts` asserts
  // that it has no menu at all.
  const cases = USER_ROLES.flatMap((role) => CLINIC_NAV.map((item) => ({ role, item })));

  it.each(cases)('$role at $item.path', async ({ role, item }) => {
    renderWith(<AppRoutes />, signedIn(role), [item.path]);

    if (roleBelongsInAudience(role, 'clinic') && isPermitted(role, item.resource, item.action)) {
      expect(await screen.findByRole('heading', { name: item.label })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'No access' })).not.toBeInTheDocument();
      return;
    }

    // Typing the path of a hidden page is not stopped: it is explained. A silent bounce
    // reads as a bug and hides the situation from the one person who can resolve it.
    expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: item.label })).not.toBeInTheDocument();
  });
});

describe('the sidebar', () => {
  it('shows a DOCTOR no link to the settings they may not read', async () => {
    renderWith(<AppRoutes />, signedIn('DOCTOR'), ['/']);
    await screen.findByRole('navigation', { name: 'Main' });

    const links = screen.getAllByRole('link').map((link) => link.textContent);

    expect(links).not.toContain('Clinic Settings');
    expect(links).not.toContain('Reminders');
    expect(links).toContain('Appointments');
  });

  it('names the role, so a user can see which account they are in', async () => {
    renderWith(<AppRoutes />, signedIn('CLINIC_MANAGER'), ['/']);

    expect(await screen.findByText('Clinic manager')).toBeInTheDocument();
  });
});

describe('a platform session restored from the admin console', () => {
  // Both applications share the API's refresh cookie, so this session never met the
  // dashboard's sign-in check. Each page used to render and then fail every data call
  // with "Name the clinic this request is about".
  it.each(['SUPER_ADMIN', 'INTERNAL_ADMIN'] as const)(
    'shows %s the explanation on a page whose matrix cell it holds',
    async (role) => {
      expect(isPermitted(role, 'appointments', 'read')).toBe(true);

      renderWith(<AppRoutes />, signedIn(role), ['/appointments']);

      expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Appointments' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Appointments' })).not.toBeInTheDocument();
    },
  );
});

describe('a session that is still being restored', () => {
  it('shows neither the dashboard nor the sign-in form', () => {
    // The boot refresh has not answered yet. On a cold load there is no access token,
    // because it only ever lived in memory, but the cookie may still be good: showing
    // sign-in here would flash it at everyone who reloads the page and then navigate away.
    renderWith(<AppRoutes />, signedIn('CLINIC_OWNER'), ['/dashboard']);

    expect(screen.getByRole('status', { name: 'Restoring your session' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument();
  });
});

describe('a user holding a temporary password', () => {
  it('is redirected off every page in the shell', async () => {
    const stub = stubClient({ user: user('CLINIC_OWNER', true), bootSucceeds: true });
    renderWith(<AppRoutes />, stub, ['/patients']);

    expect(
      await screen.findByRole('heading', { name: 'Choose a new password' }),
    ).toBeInTheDocument();
  });
});

describe('an unknown path', () => {
  it('goes to the landing route rather than a blank screen', async () => {
    renderWith(<AppRoutes />, signedIn('CLINIC_OWNER'), ['/not-a-page']);

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
  });

  it('takes a link saved before the rename, /overview, to the dashboard', async () => {
    renderWith(<AppRoutes />, signedIn('CLINIC_OWNER'), ['/overview']);

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
  });
});

describe('signing out', () => {
  it('returns to the form without claiming the session expired', async () => {
    const stub = signedIn('CLINIC_OWNER');
    renderWith(<AppRoutes />, stub, ['/']);

    // Sign-out lives in the account menu now, behind the name in the header, which is where
    // the design's chevron says a menu is.
    await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Logout' }));

    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(stub.calls.logout).toBe(1);
    // Deliberate, so no expiry note. That note is only for a session that ended on its own.
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
