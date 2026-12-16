import { useState } from 'react';
import { Link } from 'react-router';
import { ChevronRight, PhoneIncoming, PhoneMissed, PhoneOutgoing } from 'lucide-react';
import type { AppointmentView, CallView } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { CardHeader } from '../../components/ui/Card';
import { cn } from '../../components/ui/cn';
import { ListSkeleton } from '../../components/ui/Skeleton';
import { OverviewSkeleton } from './OverviewSkeleton';
import { Badge } from '../../components/ui/Table';
import { errorMessage } from '../../lib/problem';
import { clinicToday, formatDate, formatTime } from '../../lib/clinicTime';
import { useCan } from '../../lib/useCan';
import { useNow } from '../../lib/useNow';
import { shownAgent } from '../../lib/voiceAgentState';
import { useClinic } from '../clinic/api';
import { useAgendaQuery } from '../appointments/api';
import { useCallsQuery } from '../calls/api';
import { CallDetail } from '../calls/CallDetail';
import {
  callerLabel,
  saidOnTheCall,
  directionLabel,
  durationLabel,
  statusBadge as callBadge,
  statusLabel as callStatus,
} from '../calls/status';
import { useOverviewQuery } from './api';
import { CalendarCard } from './CalendarCard';
import { FreeSlotsCard } from './FreeSlotsCard';
import { DASHBOARD_GRID } from './layout';
import { AiRevenueCard, HeroCard, KpiRow, Panel, type TodayCounts } from './cards';

/**
 * The Overview, as the dashboard design lays it out and as the clinic's reference crops show.
 *
 * ─── THE GRID IS THE EXPORT'S ───────────────────────────────────────────────────
 *
 * Everything on the left flexes and the calendar keeps a fixed column, 360px on a 1280px
 * laptop growing to 440px on a large monitor. Below 1280px the calendar drops under the rest
 * rather than squeezing the cards, because a calendar at 300px wide is a calendar nobody can tap.
 *
 * ─── ONE WINDOW HIGH ON A LAPTOP (2026-12-04) ───────────────────────────────────
 *
 * Clinics run this screen on laptops and small monitors and want all of it in view. So from
 * 1280px wide, in a window at least 576px tall (the `fit` variant in theme.css), the grid is
 * exactly the window under the top bar: the greeting and the figures keep their height, the
 * calls and the free slots share what is left, and every list scrolls inside its own card
 * rather than the page. A short window (`fit-short`, a 1366x768 laptop) draws the cards
 * tighter. Smaller than either, the page scrolls as every other page does.
 *
 * ─── WHERE EACH NUMBER COMES FROM ───────────────────────────────────────────────
 *
 * The cards from `GET /api/v1/analytics/overview`. The calendar from the agenda and the
 * availability endpoints. The two tables at the foot from the call list and the appointment
 * list, which are the PHI-bearing reads and are audited as such.
 */

/**
 * Today's appointments as the hero counts them, in the calendar's words (2026-11-27): completed,
 * pending (scheduled or confirmed, whatever the time) and cancelled (a no-show with it, as the
 * calendar's red dot has it). The total is every appointment today, so the three add up to it.
 * "Next" is the first pending one still ahead of now.
 */
const todayCounts = (
  appointments: readonly AppointmentView[] | undefined,
  now: Date,
  timeZone: string,
): TodayCounts | undefined => {
  if (appointments === undefined) {
    return undefined;
  }

  const pending = appointments.filter(
    (row) => row.status === 'SCHEDULED' || row.status === 'CONFIRMED',
  );
  const next = pending
    .filter((row) => new Date(row.startAt).getTime() > now.getTime())
    .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())[0];

  return {
    total: appointments.length,
    completed: appointments.filter((row) => row.status === 'COMPLETED').length,
    pending: pending.length,
    cancelled: appointments.filter((row) => row.status === 'CANCELLED' || row.status === 'NO_SHOW')
      .length,
    next:
      next === undefined
        ? null
        : { time: formatTime(next.startAt, timeZone), name: next.patient.fullName },
  };
};

/**
 * How often the dashboard re-reads what other people and devices change (2026-12-16): the AI
 * receptionist's state, today's figures and appointments, and the recent calls. Paused while
 * the tab is hidden, and a return to the tab re-reads at once (`refetchOnFocus`).
 */
const LIVE_MS = 30_000;
const LIVE = { pollingInterval: LIVE_MS, skipPollingIfUnfocused: true } as const;

