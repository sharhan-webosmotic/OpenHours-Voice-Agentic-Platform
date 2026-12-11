import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  Bot,
  CalendarCheck2,
  CalendarDays,
  Clock,
  Inbox,
  PhoneIncoming,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import type { OverviewRange, OverviewResult } from '@clinicai/api-client';
import type { VoiceAgentStatus } from '@clinicai/shared';
import { cn } from '../../components/ui/cn';
import { formatMoney } from '../../lib/clinicTime';
import { VOICE_AGENT_BADGE, voiceAgentSentence } from '../../lib/voiceAgentState';
import { Sparkline } from './charts';

/**
 * The overview's cards, each measured from the dashboard design's Figma export.
 *
 * ─── THE CARD ───────────────────────────────────────────────────────────────────
 *
 * White, the card radius, a hairline of the chrome border, and the card shadow, as every
 * card in the redesign. One component, so the cards on this screen cannot drift apart.
 *
 * ─── EVERY NUMBER IS THE API'S ──────────────────────────────────────────────────
 *
 * The reference shows 286 calls and $12,480. Those were the prototype's invented figures;
 * these cards show the clinic's own, from `GET /api/v1/analytics/overview`, in rupees,
 * including zero when zero is the truth.
 */

export const Panel = ({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string | undefined;
}) => (
  <section
    className={cn('rounded-card border border-border-chrome/70 bg-surface shadow-card', className)}
  >
    {children}
  </section>
);

/** What a delta is measured against, in words, for each range. */
const COMPARED_WITH: Record<OverviewRange, string> = {
  today: 'vs yesterday',
  '7d': 'vs last week',
  '30d': 'vs previous 30 days',
  month: 'vs last month',
  'last-month': 'vs the month before',
};

/**
 * A change as the design writes it, `+12.4%`, or the honest alternative.
 *
 * A percentage of zero is undefined, so a measure that was zero last period and is not now
 * reads "New" rather than "+Infinity%", and two zeros read "No change". Inventing a number
 * here would be the one figure on the screen that is not the clinic's.
 */
export const deltaOf = (
  value: number,
  previous: number,
): { readonly text: string; readonly direction: 'up' | 'down' | 'flat' } => {
  if (previous === 0) {
    return value === 0
      ? { text: 'No change', direction: 'flat' }
      : { text: 'New', direction: 'up' };
  }

  const change = ((value - previous) / previous) * 100;
  const rounded = Math.round(change * 10) / 10;

  if (rounded === 0) {
    return { text: '0%', direction: 'flat' };
  }

  return {
    text: `${rounded > 0 ? '+' : '−'}${String(Math.abs(rounded))}%`,
    direction: rounded > 0 ? 'up' : 'down',
  };
};

/** The delta pill: green for up, red for down, quiet for no change. Paired with an arrow. */
const DELTA_TONE = {
  up: 'bg-success-surface text-success',
  down: 'bg-danger-surface text-danger',
  flat: 'bg-surface-muted text-muted',
} as const;

/** Morning until noon, afternoon until five, evening after, in the CLINIC's hours. */
const greetingFor = (now: Date, timeZone: string): string => {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now),
  );

  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
};

/** Today's appointments, counted for the hero. Undefined while the day is loading. */
export type TodayCounts = {
  /** Every appointment today, cancelled ones included, so the three groups add up to it. */
  readonly total: number;
  readonly completed: number;
  /** Scheduled or confirmed: not yet seen, whatever the time. */
  readonly pending: number;
  /** Cancelled or a no-show, as the calendar's red dot groups them. */
  readonly cancelled: number;
  /** The next patient still to come today, by start time, or null when nobody is left. */
  readonly next: { readonly time: string; readonly name: string | null } | null;
};

const RING_RADIUS = 38;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/**
 * Today as a ring: green for completed, red for cancelled and white for pending, as the legend
 * beside it, with the total in the middle. The arcs are SVG attributes, so nothing is an inline style.
 */
