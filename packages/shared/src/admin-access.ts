import type { Resource, Role } from './permissions.js';

/**
 * What one internal admin may do in the admin console, section by section (D-050).
 *
 * TWO CHECKS, AND BOTH MUST SAY YES. The matrix in `permissions.ts` says how far the internal admin
 * role reaches at most. This says which part of it a super admin has given to one person. So a
 * grant narrows the matrix and never widens it: patient data stays masked whatever is ticked.
 *
 * NOTHING IS IMPLIED. An action that is not in a person's grants is refused, and a section added
 * later is refused to everybody until a super admin turns it on.
 *
 * A SECTION OFFERS ONLY WHAT THE PRODUCT CAN DO. AI hours, for one, are read here and changed on
 * the clinic's own dashboard, so there is no box for changing them until this console can.
 */

export const ADMIN_ACTIONS = ['read', 'write', 'update', 'delete'] as const;

export type AdminAction = (typeof ADMIN_ACTIONS)[number];

type Area = {
  readonly group: 'Clinics' | 'AI agent' | 'Clinic records' | 'Console';
  readonly label: string;
  /** What the actions mean here, where the plain words are not enough. */
  readonly note?: string;
  /** The row of the matrix it belongs to, which is the most it can ever give. */
  readonly resource: Resource;
  /** The actions that exist here. A list nobody can add to has no `write`. */
  readonly actions: readonly AdminAction[];
  /** False for the two pages that open without opening a clinic. */
  readonly insideClinic: boolean;
};

const ALL = ADMIN_ACTIONS;
const FORM = ['read', 'update'] as const;
const READ = ['read'] as const;

export const ADMIN_AREAS = {
  clinics: {
    group: 'Clinics',
    label: 'Clinics',
    note: 'Write adds a clinic. Update is its time zone. Delete is suspending or closing it.',
    resource: 'organisations',
    actions: ALL,
    insideClinic: false,
  },
  profile: {
    group: 'Clinics',
    label: 'Clinic profile',
    resource: 'clinic_settings',
    actions: FORM,
    insideClinic: true,
  },
  hours: {
    group: 'Clinics',
    label: 'Opening hours',
    resource: 'clinic_settings',
    actions: FORM,
    insideClinic: true,
  },
  doctors: {
    group: 'Clinics',
    label: 'Doctor availability',
    note: 'Delete deactivates a doctor. Past visits are kept.',
    resource: 'doctors_services_hours',
    actions: ALL,
    insideClinic: true,
  },
  services: {
    group: 'Clinics',
    label: 'Services',
    note: 'Delete deactivates a service. Past visits are kept.',
    resource: 'doctors_services_hours',
    actions: ALL,
    insideClinic: true,
  },
  booking: {
    group: 'Clinics',
    label: 'Booking preferences',
    resource: 'clinic_settings',
    actions: FORM,
    insideClinic: true,
  },
  people: {
    group: 'Clinics',
    label: 'Owner and staff',
    note: 'Write adds an owner.',
    resource: 'clinic_users',
    actions: ['read', 'write'],
    insideClinic: true,
  },
  weekly_report: {
    group: 'Clinics',
    label: 'Weekly report',
    note: 'Update also sends a test.',
    resource: 'organisations',
    actions: FORM,
    insideClinic: true,
  },
  agent: {
    group: 'AI agent',
    label: 'Agent and master prompt',
    note: 'Write connects an agent. Update changes it or replaces its secrets.',
    resource: 'phone_voice_mapping',
    actions: ['read', 'write', 'update'],
    insideClinic: true,
  },
  greeting: {
    group: 'AI agent',
    label: 'Greeting and tone',
    resource: 'clinic_settings',
    actions: FORM,
    insideClinic: true,
  },
  answers: {
    group: 'AI agent',
    label: 'Common answers',
    resource: 'clinic_settings',
    actions: FORM,
    insideClinic: true,
  },
  recording: {
    group: 'AI agent',
    label: 'Recording consent',
    resource: 'clinic_settings',
    actions: FORM,
    insideClinic: true,
  },
  ai_hours: {
    group: 'AI agent',
    label: 'AI hours',
    resource: 'forwarding_schedules',
    actions: READ,
    insideClinic: true,
  },
  appointments: {
    group: 'Clinic records',
    label: 'Appointments',
    note: 'Without patient names or numbers.',
    resource: 'appointments',
    actions: READ,
    insideClinic: true,
  },
  patients: {
    group: 'Clinic records',
    label: 'Patients',
    note: 'Without patient names or numbers.',
    resource: 'patients',
    actions: READ,
    insideClinic: true,
  },
  calls: {
    group: 'Clinic records',
    label: 'AI call history',
    note: 'Without patient names or numbers.',
    resource: 'call_history',
    actions: READ,
    insideClinic: true,
  },
  reports: {
    group: 'Clinic records',
    label: 'Reports',
    note: 'Totals only.',
    resource: 'analytics',
    actions: READ,
    insideClinic: true,
  },
  activity: {
    group: 'Console',
    label: 'Activity',
    note: 'Their own changes.',
    resource: 'audit_log',
    actions: READ,
    insideClinic: false,
  },
} as const satisfies Readonly<Record<string, Area>>;

