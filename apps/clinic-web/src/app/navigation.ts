import {
  isPermitted,
  roleBelongsInAudience,
  type Action,
  type Resource,
  type Role,
} from '@clinicai/shared';

/**
 * The menu, and the rule that decides who sees what.
 *
 * EVERY ITEM NAMES A MATRIX CELL. There is no second copy of the authorization rules in
 * the user interface: an item is visible exactly when `isPermitted` says the role may read
 * that resource. If a permission changes in `packages/shared`, the menu changes with it and
 * nothing here is edited.
 *
 * HIDING AN ITEM IS NOT A CONTROL, and this file is not security. The API enforces the same
 * matrix in its service layer (root CLAUDE.md rule 3), and a user who types the path of a
 * hidden page reaches a page whose data calls are refused by the server. This exists so the
 * product does not show people doors that are locked.
 *
 * THE LANDING ROUTE IS COMPUTED, NOT CONSTANT, and that is not a detail. `analytics` is
 * denied to STAFF, so Overview and Reports do not exist for a staff member: a hardcoded
 * redirect to `/dashboard` would drop every staff member on a page they may not read, on
 * every sign-in. `landingPath` returns the first item their role actually reaches.
 */

export type NavItem = {
  /** Route path, relative to the application root. */
  readonly path: string;
  readonly label: string;
  /** The matrix cell that governs visibility. */
  readonly resource: Resource;
  readonly action: Action;
  /** lucide-react icon name, resolved by the shell. */
  readonly icon: string;
  /**
   * `false` to keep a page routable but out of the sidebar.
   *
   * The dashboard design's sidebar has six items, and three of the pages it leaves out still
   * do something: Doctors & Staff is the only place a doctor is managed, and Reminders and
   * Reports say honestly what is missing. Deleting their routes to match the menu would
   * delete doctor management, so they stay reachable by link and leave the menu instead.
   */
  readonly inMenu?: false;
};

/**
 * The clinic dashboard's pages, in navigation order.
 *
 * The resource for each is the one the page would actually read, not the one whose name
 * sounds closest. "Doctors & Staff" and "Services" are both views onto
 * `doctors_services_hours`, which is why they share a cell: the matrix models the data,
 * and two screens over one table is a presentation choice.
 */
export const CLINIC_NAV = [
  {
    path: '/dashboard',
    label: 'Dashboard',
    resource: 'analytics',
    action: 'read',
    icon: 'LayoutDashboard',
  },
  {
    path: '/appointments',
    label: 'Appointments',
    resource: 'appointments',
    action: 'read',
    icon: 'CalendarDays',
  },
  { path: '/patients', label: 'Patients', resource: 'patients', action: 'read', icon: 'Users' },
  {
    path: '/staff',
    inMenu: false,
    label: 'Doctors & Staff',
    resource: 'doctors_services_hours',
    action: 'read',
    icon: 'Stethoscope',
  },
  {
    path: '/services',
    label: 'Services',
    resource: 'doctors_services_hours',
    action: 'read',
    icon: 'ClipboardList',
  },
  {
    path: '/calls',
    label: 'AI Call History',
    resource: 'call_history',
    action: 'read',
    icon: 'PhoneCall',
  },
  {
    path: '/reminders',
    inMenu: false,
    label: 'Reminders',
    resource: 'reminder_settings',
    action: 'read',
    icon: 'BellRing',
  },
  {
    path: '/reports',
    label: 'Reports',
    // D-029: patient, appointment and call reports name patients, so the owner's alone.
    resource: 'reports',
    action: 'read',
    icon: 'BarChart3',
  },
  {
    path: '/settings',
    label: 'Clinic Settings',
    resource: 'clinic_settings',
    action: 'read',
    icon: 'Settings',
  },
  {
    path: '/mobile-app',
    label: 'Mobile App',
    resource: 'clinic_settings',
    action: 'read',
    icon: 'Smartphone',
  },
  {
    // D-034: the phones signed in to CallFlow and the AI hours on each SIM. The owner's alone.
    path: '/phones',
    label: 'Phones',
    resource: 'devices',
    action: 'read',
    icon: 'PhoneForwarded',
  },
  /**
   * `as const satisfies` rather than a `readonly NavItem[]` annotation, so the paths keep
   * their literal types. That is what lets the route table be typed to cover every item:
   * a nav entry with no page becomes a compile error instead of a menu link to nowhere.
   */
] as const satisfies readonly NavItem[];

/**
 * The dashboard's authorization predicate, defined once and used by the menu, the route
 * guard and `useCan`, the mirror of the admin console's `permits`.
 *
 * THE ROLE MUST BELONG IN THIS APPLICATION, not merely hold a matrix grant. A platform role
 * has a masked read of appointments and patients, but only for a clinic it names on each
 * request (D-017), and this dashboard names none. Sign-in already refuses a platform role
 * here, yet both applications share the API's refresh cookie, so a session started in the
 * admin console is restored on a cold load of the dashboard without passing sign-in. Without
 * this, that session showed the menu and every page failed with "Name the clinic this
 * request is about".
 *
 * A MENU IS A PERSON'S MENU, too: `roleBelongsInAudience` refuses the voice agent, which has
 * genuine matrix reads but is no person and no sign-in.
 */
export const permits = (role: Role, resource: Resource, action: Action): boolean =>
  roleBelongsInAudience(role, 'clinic') && isPermitted(role, resource, action);

/** The items this role may see, in declared order. */
export const visibleNavigation = (items: readonly NavItem[], role: Role): readonly NavItem[] =>
  items.filter((item) => permits(role, item.resource, item.action));

/**
 * Where to send this role after sign-in: their first reachable item.
 *
 * `undefined` when the role reaches nothing in this application, which the router turns
 * into the no-access page. That is a real state rather than a theoretical one: a platform
 * role that got past the audience check into the clinic dashboard reaches no pages, and gets
 * an explanation rather than an empty shell.
 */
export const landingPath = (items: readonly NavItem[], role: Role): string | undefined =>
  visibleNavigation(items, role)[0]?.path;