const TodayRing = ({ counts }: { readonly counts: TodayCounts | undefined }) => {
  const total = counts?.total ?? 0;
  const completed = total === 0 ? 0 : ((counts?.completed ?? 0) / total) * RING_LENGTH;
  const cancelled = total === 0 ? 0 : ((counts?.cancelled ?? 0) / total) * RING_LENGTH;
  const pending = total === 0 ? 0 : ((counts?.pending ?? 0) / total) * RING_LENGTH;

  return (
    <div
      role="img"
      aria-label={
        counts === undefined
          ? 'Loading today’s appointments'
          : `${String(total)} appointments today: ${String(counts.completed)} completed, ${String(counts.pending)} pending, ${String(counts.cancelled)} cancelled`
      }
      className="relative grid size-[76px] shrink-0 place-items-center fit-short:size-[68px]"
    >
      <svg viewBox="0 0 92 92" aria-hidden="true" className="-rotate-90 absolute inset-0 size-full">
        <circle
          cx="46"
          cy="46"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="8"
          className="stroke-inverse/15"
        />
        {completed > 0 && (
          <circle
            cx="46"
            cy="46"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={`${String(completed)} ${String(RING_LENGTH)}`}
            className="stroke-success"
          />
        )}
        {cancelled > 0 && (
          <circle
            cx="46"
            cy="46"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={`${String(cancelled)} ${String(RING_LENGTH)}`}
            strokeDashoffset={-completed}
            className="stroke-danger"
          />
        )}
        {pending > 0 && (
          <circle
            cx="46"
            cy="46"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={`${String(pending)} ${String(RING_LENGTH)}`}
            strokeDashoffset={-(completed + cancelled)}
            className="stroke-inverse"
          />
        )}
      </svg>
      <span className="relative flex flex-col items-center leading-none">
        <span className="font-bold text-[1.5rem] tabular-nums tracking-[-0.8px] fit-short:text-[1.3125rem]">
          {counts?.total ?? '—'}
        </span>
        <span className="pt-0.5 font-semibold text-[0.5625rem] text-inverse/70 uppercase tracking-[0.8px]">
          Today
        </span>
      </span>
    </div>
  );
};

const REVENUE_PERIODS = [
  ['today', 'Today'],
  ['week', 'Week'],
  ['month', 'Month'],
  ['total', 'Total'],
] as const;

