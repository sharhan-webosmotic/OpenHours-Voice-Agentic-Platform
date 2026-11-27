import type { ReactNode } from 'react';
import {
  Bot,
  CalendarCheck2,
  CalendarDays,
  CircleCheck,
  CircleDot,
  CircleX,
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
  readonly booked: number;
  readonly seen: number;
  readonly toCome: number;
  readonly missed: number;
};

/**
 * The hero: the brand gradient, the greeting, the agent's state, and today's appointments.
 *
 * TODAY ONLY, AND NOTHING TO DO HERE (2026-11-27). The screen is run by reception staff, so it
 * reports today and nothing else: the period filter is gone, and so are "Book a visit" and
 * "Today's schedule", which repeated the top bar's "New Appointment" and the calendar beside
 * this card. "Last active" went too: the Live pill already says whether the agent is working.
 *
 * TODAY'S APPOINTMENTS ARE A COMPACT CARD beside the greeting: the total as its heading, and
 * seen, yet to come and did not come as one short row under it, in the words the desk uses.
 *
 * "Live" is the server's verdict on the agent. The reference's "Call Forwarding active" is
 * NOT drawn: forwarding is the Android app, which is built last and does not exist.
 */
export const HeroCard = ({
  personName,
  timeZone,
  voiceAgent,
  today,
  now,
}: {
  readonly personName: string;
  readonly timeZone: string;
  /** The server's verdict on the agent, from the clinic. Undefined while it loads. */
  readonly voiceAgent: VoiceAgentStatus | undefined;
  readonly today: TodayCounts | undefined;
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

      <div className="relative grid grid-cols-1 items-center gap-5 @2xl:grid-cols-[minmax(0,1fr)_auto]">
        <div className="flex min-w-0 flex-col">
          <p className="m-0 flex items-center gap-2 font-semibold text-inverse/80 text-sm">
            <CalendarDays size={15} aria-hidden="true" />
            {dateLine}
          </p>
          <p className="m-0 pt-1.5 font-bold text-[1.5rem] leading-tight tracking-[-0.6px] @4xl:text-[1.75rem] @4xl:tracking-[-0.7px]">
            {greetingFor(now, timeZone)}, {personName}
          </p>
          <p className="m-0 max-w-[440px] pt-1 text-inverse/75 text-sm">
            {voiceAgent === undefined
              ? 'Checking on your AI receptionist…'
              : voiceAgentSentence(voiceAgent)}
          </p>
          <span className="mt-3 flex h-7 items-center gap-2 self-start rounded-full border border-inverse/20 bg-inverse/10 pr-3 pl-2.5 font-semibold text-xs">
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
        </div>

        {/*
         * Today's appointments: the total as the card's heading, and seen, yet to come and did
         * not come as one row of smaller figures under it, so the card stays short and narrow.
         */}
        <section
          aria-label="Today's appointments"
          className="flex w-full flex-col gap-3 rounded-2xl border border-inverse/15 bg-inverse/[0.08] px-5 py-4 backdrop-blur-md @2xl:w-[330px] @4xl:w-[380px]"
        >
          <p className="m-0 flex items-baseline gap-2">
            <span className="font-bold text-[2rem] leading-none tabular-nums tracking-[-1px]">
              {today?.booked ?? '—'}
            </span>
            <span className="font-semibold text-inverse/85 text-sm">appointments today</span>
          </p>

          <dl className="m-0 grid grid-cols-3 gap-2">
            {(
              [
                ['Seen', today?.seen, CircleCheck],
                ['Yet to come', today?.toCome, CircleDot],
                ['Did not come', today?.missed, CircleX],
              ] as const
            ).map(([label, value, Mark]) => (
              <div
                key={label}
                className="flex flex-col-reverse gap-0.5 rounded-xl bg-inverse/[0.07] px-2.5 py-2"
              >
                <dt className="whitespace-nowrap text-[0.6875rem] text-inverse/70">{label}</dt>
                <dd className="m-0 flex items-center gap-1.5 font-semibold text-base leading-tight tabular-nums">
                  {value ?? '—'}
                  <Mark size={13} aria-hidden="true" className="text-inverse/60" />
                </dd>
              </div>
            ))}
          </dl>

          <div className="flex items-center gap-3">
            <div
              role="progressbar"
              aria-label="Today's appointments done"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-inverse/15"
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
            <span className="shrink-0 text-inverse/70 text-xs tabular-nums">
              {today === undefined ? '…' : `${String(done)} of ${String(booked)} done`}
            </span>
          </div>
        </section>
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
      {trend.length > 1 && (
        <span className={cn('shrink-0', TONES[tone].line)}>
          <Sparkline values={trend} />
        </span>
      )}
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
