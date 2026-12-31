import type { AdminSection } from '@clinicai/shared';
import type { Allows } from '../lib/useCan';

/**
 * The admin console's menu, and the rule that decides who sees what.
 *
 * NOT IN THE PROTOTYPE. The ClinicFlow prototype only ever covered the clinic dashboard, so these
 * pages are built to the same visual language rather than transcribed from it. The accent is
 * violet rather than blue; everything else about the design is identical, which is the point.
 *
 * EVERY ITEM NAMES A SECTION of `ADMIN_AREAS`, or the team, and is shown to a person who may read
 * it. A clinic role may read none of them, whatever the permission matrix gives it for its own
 * clinic, so a clinic owner sees an empty menu here.
 *
 * A PAGE WITH NOTHING BEHIND IT IS LEFT OUT, not shown as a placeholder.
 *
 * HIDING AN ITEM IS NOT A CONTROL. The API makes the same check in its service layer, and a
 * user who types a hidden path meets a page whose data calls are refused. This exists so the
 * product does not show people doors that are locked.
 */

export type NavItem = {
  readonly path: string;
  readonly label: string;
  readonly section: AdminSection;
  /** lucide-react icon name, resolved by the shell. */
  readonly icon: string;
  /** The line under the page's title in the header. */
  readonly description: string;
};

export const ADMIN_NAV = [
  {
    path: '/clinics',
    label: 'Clinics',
    section: 'clinics',
    icon: 'Building2',
    description: 'Every clinic, its AI agent and its settings',
  },
  {
    path: '/agents',
    label: 'AI agents',
    section: 'agent',
    icon: 'Bot',
    description: 'Every agent in Sarvam, and the clinic it answers for',
  },
  {
    path: '/team',
    label: 'Team',
    section: 'team',
    icon: 'Users',
    description: 'Who can sign in here, and what each person may do',
  },
  {
    path: '/activity',
    label: 'Activity',
    section: 'activity',
    icon: 'History',
    description: 'Who changed what, and when',
  },
] as const satisfies readonly NavItem[];

export const visibleNavigation = (items: readonly NavItem[], allows: Allows): readonly NavItem[] =>
  items.filter((item) => allows(item.section, 'read'));

/**
 * Where to send this person after sign-in: their first reachable item.
 *
 * `undefined` when they reach nothing here, which the router turns into the no-access page. That
 * is a real state rather than a theoretical one: no clinic role belongs in this console, and an
 * internal admin may have been given nothing yet.
 */
export const landingPath = (items: readonly NavItem[], allows: Allows): string | undefined =>
  visibleNavigation(items, allows)[0]?.path;
