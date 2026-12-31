import type { TeamMemberView } from '@clinicai/api-client';
import { ADMIN_AREA_KEYS, type AdminGrants, type TeamRole } from '@clinicai/shared';

export const TEAM_ROLE_WORDS: Readonly<
  Record<TeamRole, { readonly name: string; readonly can: string }>
> = {
  SUPER_ADMIN: {
    name: 'Super admin',
    can: 'Everything, in every clinic, including this team page.',
  },
  INTERNAL_ADMIN: { name: 'Internal admin', can: 'Only what you turn on below.' },
};

/** "Sees 12 sections, changes 5", in place of a table of ticks. */
export const accessText = ({ role, grants }: Pick<TeamMemberView, 'role' | 'grants'>): string => {
  if (role === 'SUPER_ADMIN') {
    return 'Everything';
  }
  const seen = ADMIN_AREA_KEYS.filter((area) => (grants[area]?.length ?? 0) > 0).length;
  const changed = ADMIN_AREA_KEYS.filter((area) =>
    grants[area]?.some((action) => action !== 'read'),
  ).length;

  if (seen === 0) {
    return 'Nothing yet';
  }
  return `Sees ${String(seen)} of ${String(ADMIN_AREA_KEYS.length)} sections, ${
    changed === 0 ? 'changes none' : `changes ${String(changed)}`
  }`;
};

export const sameGrants = (a: AdminGrants, b: AdminGrants): boolean =>
  ADMIN_AREA_KEYS.every((area) => (a[area] ?? []).join() === (b[area] ?? []).join());
