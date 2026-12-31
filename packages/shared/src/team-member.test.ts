import { describe, expect, it } from 'vitest';
import { EVERY_GRANT, READ_ONLY_GRANTS } from './admin-access.js';
import { adminGrantsSchema, newTeamMemberSchema, teamMemberChangeSchema } from './team-member.js';

describe('adminGrantsSchema', () => {
  it.each([{}, EVERY_GRANT, READ_ONLY_GRANTS])('accepts what the form makes', (grants) => {
    expect(adminGrantsSchema.parse(grants)).toEqual(grants);
  });

  it.each([
    [{ clinics: ['read'], doctors: ['update'] }, 'a change without read'],
    [{ clinics: ['read'], calls: ['read', 'delete'] }, 'an action the section does not have'],
    [{ doctors: ['read'] }, 'a clinic section without the clinic list'],
    [{ team: ['read'] }, 'the team page'],
  ])('refuses %j: %s', (grants, _why) => {
    expect(adminGrantsSchema.safeParse(grants).success).toBe(false);
  });
});

describe('the team schemas', () => {
  const person = { fullName: ' Asha Rao ', email: ' Asha@Example.test ', role: 'INTERNAL_ADMIN' };

  it('tidies the name and email', () => {
    expect(newTeamMemberSchema.parse({ ...person, grants: {} })).toMatchObject({
      fullName: 'Asha Rao',
      email: 'asha@example.test',
    });
  });

  it.each([
    [{ ...person, role: 'CLINIC_OWNER', grants: {} }, 'a clinic role'],
    [person, 'no sections decided'],
  ])('refuses %j: %s', (input, _why) => {
    expect(newTeamMemberSchema.safeParse(input).success).toBe(false);
  });

  it('refuses a change that changes nothing', () => {
    expect(teamMemberChangeSchema.safeParse({}).success).toBe(false);
    expect(teamMemberChangeSchema.safeParse({ active: false }).success).toBe(true);
  });
});
