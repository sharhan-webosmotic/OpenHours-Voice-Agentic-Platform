import type { ReactNode } from 'react';
import {
  OVERVIEW_RANGES,
  type OverviewRange,
  type OverviewResult,
  type SarvamMappingView,
} from '@clinicai/api-client';
import type { VoiceAgentStatus } from '@clinicai/shared';
import {
  AudioLines,
  CalendarCheck,
  Headset,
  PhoneIncoming,
  Percent,
  type LucideIcon,
} from 'lucide-react';
import { Card } from '../../components/ui/Card';
import { Segmented } from '../../components/ui/Segmented';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { formatDateTime } from '../../lib/clinicTime';
import { formatPhone } from '../../lib/phone';
import { VOICE_AGENT_BADGE, voiceAgentSentence } from '../../lib/voiceAgentState';
import { deltaOf } from '../overview/cards';

/**
 * The voice agent's dashboard, at the top of Call History.
 *
 * ─── WHERE EACH FIGURE COMES FROM ───────────────────────────────────────────────
 *
 * The agent's identity (its number, the Sarvam app version, the prompt version) is the
 * clinic's Sarvam mapping, which is configuration and names no patient. Its status, its last
 * call and every count are the overview endpoint's, the same numbers the overview shows, so
 * the two screens cannot disagree. Nothing here is computed from the page of calls below it,
 * which is paged and filtered and would make the counts move with the search box.
 *
 * ─── THE STATE IS THE SERVER'S ──────────────────────────────────────────────────
 *
 * `clinic.voiceAgent`, worked out once from every part the agent needs. The first version
 * read the agent row's status, which defaults to ACTIVE when the console creates a clinic,
 * so an agent nobody had connected showed "Live" here.
 *
 * ─── ITS OWN SPARKLINE AND PERIOD CONTROL (2026-11-25 redesign) ─────────────────
 *
 * Only the arithmetic (`deltaOf`) is shared with the overview. The drawing is this screen's,
 * so a change to the overview's cards cannot move the call screen's layout, and the tiles
 * take their colour from a token class rather than a hex string passed in.
 */

/** The period, short enough to sit in one pill beside the card's title. */
const PERIOD_LABELS: Record<OverviewRange, string> = {
  today: 'Today',
  '7d': '7 days',
  '30d': '30 days',
  month: 'This month',
  'last-month': 'Last month',
};

const PERIOD_OPTIONS = OVERVIEW_RANGES.map((range) => ({
  value: range,
  label: PERIOD_LABELS[range],
}));

/** What a change is measured against, in words. */
const COMPARED_WITH: Record<OverviewRange, string> = {
  today: 'vs yesterday',
  '7d': 'vs last week',
  '30d': 'vs previous 30 days',
  month: 'vs last month',
  'last-month': 'vs the month before',
};

const DELTA_TONE = { up: 'text-success', down: 'text-danger', flat: 'text-muted' } as const;

const Change = ({
  metric,
  range,
}: {
  readonly metric: { readonly value: number; readonly previous: number };
  readonly range: OverviewRange;
}) => {
  const delta = deltaOf(metric.value, metric.previous);

  return (
    <>
      <span className={cn('font-semibold', DELTA_TONE[delta.direction])}>{delta.text}</span>
      <span className="text-muted"> {COMPARED_WITH[range]}</span>
    </>
  );
};

/**
 * A quiet trend line in the tile's own colour (`currentColor`), with a faint wash under it.
 * Decoration: the figure above it is the information, so it is hidden from assistive tech.
 */