export type AdminArea = keyof typeof ADMIN_AREAS;

/** An area, or the team page, which is a super admin's and can never be given away. */
export type AdminSection = AdminArea | 'team';

/** One action in one section, as the API names it: `doctors:update`. An impossible one does not compile. */
export type AdminNeed = {
  [Key in AdminArea]: `${Key}:${(typeof ADMIN_AREAS)[Key]['actions'][number]}`;
}[AdminArea];

export const ADMIN_AREA_KEYS = Object.keys(ADMIN_AREAS) as readonly AdminArea[];

/** The headings the sections are listed under. */
export type AdminGroup = Area['group'];

export const ADMIN_GROUPS: readonly AdminGroup[] = [
  ...new Set(ADMIN_AREA_KEYS.map((area) => ADMIN_AREAS[area].group)),
];

export type AdminGrants = Readonly<Partial<Record<AdminArea, readonly AdminAction[]>>>;

const areaOf = (area: AdminArea): Area => ADMIN_AREAS[area];

export const areaAllows = (area: AdminArea, action: AdminAction): boolean =>
  areaOf(area).actions.includes(action);

/** The one question the menu, every page and the API ask. */
export const allowsAdmin = (
  role: Role,
  grants: AdminGrants,
  section: AdminSection,
  action: AdminAction,
): boolean => {
  if (role === 'SUPER_ADMIN') {
    return section === 'team' || areaAllows(section, action);
  }
  return (
    role === 'INTERNAL_ADMIN' &&
    section !== 'team' &&
    areaAllows(section, action) &&
    (grants[section]?.includes(action) ?? false)
  );
};

const grantsWhere = (keep: (action: AdminAction) => boolean): AdminGrants =>
  Object.fromEntries(
    ADMIN_AREA_KEYS.map((area) => [
      area,
      ADMIN_ACTIONS.filter((action) => areaAllows(area, action) && keep(action)),
    ]),
  );

export const EVERY_GRANT: AdminGrants = grantsWhere(() => true);
export const READ_ONLY_GRANTS: AdminGrants = grantsWhere((action) => action === 'read');

/** True while a section inside a clinic is on, because it is reached through the clinic list. */
export const clinicsNeeded = (grants: AdminGrants): boolean =>
  ADMIN_AREA_KEYS.some((area) => areaOf(area).insideClinic && (grants[area]?.length ?? 0) > 0);

/** Adds the clinic list when a section that is reached through it is on. */
const withClinicList = (grants: AdminGrants): AdminGrants =>
  clinicsNeeded(grants) && grants.clinics?.includes('read') !== true
    ? { ...grants, clinics: ['read'] }
    : grants;

/**
 * Turns one action on or off, keeping the rest sensible: a person has to see a section to change
 * it, and has to see the clinic list to reach a section inside a clinic.
 */
export const setAdminGrant = (
  grants: AdminGrants,
  area: AdminArea,
  action: AdminAction,
  on: boolean,
): AdminGrants => {
  const held = grants[area] ?? [];
  const wanted = on ? [...held, 'read', action] : action === 'read' ? [] : held;
  const next = ADMIN_ACTIONS.filter(
    (candidate) =>
      areaAllows(area, candidate) && wanted.includes(candidate) && (on || candidate !== action),
  );
  return withClinicList({ ...grants, [area]: next });
};

const areasIn = (group: AdminGroup): readonly AdminArea[] =>
  ADMIN_AREA_KEYS.filter((area) => ADMIN_AREAS[area].group === group);

/** True when every action every section of a group has is on. */
export const hasWholeGroup = (grants: AdminGrants, group: AdminGroup): boolean =>
  areasIn(group).every((area) =>
    areaOf(area).actions.every((action) => grants[area]?.includes(action) ?? false),
  );

/**
 * Turns on everything a group has, or turns all of it off. The clinic list stays on while a
 * section of another group still needs it.
 */
export const setAdminGroup = (grants: AdminGrants, group: AdminGroup, on: boolean): AdminGrants =>
  withClinicList({
    ...grants,
    ...Object.fromEntries(areasIn(group).map((area) => [area, on ? areaOf(area).actions : []])),
  });

/**
 * The grants out of a stored value, keeping only what this version knows.
 *
 * Not `adminGrantsSchema` (team-member.ts), which would refuse the whole value for one section since renamed or
 * taken away, and lock the person out of everything else. What is not recognised gives nothing.
 */
export const storedAdminGrants = (stored: unknown): AdminGrants => {
  if (typeof stored !== 'object' || stored === null) {
    return {};
  }
  const values = new Map<string, unknown>(Object.entries(stored));

  return Object.fromEntries(
    ADMIN_AREA_KEYS.flatMap((area) => {
      const held = values.get(area);
      const known = Array.isArray(held)
        ? ADMIN_ACTIONS.filter((action) => areaAllows(area, action) && held.includes(action))
        : [];
      return known.length === 0 ? [] : [[area, known]];
    }),
  );
};
