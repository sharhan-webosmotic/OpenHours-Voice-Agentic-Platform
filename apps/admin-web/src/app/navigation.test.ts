import { describe, expect, it } from 'vitest';
import {
  EVERY_GRANT,
  READ_ONLY_GRANTS,
  ROLES,
  allowsAdmin,
  isPlatformRole,
  type AdminGrants,
} from '@clinicai/shared';
import type { Allows } from '../lib/useCan';
import { ADMIN_NAV, landingPath, visibleNavigation } from './navigation';

/**
 * The admin menu, for every role and for what an internal admin was given (D-050).
 *
 * What each section allows is tested with the rule itself, in `packages/shared`. Here: that the
 * menu asks it, and where a person lands.
 */

const accessOf =
  (role: (typeof ROLES)[number], grants: AdminGrants = {}): Allows =>
  (section, action) =>
    allowsAdmin(role, grants, section, action);

const pathsFor = (allows: Allows): readonly string[] =>
  visibleNavigation(ADMIN_NAV, allows).map(({ path }) => path);

describe('the menu', () => {
  it('shows a super admin every page', () => {
    expect(pathsFor(accessOf('SUPER_ADMIN'))).toEqual(ADMIN_NAV.map(({ path }) => path));
    expect(landingPath(ADMIN_NAV, accessOf('SUPER_ADMIN'))).toBe('/clinics');
  });

  it('never shows an internal admin the team, whatever they were given', () => {
    expect(pathsFor(accessOf('INTERNAL_ADMIN', EVERY_GRANT))).toEqual([
      '/clinics',
      '/agents',
      '/activity',
    ]);
  });

  it('shows an internal admin only what they may read', () => {
    const onlyActivity = accessOf('INTERNAL_ADMIN', { activity: ['read'] });
    expect(pathsFor(onlyActivity)).toEqual(['/activity']);
    expect(landingPath(ADMIN_NAV, onlyActivity)).toBe('/activity');
    expect(landingPath(ADMIN_NAV, accessOf('INTERNAL_ADMIN'))).toBeUndefined();
  });

  /**
   * A clinic owner may read their own organisation in the permission matrix. That is not access
   * to the platform's list of clinics, so this console is empty for them and for the voice agent.
   */
  it.each(ROLES.filter((role) => !isPlatformRole(role)))('shows %s nothing at all', (role) => {
    expect(pathsFor(accessOf(role, READ_ONLY_GRANTS))).toEqual([]);
  });
});
