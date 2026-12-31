import type { ReadinessSection } from '@clinicai/shared';
import type { ReadinessView } from '@clinicai/api-client';
import type { AdminAction, AdminSection } from '@clinicai/shared';

/**
 * The guided setup of a new clinic: what it asks, in the order the answers are usually to hand.
 *
 * IT IS A PATH THROUGH THE SECTIONS, NOT A SECOND COPY OF THEM. Every step saves through the same
 * endpoints as the clinic's own sections, and whether it is done is worked out from what is
 * stored. So it can be left at any point, by anybody, and finished later by somebody else.
 */
export const SETUP_STEPS = [
  {
    slug: 'owner',
    title: 'Owner',
    hint: 'Name and email of who runs the clinic',
    needs: [['people', 'write']],
    sections: [],
    ownerCan: false,
  },
  {
    slug: 'place',
    title: 'Address and hours',
    hint: 'Where it is and when it is open',
    needs: [
      ['profile', 'update'],
      ['hours', 'update'],
    ],
    sections: ['profile', 'hours'],
    ownerCan: true,
  },
  {
    slug: 'bookings',
    title: 'Doctors and services',
    hint: 'Who patients see, for what, and the price',
    needs: [
      ['doctors', 'write'],
      // A new doctor is given the clinic's opening hours, which is a change to the doctor.
      ['doctors', 'update'],
      ['services', 'write'],
      ['services', 'update'],
    ],
    sections: ['doctors', 'services'],
    ownerCan: true,
  },
  {
    slug: 'greeting',
    title: 'Greeting',
    hint: 'What callers hear, and in which languages',
    needs: [['greeting', 'update']],
    sections: ['agentProfile'],
    ownerCan: false,
  },
  {
    slug: 'rules',
    title: 'Booking and recording',
    hint: 'How far ahead to book, and whether to record',
    needs: [
      ['booking', 'update'],
      ['recording', 'update'],
    ],
    sections: ['bookingPolicy', 'telephony'],
    ownerCan: false,
  },
  {
    slug: 'agent',
    title: 'AI agent',
    hint: 'Its agent and number in Sarvam',
    needs: [
      ['agent', 'write'],
      ['agent', 'update'],
    ],
    sections: ['sarvamMapping'],
    ownerCan: false,
  },
] as const satisfies readonly {
  readonly slug: string;
  readonly title: string;
  readonly hint: string;
  /** What a person must be allowed to do to be given this step. */
  readonly needs: readonly (readonly [AdminSection, AdminAction])[];
  /** The parts of the go-live checklist it answers. */
  readonly sections: readonly ReadinessSection[];
  /** Whether the clinic can fill it in on its own dashboard. */
  readonly ownerCan: boolean;
}[];

export type SetupStep = (typeof SETUP_STEPS)[number];
export type SetupSlug = SetupStep['slug'];

/** The closing page, after the last question. */
export const READY = 'ready';

export const setupPath = (clinicId: string, step?: SetupSlug | typeof READY): string =>
  `/clinics/${clinicId}/setup${step === undefined ? '' : `/${step}`}`;

/** What a step still needs, in the checklist's own words. */
export const missingFrom = (readiness: ReadinessView, step: SetupStep): readonly string[] => {
  const sections: readonly ReadinessSection[] = step.sections;
  return readiness.missing
    .filter(({ section }) => sections.includes(section))
    .map(({ label }) => label);
};