export const AiRevenueCard = ({ totals }: { readonly totals: OverviewResult['aiRevenue'] }) => {
  const [period, setPeriod] = useState<(typeof REVENUE_PERIODS)[number][0]>('today');

  return (
    <section
      aria-label="Revenue Impact"
      className="flex min-w-0 flex-col justify-center gap-1.5 rounded-2xl border border-inverse/15 bg-inverse/[0.08] px-4 py-3 fit-short:py-2.5"
    >
      <h2 className="m-0 font-semibold text-inverse/85 text-xs">Revenue Impact</h2>
      <p className="m-0 font-bold text-xl tabular-nums leading-tight" aria-live="polite">
        {totals === undefined ? '—' : formatMoney(totals[period])}
      </p>
      <div role="group" aria-label="AI Revenue period" className="-ml-2 flex flex-wrap gap-0.5">
        {REVENUE_PERIODS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={period === value}
            onClick={() => {
              setPeriod(value);
            }}
            className="min-h-7 rounded-full px-2 font-semibold text-inverse text-xs hover:bg-inverse/10 aria-pressed:bg-inverse/20 aria-pressed:hover:bg-inverse/25 max-sm:min-h-10"
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
};

/**
 * The hero: the brand gradient, the greeting, the agent's state, and today's appointments.
 *
 * TODAY ONLY, AND NOTHING TO DO HERE (2026-11-27). The screen is run by reception staff, so it
 * reports today and nothing else: the period filter is gone, and so are "Book a visit" and
 * "Today's schedule", which repeated the top bar's "New Appointment" and the calendar beside
 * this card. "Last active" went too: the Live pill already says whether the agent is working.
 *
 * TODAY'S APPOINTMENTS ARE A RING beside the greeting, filling green and red as the day is
 * worked, with completed, pending and cancelled beside it (the calendar's own words, 2026-11-27)
 * and the next patient under them.
 *
 * "Live" is the server's verdict on the agent. The reference's "Call Forwarding active" is
 * NOT drawn: forwarding is the Android app, which is built last and does not exist.
 */
export const HeroCard = ({
  timeZone,
  voiceAgent,
  today,
  now,
  revenue,
}: {
  readonly timeZone: string;
  /** The server's verdict on the agent, from the clinic. Undefined while it loads. */
  readonly voiceAgent: VoiceAgentStatus | undefined;
  readonly today: TodayCounts | undefined;
  readonly now: Date;
  readonly revenue: ReactNode;
}) => {
  const dateLine = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now);
  const state = voiceAgent?.state;
  const hasRevenue = revenue !== null;

  return (
    <section className="relative overflow-hidden rounded-card bg-[image:var(--ca-gradient-brand)] px-6 py-5 text-inverse shadow-accent-strong max-sm:px-4 fit-short:py-3.5">
      {/*
       * The faint dot grid over the brand surface, fading in towards the ocean side: texture
       * only, so the surface reads as a material rather than a flat fill.
       */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[image:var(--ca-texture-dots)] bg-[size:var(--ca-texture-dots-size)] [mask-image:linear-gradient(90deg,transparent_10%,black_70%)]"
      />

      {/*
       * ONE BAND, NOT A BLOCK (2026-12-04). The greeting on the left and the two figures on the
       * right, so the card is about 120px tall and the rest of the dashboard fits a laptop's
       * window under it. The figures drop under the greeting only when the column is narrow.
       */}
      <div className="relative grid grid-cols-1 items-center gap-4 @2xl:grid-cols-[minmax(0,1fr)_auto] @2xl:gap-5">
        <div className="flex min-w-0 flex-col">
          <p className="m-0 flex items-center gap-2 font-semibold text-inverse/80 text-sm">
            <CalendarDays size={15} aria-hidden="true" />
            {dateLine}
          </p>
          {/* The agent's pill sits beside the greeting, so it costs the card no line of its own. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1.5 fit-short:pt-1">
            <p className="m-0 font-bold text-[1.5rem] leading-tight tracking-[-0.6px] fit-short:text-[1.3125rem]">
              {/* No name (2026-12-04): the first word of an account's name is often not a name
                  at all, as "Demo Clinic Owner" greeting "Demo" showed. */}
              {greetingFor(now, timeZone)}
            </p>
            <span className="flex h-6 items-center gap-2 rounded-full border border-inverse/20 bg-inverse/10 pr-2.5 pl-2 font-semibold text-xs">
              <Bot size={13} aria-hidden="true" />
              <span
                aria-hidden="true"
                className={cn(
                  'size-2 rounded-full',
                  state === 'LIVE'
                    ? 'bg-success ring-2 ring-success/30'
                    : state === 'PARTLY_CONFIGURED'
                      ? 'bg-warning'
                      : 'bg-inverse/50',
                )}
              />
              {voiceAgent === undefined ? '…' : VOICE_AGENT_BADGE[voiceAgent.state].label}
            </span>
          </div>
          <p className="m-0 max-w-[440px] pt-1 text-inverse/75 text-sm fit-short:text-xs">
            {voiceAgent === undefined
              ? 'Checking on your AI receptionist…'
              : voiceAgentSentence(voiceAgent)}
          </p>
        </div>

        <div
          className={cn(
            'grid min-w-0 grid-cols-1 gap-3',
            hasRevenue && '@lg:grid-cols-[auto_auto]',
          )}
        >
          {revenue}
          <section
            aria-label="Today's appointments"
            className="flex min-w-0 items-center gap-4 rounded-2xl border border-inverse/15 bg-inverse/[0.08] px-4 py-3 backdrop-blur-md fit-short:py-2.5"
          >
            <TodayRing counts={today} />
            <div className="flex min-w-0 flex-col gap-1.5 fit-short:gap-1">
              <dl className="m-0 flex min-w-[132px] flex-col gap-1 fit-short:gap-0.5">
                {(
                  [
                    ['Completed', today?.completed, 'bg-success'],
                    ['Pending', today?.pending, 'bg-inverse'],
                    ['Cancelled', today?.cancelled, 'bg-danger'],
                  ] as const
                ).map(([label, value, dot]) => (
                  <div key={label} className="flex items-center justify-between gap-3">
                    <dt className="flex items-center gap-2 text-inverse/80 text-xs">
                      <span aria-hidden="true" className={cn('size-2 rounded-full', dot)} />
                      {label}
                    </dt>
                    <dd className="m-0 font-semibold text-xs tabular-nums">{value ?? '—'}</dd>
                  </div>
                ))}
              </dl>

              <p className="m-0 flex max-w-[200px] items-center gap-1.5 border-inverse/10 border-t pt-1.5 text-[0.6875rem] fit-short:pt-1">
                <Clock size={12} aria-hidden="true" className="shrink-0 text-inverse/60" />
                {today === undefined ? (
                  <span className="text-inverse/70">…</span>
                ) : today.next === null ? (
                  <span className="text-inverse/70">No more appointments today</span>
                ) : (
                  <span className="min-w-0 truncate text-inverse/70">
                    Next · <strong className="font-semibold text-inverse">{today.next.time}</strong>
                    {today.next.name !== null && (
                      <span className="text-inverse/85"> · {today.next.name}</span>
                    )}
                  </span>
                )}
              </p>
            </div>
          </section>
        </div>
      </div>
    </section>
  );
};

/** Each card's tint: the icon tile's wash and the sparkline's ink, both from tokens. */
const TONES = {
  blue: { tile: 'bg-accent-surface text-accent', line: 'text-accent' },
  green: { tile: 'bg-success-surface text-success', line: 'text-success' },
  orange: { tile: 'bg-warning-surface text-warning', line: 'text-warning' },
  red: { tile: 'bg-danger-surface text-danger', line: 'text-danger' },
} as const;

/**
 * One KPI card: the label and a tinted icon tile across the top, the figure large, the
 * change as a pill under it, and the trend as a quiet line along the foot.
 */
export const KpiCard = ({
  label,
  icon: Icon,
  tone,
  value,
  detail,
  trend,
  to,
}: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly tone: keyof typeof TONES;
  readonly value: number | undefined;
  readonly detail: ReactNode;
  readonly trend: readonly number[];
  /** The list behind the number (2026-11-27): the card opens the rows it counted. */
  readonly to: string;
}) => (
  <Link
    to={to}
    className="group block rounded-card focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
  >
    <Panel className="flex h-full min-h-[150px] flex-col overflow-hidden p-5 transition-shadow max-sm:p-4 group-hover:shadow-popover fit:min-h-[132px] fit-short:min-h-0 fit-short:px-4 fit-short:py-3">
      <div className="flex items-center justify-between gap-2 max-sm:items-start">
        <h3 className="m-0 font-medium text-muted text-sm leading-snug fit-short:text-[0.8125rem]">
          {label}
        </h3>
        <span
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-xl max-sm:size-8 fit-short:size-7 fit-short:rounded-lg',
            TONES[tone].tile,
          )}
        >
          <Icon size={17} aria-hidden="true" />
        </span>
      </div>
      <p className="m-0 pt-2 font-bold text-[2rem] text-default leading-none tabular-nums tracking-[-1px] fit-short:pt-1 fit-short:text-[1.625rem]">
        {value ?? '—'}
      </p>
      <div className="flex flex-1 items-end justify-between gap-3 pt-3 fit-short:pt-2">
        <p className="m-0 flex flex-wrap items-center gap-1.5 text-xs">{detail}</p>
        {trend.length > 1 && (
          // Dropped on a short screen, where the tile is narrow: the change pill already says
          // which way the day is going, and the line would push the words onto a second row.
          <span className={cn('shrink-0 fit-short:hidden', TONES[tone].line)}>
            <Sparkline values={trend} />
          </span>
        )}
      </div>
    </Panel>
  </Link>
);