export const OverviewPage = () => {
  const canReadRevenue = useCan('visit_charges', 'read');
  const { data: clinic, isLoading: clinicLoading } = useClinic({ pollingInterval: LIVE_MS });
  // Re-read every minute, so Live and Offline follow the AI hours without a reload.
  const now = useNow();

  const timeZone = clinic?.organisation.timezone ?? 'UTC';
  const today = clinicLoading ? '' : clinicToday(timeZone);

  /**
   * TODAY, ALWAYS (2026-11-27). The reception desk works the day in front of it, so the figures
   * are today's, each compared with yesterday, and there is no period to choose.
   */
  const overview = useOverviewQuery({ range: 'today' }, { skip: clinicLoading, ...LIVE });
  // The same day query the calendar makes, so this costs no second request.
  const todayAgenda = useAgendaQuery({ range: 'day', on: today }, { skip: today === '', ...LIVE });
  const counts = todayCounts(todayAgenda.data?.appointments, now, timeZone);

  if (clinicLoading || today === '') {
    return <OverviewSkeleton />;
  }

  return (
    <>
      {/*
       * The page's own heading, visually hidden. The design opens on the greeting card with
       * no title above it, and a page still needs a landmark heading named after it.
       */}
      <h1 className="sr-only">Dashboard</h1>

      {/*
       * THE LEFT COLUMN IS A CONTAINER, and the cards inside it lay out by its width rather
       * than by the window's. Beside the calendar on a 1440px laptop it is about 720px wide,
       * far narrower than the window breakpoint implied, and viewport rules squeezed the
       * activity card into one word per line.
       */}
      <div className={DASHBOARD_GRID}>
        <div className="@container flex min-w-0 flex-col gap-5 fit:min-h-0 fit-short:gap-3">
          <div className="shrink-0">
            <HeroCard
              timeZone={timeZone}
              agent={
                clinic === undefined
                  ? undefined
                  : shownAgent(clinic.voiceAgent, clinic.aiHours, now, timeZone)
              }
              today={counts}
              now={now}
              revenue={canReadRevenue ? <AiRevenueCard totals={overview.data?.aiRevenue} /> : null}
            />
          </div>

          {overview.isError && (
            <div className="flex flex-col items-start gap-3">
              <Alert kind="danger">
                {errorMessage(overview.error, 'The overview figures could not be loaded.')}
              </Alert>
              <Button
                kind="secondary"
                onClick={() => {
                  void overview.refetch();
                }}
              >
                Try again
              </Button>
            </div>
          )}

          <KpiRow overview={overview.data} range="today" today={today} />
          {/*
           * Side by side once the column has the room (672px), the calls a little wider, filling
           * down to the calendar's foot; stacked below that. In the whole-window layout the row
           * takes whatever height is left, shared equally when stacked, and never less than
           * nothing, so the lists inside scroll instead of pushing the page.
           */}
          {/*
           * Never shorter than 17rem (2026-12-16): below that, in a short or narrowed window, the
           * calls list collapsed to nothing and the free slots spilled out of their card. The
           * page scrolls a little instead, which reads better than an empty card.
           */}
          <div className="grid gap-5 @2xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] fit:min-h-[17rem] fit:flex-1 fit:auto-rows-[minmax(17rem,1fr)] fit-short:gap-3">
            <RecentCalls timeZone={timeZone} />
            <FreeSlotsCard timeZone={timeZone} today={today} />
          </div>
        </div>

        <CalendarCard timeZone={timeZone} today={today} />
      </div>
    </>
  );
};

/** "View all", as a quiet pill: the card's way into the full screen. */
const ViewAll = ({ to, label }: { readonly to: string; readonly label: string }) => (
  <Link
    to={to}
    aria-label={label}
    className="inline-flex h-8 items-center gap-1 rounded-full bg-surface-muted pr-2.5 pl-3.5 font-semibold text-default text-xs hover:bg-border"
  >
    View all
    <ChevronRight size={14} aria-hidden="true" />
  </Link>
);

/** The direction of a call as a small tile: in, out, or missed. */
const CallGlyph = ({ call }: { readonly call: CallView }) => {
  const Glyph =
    call.status === 'MISSED' || call.status === 'ABANDONED'
      ? PhoneMissed
      : call.direction === 'OUTBOUND'
        ? PhoneOutgoing
        : PhoneIncoming;

  return (
    <span
      aria-hidden="true"
      className={cn(
        'grid size-9 shrink-0 place-items-center rounded-xl fit-short:size-8 fit-short:rounded-lg',
        Glyph === PhoneMissed ? 'bg-danger-surface text-danger' : 'bg-accent-surface text-accent',
      )}
    >
      <Glyph size={16} />
    </span>
  );
};

/** The number the call came from, or went to, as the desk would dial it back. */
const otherNumber = (call: CallView): string | null =>
  call.direction === 'OUTBOUND' ? call.toE164 : call.fromE164;

const HEAD =
  'sticky top-0 z-[1] bg-surface px-3 pb-2.5 text-left font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px] first:pl-0 last:pr-0';
