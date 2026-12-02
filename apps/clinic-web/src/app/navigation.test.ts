import { describe, expect, it } from 'vitest';
import {
  PERMISSIONS,
  USER_ROLES,
  isPermitted,
  roleBelongsInAudience,
  type Role,
} from '@clinicai/shared';
import { CLINIC_NAV, landingPath, visibleNavigation } from './navigation';

/**
 * The menu against the permission matrix, for all six roles.
 *
 * WHY THIS SUITE CARRIES WEIGHT. The sign-in feature exposes no matrix permission of its
 * own: no route it adds declares one, so the registry-walking guard in the API
 * (`declared-permissions-are-enforced.test.ts`) has nothing new to assert. The requirement
 * that a granted role reaches a thing and a denied role does not is satisfied here instead,
 * by driving the real `PERMISSIONS` table rather than a fixture of it. It is stated in
 * docs/features/sign-in.md so a later reader does not think the requirement was skipped.
 *
 * Every expectation is DERIVED from the matrix, never transcribed from it. A test that
 * hardcoded "STAFF sees six items" would have to be edited whenever a permission changed,
 * and the natural way to make it pass again is to copy whatever the code now does, which
 * is how a test stops testing anything.
 */

const label = (role: Role) => role;

describe('every item is governed by a real matrix cell', () => {
  it.each(CLINIC_NAV)('$label reads $resource:$action', (item) => {
    // A typo in a resource name would otherwise make an item invisible to everyone, which
    // looks like a permission decision rather than a mistake.
    expect(PERMISSIONS[item.resource]).toBeDefined();
  });
});

describe('visibleNavigation agrees with the matrix for every role', () => {
  it.each(USER_ROLES)('%s sees exactly the clinic items it is permitted', (role) => {
    const visible = visibleNavigation(CLINIC_NAV, role);

    for (const item of CLINIC_NAV) {
      const permitted =
        roleBelongsInAudience(role, 'clinic') && isPermitted(role, item.resource, item.action);
      expect(
        visible.includes(item),
        `${label(role)} ${permitted ? 'should' : 'should not'} see ${item.label}`,
      ).toBe(permitted);
    }
  });

  it('keeps the declared order rather than the matrix order', () => {
    const visible = visibleNavigation(CLINIC_NAV, 'CLINIC_OWNER');
    // Compared by path rather than by identity: `visibleNavigation` returns the widened
    // `NavItem`, and `indexOf` on the `as const` array wants the literal member type.
    const positions = visible.map((item) =>
      CLINIC_NAV.findIndex((candidate) => candidate.path === item.path),
    );

    // The sidebar order is a design decision from the prototype. Filtering must not
    // reorder it.
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });
});

describe('the specific denials that shape the product', () => {
  it('hides Dashboard and Reports from STAFF, because analytics is denied', () => {
    const visible = visibleNavigation(CLINIC_NAV, 'STAFF').map((item) => item.label);

    /**
     * The case that forced the landing route to be computed. `analytics` is `none` for
     * STAFF, and both Dashboard and Reports read it, so a staff member has neither. A
     * hardcoded redirect to /dashboard would have put every staff member on the no-access
     * page at every sign-in.
     */
    expect(visible).not.toContain('Dashboard');
    expect(visible).not.toContain('Reports');
    expect(visible).toContain('Appointments');
  });

  it('hides Clinic Settings from a DOCTOR but not from a CLINIC_MANAGER', () => {
    expect(visibleNavigation(CLINIC_NAV, 'DOCTOR').map((item) => item.label)).not.toContain(
      'Clinic Settings',
    );
    expect(visibleNavigation(CLINIC_NAV, 'CLINIC_MANAGER').map((item) => item.label)).toContain(
      'Clinic Settings',
    );
  });
});

describe('landingPath', () => {
  it.each(USER_ROLES)('sends %s to a page it may actually read, or nowhere', (role) => {
    const path = landingPath(CLINIC_NAV, role);

    if (path === undefined) {
      // Nowhere is a legitimate answer: it means the role reaches nothing here, and the
      // router shows the explanation instead of an empty shell.
      expect(visibleNavigation(CLINIC_NAV, role)).toHaveLength(0);
      return;
    }

    const item = CLINIC_NAV.find((candidate) => candidate.path === path);
    expect(item).toBeDefined();
    expect(isPermitted(role, item!.resource, item!.action)).toBe(true);
  });

  it('does not send STAFF to the overview they cannot read', () => {
    expect(landingPath(CLINIC_NAV, 'STAFF')).not.toBe('/dashboard');
    expect(landingPath(CLINIC_NAV, 'CLINIC_OWNER')).toBe('/dashboard');
  });

  /**
   * A platform role reaches nothing in the clinic dashboard, although the matrix grants it
   * reads here. SUPER_ADMIN and INTERNAL_ADMIN hold deliberate `masked` and `usage` reads on
   * clinic resources, but only for a clinic they name on each request (D-017), and this
   * dashboard names none.
   *
   * The audience refusal at login was once assumed to be what kept them out. It is not
   * enough: both applications share the API's refresh cookie, so a session started in the
   * admin console is restored here on a cold load without ever meeting that refusal, and
   * the menu then offered pages whose every data call failed.
   */
  it('reaches nothing for a platform role, whose session may arrive without sign-in', () => {
    expect(landingPath(CLINIC_NAV, 'SUPER_ADMIN')).toBeUndefined();
    expect(landingPath(CLINIC_NAV, 'INTERNAL_ADMIN')).toBeUndefined();
  });

  it('returns nothing when a role reaches none of the items', () => {
    // A clinic role shut out by the matrix alone, as opposed to the platform roles above,
    // which are shut out by the audience. Driven with a one-item nav a DOCTOR may not read.
    const platformOnly = CLINIC_NAV.filter((item) => item.resource === 'clinic_settings');

    expect(landingPath(platformOnly, 'DOCTOR')).toBeUndefined();
    expect(landingPath(platformOnly, 'CLINIC_OWNER')).toBe('/settings');
  });
});

/**
 * The voice agent is a principal, not a person, so it has no menu.
 *
 * This is NOT derived from the matrix, deliberately: the matrix grants the agent a real
 * read of appointments, patients, services and the clinic's settings, so a matrix-derived
 * assertion was satisfied by showing it five pages. The menu is a person's menu, and that
 * is a statement about the product rather than about the permission table.
 */
describe('the voice agent has no menu', () => {
  it('sees nothing and lands nowhere', () => {
    expect(visibleNavigation(CLINIC_NAV, 'VOICE_AGENT')).toHaveLength(0);
    expect(landingPath(CLINIC_NAV, 'VOICE_AGENT')).toBeUndefined();
  });

  it('is denied the pages its matrix row would otherwise open', () => {
    // Named so the test fails loudly if the agent's grants are widened without anybody
    // thinking about the dashboard.
    for (const resource of ['appointments', 'patients', 'clinic_settings'] as const) {
      expect(isPermitted('VOICE_AGENT', resource, 'read')).toBe(true);
    }
    expect(visibleNavigation(CLINIC_NAV, 'VOICE_AGENT')).toEqual([]);
  });
});
