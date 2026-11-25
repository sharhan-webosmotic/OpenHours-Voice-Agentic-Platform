import type { ReactNode } from 'react';
import { Link } from 'react-router';
import {
  ArrowRight,
  Bot,
  CalendarCheck2,
  CalendarDays,
  CircleCheck,
  CircleDot,
  CircleX,
  Plus,
  ChevronDown,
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

export const RANGE_LABELS: Record<OverviewRange, string> = {
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  month: 'This month',
  'last-month': 'Last month',
};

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

/**
 * The period dropdown, as a translucent pill on the hero's gradient. A native select, so the
 * keyboard and the screen reader get the platform's own control.
 */
export const PeriodSelect = ({
  value,
  onChange,
}: {
  readonly value: OverviewRange;
  readonly onChange: (next: OverviewRange) => void;
}) => (
  <label className="relative block">
    <span className="sr-only">Period</span>
    <select
      value={value}
      onChange={(event) => {
        onChange(event.target.value as OverviewRange);
      }}
      className="h-8 cursor-pointer appearance-none rounded-full border border-inverse/25 bg-inverse/15 pr-8 pl-3.5 font-semibold text-inverse text-xs backdrop-blur-sm hover:bg-inverse/25 [&>option]:text-default"
    >
      {(Object.keys(RANGE_LABELS) as OverviewRange[]).map((range) => (
        <option key={range} value={range}>
          {RANGE_LABELS[range]}
        </option>
      ))}
    </select>
    <ChevronDown
      size={14}
      aria-hidden="true"
      className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-inverse"
    />
  </label>
);

/** "2 min ago", "3 h ago", "4 days ago": how the reference words the agent's last activity. */
const relative = (instant: string, now: Date): string => {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(instant).getTime()) / 60_000));

  if (minutes < 1) {
    return 'just now';
  }
  if (minutes < 60) {
    return `${String(minutes)} min ago`;
  }
  if (minutes < 60 * 24) {
    return `${String(Math.round(minutes / 60))} h ago`;
  }

  const days = Math.round(minutes / (60 * 24));
  return `${String(days)} day${days === 1 ? '' : 's'} ago`;
};

/** Morning until noon, afternoon until five, evening after, in the CLINIC's hours. */
const greetingFor = (now: Date, timeZone: string): string => {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now),
  );

  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
};

/** Today's appointments, counted for the hero. Undefined while the day is loading. */
export type TodayCounts = {
  readonly booked: number;
  readonly seen: number;
  readonly toCome: number;
  readonly missed: number;
};

/**
 * The hero, the redesign's lead card: the brand gradient, the greeting, the agent's state as
 * a translucent pill, and today's appointment count as the one large figure on the screen,
 * the way the reference leads with its "84".
 *
 * ─── THE PILL SAYS ONLY WHAT IS TRUE ────────────────────────────────────────────
 *
 * "Live" is the server's verdict on the agent, and "Last active" is when it last took a call.
 * The reference's "Call Forwarding active" is NOT drawn: forwarding is the Android app, which
 * is built last and does not exist, and a chip asserting it is on would be the most
 * confident claim on the screen.
 */