/** "+12.4% vs last week": the change as a pill with an arrow, then what it is against. */
export const Change = ({
  metric,
  range,
}: {
  readonly metric: { readonly value: number; readonly previous: number } | undefined;
  readonly range: OverviewRange;
}) => {
  if (metric === undefined) {
    return <span className="text-muted">&nbsp;</span>;
  }

  const delta = deltaOf(metric.value, metric.previous);
  const Arrow =
    delta.direction === 'up' ? TrendingUp : delta.direction === 'down' ? TrendingDown : null;

  return (
    <>
      <span
        className={cn(
          'inline-flex h-5 items-center gap-1 rounded-full px-1.5 font-semibold',
          DELTA_TONE[delta.direction],
        )}
      >
        {Arrow !== null && <Arrow size={12} aria-hidden="true" />}
        <span>{delta.text}</span>
      </span>
      <span className="text-muted">{COMPARED_WITH[range]}</span>
    </>
  );
};

export const KpiRow = ({
  overview,
  range,
  today,
}: {
  readonly overview: OverviewResult | undefined;
  readonly range: OverviewRange;
  /** The clinic's today, which the lists the cards open are filtered to. */
  readonly today: string;
}) => {
  const daily = overview?.daily ?? [];

  return (
    <div className="grid grid-cols-2 gap-4 max-sm:gap-3 @2xl:grid-cols-4 fit-short:gap-3">
      <KpiCard
        label="Calls Answered"
        icon={PhoneIncoming}
        tone="blue"
        value={overview?.kpis.callsAnswered.value}
        detail={<Change metric={overview?.kpis.callsAnswered} range={range} />}
        trend={daily.map((day) => day.callsAnswered)}
        to={`/calls?day=${today}&direction=INBOUND&status=COMPLETED`}
      />
      <KpiCard
        label="AI Bookings"
        icon={CalendarCheck2}
        tone="green"
        value={overview?.kpis.aiBookings.value}
        detail={<Change metric={overview?.kpis.aiBookings} range={range} />}
        trend={daily.map((day) => day.aiBookings)}
        to={`/appointments?scope=ai&madeOn=${today}`}
      />
      <KpiCard
        label="Awaiting confirmation"
        icon={Inbox}
        tone="orange"
        value={overview?.kpis.bookingRequests.value}
        detail={
          overview === undefined ? (
            <span>&nbsp;</span>
          ) : (
            <>
              <span className="inline-flex h-5 items-center rounded-full bg-success-surface px-1.5 font-semibold text-success">
                +{overview.kpis.bookingRequests.today} today
              </span>
              <span className="text-muted">booked today</span>
            </>
          )
        }
        trend={daily.map((day) => day.bookingRequests)}
        to="/appointments?scope=awaiting"
      />
      <KpiCard
        label="Needs Attention"
        icon={TriangleAlert}
        tone="red"
        value={overview?.kpis.needsAttention.value}
        detail={<Change metric={overview?.kpis.needsAttention} range={range} />}
        trend={daily.map((day) => day.needsAttention)}
        to={`/calls?day=${today}&attention=flagged`}
      />
    </div>
  );
};
