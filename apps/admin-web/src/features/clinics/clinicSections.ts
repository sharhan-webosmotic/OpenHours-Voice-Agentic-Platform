import {
  Activity,
  BarChart3,
  Bot,
  Building2,
  CalendarClock,
  CalendarDays,
  CircleHelp,
  ClipboardList,
  Clock,
  FileText,
  Mail,
  MessageCircle,
  PhoneCall,
  Power,
  ShieldCheck,
  Stethoscope,
  Users,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import type { ReadinessSection } from '@clinicai/shared';
import type { ReadinessView } from '@clinicai/api-client';
import type { AdminSection } from '@clinicai/shared';
import type { Allows } from '../../lib/useCan';

/**
 * Everything the platform team manages or reads for a clinic, as the tabs across the top of its
 * page and the sections inside each.
 *
 * NAMED AND ORDERED AS ON THE CLINIC'S OWN DASHBOARD (2026-12-30). Clinic settings has that
 * page's four sections, under the same names and hints, and Services is the clinic's own screen.
 * Somebody on the phone with a clinic is then looking at the same thing the clinic is.
 * `sameAs` says which page that is. A name changed there has to be changed here (D-009).
 *
 * ONE LIST, read by the tabs, the overview and the page itself, so they cannot disagree about what
 * a section is called or where it lives. `slug` is the last part of the address, which is what
 * makes a section something you can link a colleague to.
 *
 * `readiness` is the section's name in the shared go-live checklist, or null for one that never
 * holds a clinic back. `area` is its row in `ADMIN_AREAS`, which decides who may read it.
 */
export const CLINIC_TABS = [
  {
    label: 'AI agent',
    sections: [
      {
        slug: 'agent',
        title: 'Connection',
        hint: 'Agent, number and secrets',
        Icon: Bot,
        readiness: 'sarvamMapping',
        area: 'agent',
      },
      {
        slug: 'prompt',
        title: 'Master prompt',
        hint: 'The text to paste in Sarvam',
        Icon: FileText,
        readiness: null,
        area: 'agent',
      },
      {
        slug: 'greeting',
        title: 'Greeting and tone',
        hint: 'What callers hear',
        Icon: MessageCircle,
        readiness: 'agentProfile',
        area: 'greeting',
      },
      {
        slug: 'answers',
        title: 'Common answers',
        hint: 'Questions callers ask',
        Icon: CircleHelp,
        readiness: null,
        area: 'answers',
      },
      {
        slug: 'recording',
        title: 'Recording consent',
        hint: 'What callers are told',
        Icon: ShieldCheck,
        readiness: 'telephony',
        area: 'recording',
      },
    ],
  },
  {
    label: 'Records',
    sections: [
      {
        slug: 'appointments',
        title: 'Appointments',
        hint: 'Booked and past visits',
        Icon: CalendarDays,
        readiness: null,
        area: 'appointments',
      },
      {
        slug: 'patients',
        title: 'Patients',
        hint: 'Who is registered',
        Icon: Users,
        readiness: null,
        area: 'patients',
      },
      {
        slug: 'calls',
        title: 'AI call history',
        hint: 'Calls the AI answered',
        Icon: PhoneCall,
        readiness: null,
        area: 'calls',
      },
      {
        slug: 'reports',
        title: 'Reports',
        hint: 'Totals for the clinic',
        Icon: BarChart3,
        readiness: null,
        area: 'reports',
      },
    ],
  },
  {
    label: 'Services',
    sameAs: 'Services',
    sections: [
      {
        slug: 'services',
        title: 'Services',
        hint: 'What can be booked',
        Icon: ClipboardList,
        readiness: 'services',
        area: 'services',
      },
    ],
  },
  {
    label: 'Clinic settings',
    sameAs: 'Clinic Settings',
    sections: [
      {
        slug: 'profile',
        title: 'Clinic profile',
        hint: 'Name, contact and address',
        Icon: Building2,
        readiness: 'profile',
        area: 'profile',
      },
      {
        slug: 'hours',
        title: 'Opening hours',
        hint: 'When patients can book',
        Icon: Clock,
        readiness: 'hours',
        area: 'hours',
      },
      {
        slug: 'doctors',
        title: 'Doctor availability',
        hint: "Each doctor's working week",
        Icon: Stethoscope,
        readiness: 'doctors',
        area: 'doctors',
      },
      {
        slug: 'booking',
        title: 'Booking preferences',
        hint: 'Notice, grid and limits',
        Icon: CalendarClock,
        readiness: 'bookingPolicy',
        area: 'booking',
      },
    ],
  },
  {
    label: 'AI hours',
    sections: [
      {
        slug: 'ai-hours',
        title: 'AI hours',
        hint: 'When the AI answers',
        Icon: Clock,
        readiness: null,
        area: 'ai_hours',
      },
    ],
  },
  {
    label: 'Account',
    sections: [
      {
        slug: 'status',
        title: 'Status and time zone',
        hint: 'Active or suspended',
        Icon: Power,
        readiness: 'identity',
        area: 'clinics',
      },
      {
        slug: 'people',
        title: 'Owner and staff',
        hint: 'Who can sign in',
        Icon: UsersRound,
        readiness: null,
        area: 'people',
      },
      {
        slug: 'weekly-report',
        title: 'Weekly report',
        hint: 'Sent by email',
        Icon: Mail,
        readiness: null,
        area: 'weekly_report',
      },
      {
        slug: 'activity',
        title: 'Activity',
        hint: 'What we changed',
        Icon: Activity,
        readiness: null,
        area: 'activity',
      },
    ],
  },
] as const satisfies readonly {
  readonly label: string;
  /** The page of the clinic's own dashboard that shows the same thing. */
  readonly sameAs?: string;
  readonly sections: readonly {
    readonly slug: string;
    readonly title: string;
    readonly hint: string;
    readonly Icon: LucideIcon;
    readonly readiness: ReadinessSection | null;
    readonly area: AdminSection;
  }[];
}[];

export type ClinicSection = (typeof CLINIC_TABS)[number]['sections'][number];
export type SectionSlug = ClinicSection['slug'];
export type ClinicTab = {
  readonly label: string;
  readonly sameAs?: string | undefined;
  readonly sections: readonly ClinicSection[];
};

const TABS: readonly ClinicTab[] = CLINIC_TABS;

export const CLINIC_SECTIONS: readonly ClinicSection[] = TABS.flatMap(({ sections }) => sections);

/** The tabs a role may read, without the sections it may not. */
export const readableTabs = (allows: Allows): readonly ClinicTab[] =>
  TABS.map((tab) => ({
    ...tab,
    sections: tab.sections.filter(({ area }) => allows(area, 'read')),
  })).filter(({ sections }) => sections.length > 0);

export const findSection = (slug: string | undefined): ClinicSection | undefined =>
  CLINIC_SECTIONS.find((section) => section.slug === slug);

export const sectionPath = (clinicId: string, slug?: SectionSlug): string =>
  slug === undefined ? `/clinics/${clinicId}` : `/clinics/${clinicId}/${slug}`;

/** What a section still needs, in the checklist's own words. */
export const missingIn = (readiness: ReadinessView, section: ClinicSection): readonly string[] =>
  readiness.missing
    .filter((requirement) => requirement.section === section.readiness)
    .map((requirement) => requirement.label);

export const countIn = (readiness: ReadinessView, sections: readonly ClinicSection[]): number =>
  sections.reduce((count, section) => count + missingIn(readiness, section).length, 0);
