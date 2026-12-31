import type { ReadinessSection } from '@clinicai/shared';
import type { ClinicDetailView } from '@clinicai/api-client';

/** What only the clinic can answer, asked the way a person would ask it. */
const QUESTIONS: readonly (readonly [section: ReadinessSection, question: string])[] = [
  ['profile', 'Your street address, city and PIN code'],
  ['hours', 'Your opening hours for each day, with any break'],
  ['doctors', 'The name and specialty of each doctor'],
  ['services', 'Each service patients can book, how long it takes and its price'],
  ['agentProfile', 'The languages your callers speak'],
  ['bookingPolicy', 'How many days ahead patients may book'],
  ['telephony', 'Whether calls may be recorded, and the name of the person who agrees to it'],
];

const messageOf = (clinicName: string, questions: readonly string[]): string =>
  [
    `Hello, we are setting up the AI receptionist for ${clinicName}. Please send us:`,
    '',
    ...questions.map((question, index) => `${String(index + 1)}. ${question}`),
    '',
    'Thank you.',
  ].join('\n');

/** A message asking the clinic for everything still missing, or nothing when nothing is. */
export const askClinic = (clinic: ClinicDetailView): string | undefined => {
  const waiting = QUESTIONS.filter(([section]) =>
    clinic.readiness.missing.some((requirement) => requirement.section === section),
  ).map(([, question]) => question);

  return waiting.length === 0 ? undefined : messageOf(clinic.organisation.name, waiting);
};