const CELL =
  'border-border-chrome border-t px-3 py-3 align-middle first:pl-0 last:pr-0 fit-short:py-2';

/**
 * "Recent AI Calls": the five newest, newest first. Each row gives the caller and their number,
 * the time and date, the length and direction, and the status, and opens the same call sheet
 * as the Calls screen. What came of the call and its recording are in that sheet: the card
 * shares its row with the free slots, so it keeps to what the desk reads at a glance.
 *
 * Narrower columns drop out as the card narrows, the caller and the status last.
 */
const RecentCalls = ({ timeZone }: { readonly timeZone: string }) => {
  const { data, isLoading } = useCallsQuery({ limit: 5 }, LIVE);
  const [open, setOpen] = useState<CallView | undefined>(undefined);

  return (
    <Panel className="@container flex h-full min-h-0 flex-col p-5 fit-short:px-4 fit-short:py-3.5">
      <CardHeader
        title="Recent AI Calls"
        description={
          <span className="fit-short:hidden">Latest conversations handled by ClinicAI</span>
        }
        aside={<ViewAll to="/calls" label="View all calls" />}
      />

      {isLoading && <ListSkeleton label="Loading the calls" rows={5} className="py-2" />}

      {data !== undefined && data.items.length === 0 && (
        <p className="m-0 py-6 text-center text-muted text-xs">
          No calls yet. Calls answered by the AI receptionist will appear here.
        </p>
      )}

      {data !== undefined && data.items.length > 0 && (
        // Scrolls inside the card when the card is shorter than five rows, under a header that stays.
        <div className="-mr-2 min-h-0 flex-1 overflow-y-auto overflow-x-hidden pr-2">
          {/*
           * FIXED COLUMNS (2026-12-16). Left to size themselves, a narrow card squeezed the time
           * onto four lines and pushed the status past the edge, so the card scrolled sideways.
           * The caller takes what is left and truncates.
           */}
          <table aria-label="The most recent calls" className="w-full table-fixed border-collapse">
            <thead>
              <tr>
                <th scope="col" className={HEAD}>
                  Caller
                </th>
                <th scope="col" className={cn(HEAD, 'hidden w-24 @sm:table-cell')}>
                  When
                </th>
                <th scope="col" className={cn(HEAD, 'hidden w-24 @lg:table-cell')}>
                  Duration
                </th>
                <th scope="col" className={cn(HEAD, 'w-28 text-right')}>
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((call) => {
                const at = call.startedAt ?? call.createdAt;
                const number = otherNumber(call);

                return (
                  <tr key={call.id} className="hover:bg-surface-muted/60">
                    <td className={CELL}>
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(call);
                        }}
                        aria-label={`Open the call with ${callerLabel(call)}`}
                        className="flex w-full min-w-0 cursor-pointer items-center gap-3.5 border-0 bg-transparent p-0 text-left"
                      >
                        <CallGlyph call={call} />
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <strong className="truncate font-semibold text-default text-sm">
                            {callerLabel(call)}
                          </strong>
                          <span className="truncate text-muted text-xs tabular-nums">
                            {number !== null && number !== callerLabel(call)
                              ? `${number}${saidOnTheCall(call) ? ' · said on the call' : ''}`
                              : directionLabel(call.direction)}
                          </span>
                          {/* The time, under the caller, while the card is too narrow for its column. */}
                          <span className="truncate text-muted text-xs tabular-nums @sm:hidden">
                            {formatTime(at, timeZone).toUpperCase()} · {formatDate(at, timeZone)}
                          </span>
                        </span>
                      </button>
                    </td>
                    <td className={cn(CELL, 'hidden @sm:table-cell')}>
                      <span className="flex flex-col gap-0.5 whitespace-nowrap">
                        <span className="font-semibold text-default text-xs tabular-nums">
                          {formatTime(at, timeZone).toUpperCase()}
                        </span>
                        <span className="text-muted text-xs">{formatDate(at, timeZone)}</span>
                      </span>
                    </td>
                    <td className={cn(CELL, 'hidden @lg:table-cell')}>
                      <span className="flex flex-col gap-0.5 whitespace-nowrap">
                        <span className="font-semibold text-default text-xs tabular-nums">
                          {durationLabel(call.durationSeconds)}
                        </span>
                        <span className="text-muted text-xs">{directionLabel(call.direction)}</span>
                      </span>
                    </td>
                    <td className={cn(CELL, 'text-right')}>
                      <Badge kind={callBadge(call.status)}>{callStatus(call.status)}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {open !== undefined && (
        <CallDetail
          call={open}
          timeZone={timeZone}
          onClose={() => {
            setOpen(undefined);
          }}
        />
      )}
    </Panel>
  );
};
