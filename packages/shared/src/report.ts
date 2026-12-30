import { z } from 'zod';
import { addDays, isClinicDay } from './clinic-time.js';

/**
 * Reports (D-029): patients, appointments or calls over a range of clinic-local days, shown
 * as a preview and exported as a PDF. The same query drives both, so the PDF never says
 * something the preview did not.
 */

export const REPORT_TYPES = ['patients', 'appointments', 'calls'] as const;

export type ReportType = (typeof REPORT_TYPES)[number];

/** A year and a day: a full year whichever day it starts on, and no wider. */
export const REPORT_MAX_RANGE_DAYS = 366;

/**
 * The most rows one report holds. A clinic's busiest year is well inside it; past it the
 * report says it was cut short rather than quietly dropping rows.
 */
export const REPORT_MAX_ROWS = 5000;

const clinicDay = z.string().refine(isClinicDay, { message: 'must be a date' });

/** `from` and `to` are clinic-local days, both included. */
export const reportRangeSchema = z
  .object({ from: clinicDay, to: clinicDay })
  .refine((range) => range.from <= range.to, {
    message: 'must be on or after the start date',
    path: ['to'],
  })
  .refine((range) => addDays(range.from, REPORT_MAX_RANGE_DAYS - 1) >= range.to, {
    message: `must be within ${String(REPORT_MAX_RANGE_DAYS)} days of the start date`,
    path: ['to'],
  });

export type ReportRange = z.infer<typeof reportRangeSchema>;

/** Who can be picked in the appointments report's "Booked by": the agent or the front desk. */
export const REPORT_BOOKED_BY = ['VOICE_AGENT', 'DASHBOARD'] as const;

export type ReportBookedBy = (typeof REPORT_BOOKED_BY)[number];

/**
 * What a report is asked for with. `bookedBy` is for the appointments report alone, and absent
 * means every appointment, however it was booked.
 */
export const reportQuerySchema = reportRangeSchema.safeExtend({
  bookedBy: z.enum(REPORT_BOOKED_BY).optional(),
});

export type ReportQuery = z.infer<typeof reportQuerySchema>;

/**
 * A summary figure's status, drawn as a coloured dot beside its label. The label is always
 * shown with it, so the colour is never the only signal.
 */
export type ReportKpiTone = 'success' | 'warning' | 'danger';

type ReportKpiCardSpec = {
  readonly heading: string;
  /** The label of the figure shown large: the card's one number to read first. */
  readonly headline: string;
  readonly items: readonly { readonly label: string; readonly tone?: ReportKpiTone }[];
};

/**
 * How a report's summary is grouped into cards, by the labels the API writes. One table for
 * the preview and the PDF, so the two show the same cards in the same order (D-029).
 */
export const REPORT_KPI_CARDS: Readonly<Record<ReportType, readonly ReportKpiCardSpec[]>> = {
  patients: [
    {
      heading: 'Patients',
      headline: 'Patients registered',
      items: [{ label: 'Have attended a visit' }, { label: 'Not yet seen' }],
    },
  ],
  appointments: [
    {
      heading: 'Appointments',
      headline: 'Appointments',
      items: [
        { label: 'First visits' },
        { label: 'Follow-ups' },
        { label: 'Booked by the AI receptionist' },
      ],
    },
    {
      heading: 'Outcomes',
      headline: 'Visited',
      items: [
        { label: 'Cancelled', tone: 'danger' },
        { label: 'Not visited', tone: 'warning' },
      ],
    },
    {
      heading: 'Payments',
      headline: 'Amount charged',
      items: [{ label: 'Paid by cash' }, { label: 'Paid by UPI' }, { label: 'Paid by card' }],
    },
  ],
  calls: [
    {
      heading: 'Calls',
      headline: 'Calls',
      items: [{ label: 'Incoming / outgoing' }, { label: 'Patients / new callers' }],
    },
    {
      heading: 'Answered',
      headline: 'Answered',
      items: [
        { label: 'Missed by the AI receptionist', tone: 'danger' },
        { label: 'Led to a booking', tone: 'success' },
        { label: 'Average answered call' },
      ],
    },
  ],
};

export type ReportKpiFigure = {
  readonly label: string;
  readonly value: string;
  readonly tone?: ReportKpiTone;
};

export type ReportKpiCard = {
  readonly heading: string;
  readonly headline: ReportKpiFigure | undefined;
  readonly items: readonly ReportKpiFigure[];
};

/** Holds any figure no card names, so a new one shows up rather than vanishing. */
export const REPORT_KPI_OTHER_HEADING = 'Other figures';

/**
 * A report's summary as its cards. A figure with no value is left out, as the flat summary
 * always did, and a card left with nothing to show is dropped.
 */
export const groupReportSummary = (
  type: ReportType,
  summary: readonly { readonly label: string; readonly value: string }[],
): ReportKpiCard[] => {
  const values = new Map(
    summary.filter((item) => item.value !== '').map((item) => [item.label, item.value]),
  );
  const used = new Set<string>();

  const figure = (label: string, tone?: ReportKpiTone): ReportKpiFigure | undefined => {
    const value = values.get(label);
    if (value === undefined) {
      return undefined;
    }
    used.add(label);
    return tone === undefined ? { label, value } : { label, value, tone };
  };

  const cards: ReportKpiCard[] = REPORT_KPI_CARDS[type].map((spec) => ({
    heading: spec.heading,
    headline: figure(spec.headline),
    items: spec.items
      .map((item) => figure(item.label, item.tone))
      .filter((item): item is ReportKpiFigure => item !== undefined),
  }));

  const others = [...values]
    .filter(([label]) => !used.has(label))
    .map(([label, value]) => ({ label, value }));
  if (others.length > 0) {
    cards.push({ heading: REPORT_KPI_OTHER_HEADING, headline: undefined, items: others });
  }

  return cards.filter((card) => card.headline !== undefined || card.items.length > 0);
};