const Trend = ({ values }: { readonly values: readonly number[] }) => {
  const width = 112;
  const height = 36;
  const series = values.length < 2 ? [values[0] ?? 0, values[0] ?? 0] : values;
  const max = Math.max(...series, 0);
  const points = series.map(
    (value, index) =>
      [
        (index / (series.length - 1)) * (width - 2) + 1,
        max === 0 ? height - 2 : height - 3 - (value / max) * (height - 8),
      ] as const,
  );
  const line = points
    .map(([x, y], index) => `${index === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`)
    .join(' ');

  return (
    <svg
      aria-hidden="true"
      width={width}
      height={height}
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      fill="none"
    >
      <path
        d={`${line} L ${String(width - 1)} ${String(height)} L 1 ${String(height)} Z`}
        fill="currentColor"
        fillOpacity="0.07"
      />
      <path
        d={line}
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

const Fact = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-1">
    <dt className="text-muted text-xs">{label}</dt>
    <dd className="m-0 truncate font-semibold text-default text-sm">{children}</dd>
  </div>
);

export const AgentCard = ({
  mapping,
  voiceAgent,
  lastCallAt,
  timeZone,
  range,
  onRangeChange,
}: {
  readonly mapping: SarvamMappingView | null;
  readonly voiceAgent: VoiceAgentStatus;
  /** Undefined for a role that may not read analytics, which is where it comes from. */
  readonly lastCallAt: string | null | undefined;
  readonly timeZone: string;
  readonly range: OverviewRange | undefined;
  readonly onRangeChange: (next: OverviewRange) => void;
}) => {
  const badge = VOICE_AGENT_BADGE[voiceAgent.state];

  return (
    <Card className="mb-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-4">
          <span
            aria-hidden="true"
            className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[image:var(--ca-gradient-brand)] text-inverse shadow-accent-strong"
          >
            <AudioLines size={22} />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="m-0 font-bold text-default text-lg tracking-[-0.3px]">
                AI Receptionist
              </h2>
              <Badge kind={badge.kind}>{badge.label}</Badge>
            </div>
            <p className="m-0 max-w-[62ch] text-muted text-sm">
              Voice agent powered by Sarvam. It answers, books, reschedules and cancels, and never
              gives clinical advice.
            </p>
            {voiceAgent.state !== 'LIVE' && (
              <p className="m-0 pt-0.5 font-semibold text-default text-xs">
                {voiceAgentSentence(voiceAgent)}
              </p>
            )}
          </div>
        </div>
        {range !== undefined && (
          <Segmented
            label="Period"
            size="sm"
            value={range}
            options={PERIOD_OPTIONS}
            onChange={onRangeChange}
          />
        )}
      </div>

      <dl className="m-0 mt-5 grid grid-cols-2 gap-x-6 gap-y-4 rounded-xl bg-surface-muted px-5 py-4 md:grid-cols-4">
        <Fact label="Agent number">
          {mapping?.agentPhone == null ? 'Not assigned' : formatPhone(mapping.agentPhone)}
        </Fact>
        <Fact label="Last call">
          {lastCallAt === undefined
            ? 'Not shown'
            : lastCallAt === null
              ? 'No calls yet'
              : formatDateTime(lastCallAt, timeZone)}
        </Fact>
        <Fact label="Sarvam app version">{mapping?.sarvamAppVersion ?? 'Not set'}</Fact>
        <Fact label="Prompt version">{mapping?.promptVersion ?? 'Not set'}</Fact>
      </dl>
    </Card>
  );
};

/** The four tile tones: a tinted icon tile, and the same colour for the trend line. */
const TONES = {
  accent: { tile: 'bg-accent-surface text-accent', line: 'text-accent' },
  success: { tile: 'bg-success-surface text-success', line: 'text-success' },
  ink: { tile: 'bg-surface-muted text-default', line: 'text-default' },
  warning: { tile: 'bg-warning-surface text-warning', line: 'text-warning' },
} as const;

const Metric = ({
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
  readonly value: string;
  readonly detail: ReactNode;
  readonly trend?: readonly number[] | undefined;
}) => (
  <Card padded={false} className="relative flex min-h-[132px] flex-col gap-3 overflow-hidden p-5">
    <div className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className={cn('grid size-8 place-items-center rounded-[10px]', TONES[tone].tile)}
      >
        <Icon size={16} />
      </span>
      <h3 className="m-0 font-medium text-muted text-sm">{label}</h3>
    </div>
    <p className="m-0 font-bold text-[1.875rem] text-default tabular-nums leading-none tracking-[-0.8px]">
      {value}
    </p>
    <p className="m-0 pr-24 text-xs leading-snug">{detail}</p>
    {trend !== undefined && (
      <span className={cn('absolute right-4 bottom-4', TONES[tone].line)}>
        <Trend values={trend} />
      </span>
    )}
  </Card>
);

/**
 * Bookings over answered calls. Undefined with no calls, because 0 of 0 is not 0%.
 */
export const bookingRate = (overview: OverviewResult): number | undefined =>
  overview.kpis.callsAnswered.value === 0
    ? undefined
    : Math.round((overview.kpis.aiBookings.value / overview.kpis.callsAnswered.value) * 100);

export const VoiceMetrics = ({ overview }: { readonly overview: OverviewResult | undefined }) => {
  const rate = overview === undefined ? undefined : bookingRate(overview);

  return (
    <div className="mb-8 grid grid-cols-2 gap-4 xl:grid-cols-4">
      <Metric
        label="Calls answered"
        icon={PhoneIncoming}
        tone="accent"
        value={overview === undefined ? '—' : String(overview.kpis.callsAnswered.value)}
        detail={
          overview === undefined ? null : (
            <Change metric={overview.kpis.callsAnswered} range={overview.range} />
          )
        }
        trend={overview?.daily.map((day) => day.callsAnswered)}
      />
      <Metric
        label="Booked by the agent"
        icon={CalendarCheck}
        tone="success"
        value={overview === undefined ? '—' : String(overview.kpis.aiBookings.value)}
        detail={
          overview === undefined ? null : (
            <Change metric={overview.kpis.aiBookings} range={overview.range} />
          )
        }
        trend={overview?.daily.map((day) => day.aiBookings)}
      />
      <Metric
        label="Booking rate"
        icon={Percent}
        tone="ink"
        value={rate === undefined ? '—' : `${String(rate)}%`}
        detail={<span className="text-muted">of answered calls ended in a booking</span>}
      />
      <Metric
        label="Handed to staff"
        icon={Headset}
        tone="warning"
        value={overview === undefined ? '—' : String(overview.outcomes.TRANSFERRED)}
        detail={<span className="text-muted">calls the agent passed to a person</span>}
      />
    </div>
  );
};
