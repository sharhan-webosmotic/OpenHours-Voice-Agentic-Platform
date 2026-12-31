import { z } from 'zod';

/**
 * The overview's contract: aggregates only, for the dashboard's cards and charts.
 *
 * ─── NOTHING HERE NAMES A PERSON ────────────────────────────────────────────────
 *
 * Counts, sums and per-day series. No patient, no number, no transcript. That is why the
 * route is not marked PHI-sensitive and why a platform role, whose `analytics` scope is
 * `usage` ("aggregate counts only, never per-patient figures"), may read it. The tables on
 * the same screen that DO name people come from the appointment and call endpoints, which
 * are audited on their own.
 */

export const OVERVIEW_RANGES = ['today', '7d', '30d', 'month', 'last-month'] as const;

export type OverviewRange = (typeof OVERVIEW_RANGES)[number];

export const overviewQuerySchema = z.object({
  range: z.enum(OVERVIEW_RANGES).default('7d'),
  organisationId: z.uuid().optional(),
});

export type OverviewQuery = z.infer<typeof overviewQuerySchema>;

export const FIGURE_RANGES = ['7d', '30d'] as const;

export type FigureRange = (typeof FIGURE_RANGES)[number];

export const figuresQuerySchema = z.object({
  range: z.enum(FIGURE_RANGES).default('7d'),
  organisationId: z.uuid().optional(),
});

export type FiguresQuery = z.infer<typeof figuresQuerySchema>;

const total = z.number().int().nonnegative();

/** A clinic's totals for a period, for the platform team. Counts only, and no money (D-031). */
export const figuresResponseSchema = z.object({
  range: z.enum(FIGURE_RANGES),
  callsAnswered: total,
  bookedByAi: total,
  bookedByStaff: total,
  visitsCompleted: total,
  cancelled: total,
  noShows: total,
  newPatients: total,
});

export type Figures = Readonly<z.infer<typeof figuresResponseSchema>>;

const metric = z.object({
  value: z.number().int().nonnegative(),
  /** The same measure over the equal period immediately before, for the delta. */
  previous: z.number().int().nonnegative(),
});

const aiRevenueSchema = z.object({
  today: z.number().int().nonnegative(),
  week: z.number().int().nonnegative(),
  month: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});

export type AiRevenue = Readonly<z.infer<typeof aiRevenueSchema>>;

export const overviewResponseSchema = z.object({
  range: z.enum(OVERVIEW_RANGES),
  from: z.string(),
  to: z.string(),
  timeZone: z.string(),
  /** ISO 4217. Every price on the platform is integer minor units in this currency. */
  currency: z.string(),
  /** Current bill totals in minor units, available to principals who can read visit charges. */
  aiRevenue: aiRevenueSchema.optional(),
  kpis: z.object({
    callsAnswered: metric,
    aiBookings: metric,
    /** Appointments still awaiting confirmation on any date, and how many arrived today. */
    bookingRequests: z.object({
      value: z.number().int().nonnegative(),
      today: z.number().int().nonnegative(),
    }),
    /** Calls needing attention on any date (flagged, or unanswered), and how many today. */
    needsAttention: z.object({
      value: z.number().int().nonnegative(),
      today: z.number().int().nonnegative(),
    }),
  }),
  daily: z.array(
    z.object({
      day: z.string(),
      callsAnswered: z.number().int().nonnegative(),
      aiBookings: z.number().int().nonnegative(),
      bookingRequests: z.number().int().nonnegative(),
      needsAttention: z.number().int().nonnegative(),
    }),
  ),
  /** Every call in the range by its recorded outcome, including the ones nobody classified. */
  outcomes: z.object({
    BOOKED: z.number().int().nonnegative(),
    RESCHEDULED: z.number().int().nonnegative(),
    CANCELLED: z.number().int().nonnegative(),
    INFORMATION: z.number().int().nonnegative(),
    TRANSFERRED: z.number().int().nonnegative(),
    NONE: z.number().int().nonnegative(),
  }),
  agent: z.object({
    lastCallAt: z.string().nullable(),
  }),
});
