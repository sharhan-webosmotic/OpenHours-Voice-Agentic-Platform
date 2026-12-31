import { describe, expect, it } from 'vitest';
import {
  ADMIN_ACTIONS,
  ADMIN_AREAS,
  ADMIN_AREA_KEYS,
  ADMIN_GROUPS,
  EVERY_GRANT,
  READ_ONLY_GRANTS,
  allowsAdmin,
  areaAllows,
  hasWholeGroup,
  setAdminGrant,
  setAdminGroup,
  storedAdminGrants,
} from './admin-access.js';
import { ROLES, isPermitted } from './permissions.js';
import { adminGrantsSchema } from './team-member.js';

describe('ADMIN_AREAS', () => {
  it.each(ADMIN_AREA_KEYS)('offers nothing in %s that the matrix refuses the role', (area) => {
    const { resource, actions } = ADMIN_AREAS[area];
    for (const action of actions) {
      // Adding, changing and taking out of use are all one `write` in the matrix.
      expect(isPermitted('INTERNAL_ADMIN', resource, action === 'read' ? 'read' : 'write')).toBe(
        true,
      );
    }
  });
});

describe('allowsAdmin', () => {
  it.each(ADMIN_AREA_KEYS)('gives a super admin every action %s has, with no grants', (area) => {
    for (const action of ADMIN_ACTIONS) {
      expect(allowsAdmin('SUPER_ADMIN', {}, area, action)).toBe(areaAllows(area, action));
    }
  });

  it.each(ADMIN_AREA_KEYS)('gives an internal admin nothing in %s until it is granted', (area) => {
    for (const action of ADMIN_ACTIONS) {
      expect(allowsAdmin('INTERNAL_ADMIN', {}, area, action)).toBe(false);
    }
  });

  it('gives an internal admin exactly the actions that were granted', () => {
    const grants = { clinics: ['read'], doctors: ['read', 'update'] } as const;
    const allowed = ADMIN_ACTIONS.filter((action) =>
      allowsAdmin('INTERNAL_ADMIN', grants, 'doctors', action),
    );
    expect(allowed).toEqual(['read', 'update']);
  });

  it('never gives the team page to an internal admin', () => {
    expect(allowsAdmin('INTERNAL_ADMIN', EVERY_GRANT, 'team', 'read')).toBe(false);
    expect(allowsAdmin('SUPER_ADMIN', {}, 'team', 'delete')).toBe(true);
  });

  it.each(ROLES.filter((role) => role !== 'SUPER_ADMIN' && role !== 'INTERNAL_ADMIN'))(
    'refuses %s, even with grants',
    (role) => {
      expect(allowsAdmin(role, EVERY_GRANT, 'clinics', 'read')).toBe(false);
    },
  );
});

describe('setAdminGrant', () => {
  it('turns on read, and the clinic list, with a change inside a clinic', () => {
    expect(setAdminGrant({}, 'doctors', 'delete', true)).toEqual({
      clinics: ['read'],
      doctors: ['read', 'delete'],
    });
  });

  it('turns off everything in a section with its read', () => {
    expect(setAdminGrant(EVERY_GRANT, 'doctors', 'read', false).doctors).toEqual([]);
  });

  it('turns off one action and keeps the others', () => {
    expect(setAdminGrant(EVERY_GRANT, 'doctors', 'delete', false).doctors).toEqual([
      'read',
      'write',
      'update',
    ]);
  });

  it('does not add an action the section does not have', () => {
    expect(setAdminGrant({}, 'calls', 'delete', true).calls).toEqual(['read']);
  });

  it('does not need the clinic list for a page outside a clinic', () => {
    expect(setAdminGrant({}, 'activity', 'read', true)).toEqual({ activity: ['read'] });
  });
});

describe('setAdminGroup', () => {
  it('turns on everything a group has, and the clinic list it is reached through', () => {
    const grants = setAdminGroup({}, 'AI agent', true);

    expect(hasWholeGroup(grants, 'AI agent')).toBe(true);
    expect(hasWholeGroup(grants, 'Clinics')).toBe(false);
    expect(grants.clinics).toEqual(['read']);
  });

  it('turns all of a group off and leaves the others alone', () => {
    const grants = setAdminGroup(EVERY_GRANT, 'AI agent', false);

    expect(grants.agent).toEqual([]);
    expect(hasWholeGroup(grants, 'Clinics')).toBe(true);
    expect(hasWholeGroup(grants, 'Clinic records')).toBe(true);
  });

  it('keeps the clinic list while another group needs it', () => {
    expect(setAdminGroup(EVERY_GRANT, 'Clinics', false).clinics).toEqual(['read']);
    const only = setAdminGroup({}, 'Clinics', true);
    expect(setAdminGroup(only, 'Clinics', false).clinics).toEqual([]);
  });

  it.each(ADMIN_GROUPS)('makes only what the API accepts, with %s on or off', (group) => {
    for (const from of [{}, READ_ONLY_GRANTS, EVERY_GRANT]) {
      for (const on of [true, false]) {
        expect(adminGrantsSchema.safeParse(setAdminGroup(from, group, on)).success).toBe(true);
      }
    }
  });
});

describe('storedAdminGrants', () => {
  it.each([{}, EVERY_GRANT, READ_ONLY_GRANTS])('reads back what was saved', (grants) => {
    expect(storedAdminGrants(JSON.parse(JSON.stringify(grants)))).toEqual(
      Object.fromEntries(Object.entries(grants).filter(([, held]) => held.length > 0)),
    );
  });

  it.each([null, undefined, 'clinics', 7, [], ['clinics']])('gives nothing for %j', (stored) => {
    expect(storedAdminGrants(stored)).toEqual({});
  });

  it('drops what this version does not know and keeps the rest', () => {
    expect(
      storedAdminGrants({
        clinics: ['read', 'fly'],
        calls: ['read', 'delete'],
        retired_section: ['read'],
        hours: 'read',
      }),
    ).toEqual({ clinics: ['read'], calls: ['read'] });
  });
});