export const HeroCard = ({
  personName,
  timeZone,
  agent,
  voiceAgent,
  today,
  range,
  onRangeChange,
  now,
}: {
  readonly personName: string;
  readonly timeZone: string;
  readonly agent: OverviewResult['agent'] | undefined;
  /** The server's verdict on the agent, from the clinic. Undefined while it loads. */
  readonly voiceAgent: VoiceAgentStatus | undefined;
  readonly today: TodayCounts | undefined;
  readonly range: OverviewRange;
  readonly onRangeChange: (next: OverviewRange) => void;
  readonly now: Date;
}) => {
  const dateLine = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now);
  const state = voiceAgent?.state;

  const booked = today?.booked ?? 0;
  const done = (today?.seen ?? 0) + (today?.missed ?? 0);
  const progress = booked === 0 ? 0 : Math.round((done / booked) * 100);

  return (
    <section className="relative overflow-hidden rounded-card bg-[image:var(--ca-gradient-brand)] px-6 py-5 text-inverse shadow-accent-strong">
      {/*
       * The faint dot grid over the brand surface, fading in towards the ocean side: texture
       * only, so the surface reads as a material rather than a flat fill.
       */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[image:var(--ca-texture-dots)] bg-[size:var(--ca-texture-dots-size)] [mask-image:linear-gradient(90deg,transparent_10%,black_70%)]"
      />

      <div className="@container relative flex flex-col gap-3">
        {/* The header row: what this card is on the left, the period it reports on the right. */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="grid size-8 place-items-center rounded-lg border border-inverse/15 bg-inverse/10"
            >
              <CalendarDays size={16} />
            </span>
            <p className="m-0 font-semibold text-inverse/85 text-sm">{dateLine}</p>
          </div>
          <PeriodSelect value={range} onChange={onRangeChange} />
        </div>

        <div className="grid grid-cols-1 gap-5 @2xl:grid-cols-[minmax(0,1fr)_minmax(250px,300px)] @2xl:items-center">
          <div className="flex min-w-0 flex-col">
            <p className="m-0 font-bold text-[1.75rem] leading-tight tracking-[-0.7px]">
              {greetingFor(now, timeZone)}, {personName}
            </p>
            <p className="m-0 max-w-[440px] pt-1.5 text-inverse/75 text-sm">
              {voiceAgent === undefined
                ? 'Checking on your AI receptionist…'
                : voiceAgentSentence(voiceAgent)}
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-3">
              <span className="flex h-7 items-center gap-2 rounded-full border border-inverse/20 bg-inverse/10 pr-3 pl-2.5 font-semibold text-xs">
                <Bot size={14} aria-hidden="true" />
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
              <span className="font-medium text-inverse/65 text-xs">
                {agent?.lastCallAt === null || agent?.lastCallAt === undefined
                  ? 'No calls yet'
                  : `Last active ${relative(agent.lastCallAt, now)}`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-4">
              <Link
                to="/appointments?book=1"
                className="flex h-10 items-center gap-2 rounded-full bg-surface px-[18px] font-semibold text-default text-sm shadow-control transition-colors hover:bg-surface-muted"
              >
                <Plus size={16} aria-hidden="true" />
                Book a visit
              </Link>
              <Link
                to="/appointments?view=day"
                className="flex h-10 items-center gap-2 rounded-full border border-inverse/20 bg-inverse/10 px-[18px] font-semibold text-inverse text-sm transition-colors hover:bg-inverse/15"
              >
                Today’s schedule
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </div>
          </div>

          {/*
           * Today, on a frosted card, as the reference sets its status card: the count as the
           * card's title figure, then the day's three states as rows, then how much of the day
           * is behind the clinic.
           */}
          <div className="flex flex-col rounded-2xl border border-inverse/15 bg-inverse/[0.08] px-5 py-4 backdrop-blur-md">
            {/* The count on one line with its words, so the card stays short. */}
            <div className="flex items-baseline gap-2">
              <span className="font-bold text-[2rem] leading-none tabular-nums tracking-[-1px]">
                {today?.booked ?? '—'}
              </span>
              <span className="text-inverse/65 text-xs">appointments today</span>
            </div>

            <dl className="m-0 flex flex-col gap-1.5 pt-3">
              {(
                [
                  ['Seen', today?.seen, CircleCheck],
                  ['Still to come', today?.toCome, CircleDot],
                  ['No-shows', today?.missed, CircleX],
                ] as const
              ).map(([label, value, Mark]) => (
                <div key={label} className="flex items-center justify-between gap-3">
                  <dt className="flex items-center gap-2 text-inverse/80 text-sm">
                    <Mark size={15} aria-hidden="true" className="text-inverse/70" />
                    {label}
                  </dt>
                  <dd className="m-0 font-semibold text-sm tabular-nums">{value ?? '—'}</dd>
                </div>
              ))}
            </dl>

            <div className="flex flex-col gap-1 pt-3">
              <div
                role="progressbar"
                aria-label="Share of today's appointments behind the clinic"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
                className="h-1.5 overflow-hidden rounded-full bg-inverse/15"
              >
                {/* An SVG rect, so the width is an attribute rather than an inline style. */}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 100 2"
                  preserveAspectRatio="none"
                  className="block h-full w-full"
                >
                  <rect width={progress} height="2" rx="1" className="fill-inverse" />
                </svg>
              </div>
              <span className="text-inverse/60 text-xs">{progress}% of the day done</span>
            </div>
          </div>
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
}: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly tone: keyof typeof TONES;
  readonly value: number | undefined;
  readonly detail: ReactNode;
  readonly trend: readonly number[];
}) => (
  <Panel className="flex min-h-[150px] flex-col overflow-hidden p-5">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 font-medium text-muted text-sm">{label}</h3>
      <span className={cn('grid size-9 place-items-center rounded-xl', TONES[tone].tile)}>
        <Icon size={17} aria-hidden="true" />
      </span>
    </div>
    <p className="m-0 pt-2 font-bold text-[2rem] text-default leading-none tabular-nums tracking-[-1px]">
      {value ?? '—'}
    </p>
    <div className="flex flex-1 items-end justify-between gap-3 pt-3">
      <p className="m-0 flex flex-wrap items-center gap-1.5 text-xs">{detail}</p>
      <span className={cn('shrink-0', TONES[tone].line)}>
        <Sparkline values={trend} />
      </span>
    </div>
  </Panel>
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
}: {
  readonly overview: OverviewResult | undefined;
  readonly range: OverviewRange;
}) => {
  const daily = overview?.daily ?? [];

  return (
    <div className="grid grid-cols-2 gap-4 @4xl:grid-cols-4">
      <KpiCard
        label="Calls Answered"
        icon={PhoneIncoming}
        tone="blue"
        value={overview?.kpis.callsAnswered.value}
        detail={<Change metric={overview?.kpis.callsAnswered} range={range} />}
        trend={daily.map((day) => day.callsAnswered)}
      />
      <KpiCard
        label="AI Bookings"
        icon={CalendarCheck2}
        tone="green"
        value={overview?.kpis.aiBookings.value}
        detail={<Change metric={overview?.kpis.aiBookings} range={range} />}
        trend={daily.map((day) => day.aiBookings)}
      />
      <KpiCard
        label="Booking Requests"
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
              <span className="text-muted">awaiting review</span>
            </>
          )
        }
        trend={daily.map((day) => day.bookingRequests)}
      />
      <KpiCard
        label="Needs Attention"
        icon={TriangleAlert}
        tone="red"
        value={overview?.kpis.needsAttention.value}
        detail={<Change metric={overview?.kpis.needsAttention} range={range} />}
        trend={daily.map((day) => day.needsAttention)}
      />
    </div>
  );
};
