import { useState } from 'react';
import { Link } from 'react-router';
import { ChevronRight, PhoneIncoming, PhoneMissed, PhoneOutgoing } from 'lucide-react';
import type { AppointmentView, CallView } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { CardHeader } from '../../components/ui/Card';
import { cn } from '../../components/ui/cn';
import { Spinner } from '../../components/ui/Spinner';
import { Badge } from '../../components/ui/Table';
import { useAuth } from '../../app/AuthProvider';
import { errorMessage } from '../../lib/problem';
import { clinicToday, formatDate, formatTime } from '../../lib/clinicTime';
import { useCan } from '../../lib/useCan';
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
import { AiRevenueCard, HeroCard, KpiRow, Panel, type TodayCounts } from './cards';

/**
 * The Overview, as the dashboard design lays it out and as the clinic's reference crops show.
 *
 * ─── THE GRID IS THE EXPORT'S ───────────────────────────────────────────────────
 *
 * `grid-cols-[minmax(0,1fr)_492px]` with a 16px gap: everything on the left flexes and the
 * calendar keeps the 492px the design gives it. Below 1280px the calendar drops under the
 * rest rather than squeezing the cards, because a calendar at 300px wide is a calendar
 * nobody can tap.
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

/** The first name, as a greeting uses it: "Priya Shah" greets Priya. */
const firstName = (fullName: string): string => fullName.trim().split(/\s+/)[0] ?? fullName;

export const OverviewPage = () => {
  const canReadRevenue = useCan('visit_charges', 'read');
  const { user } = useAuth();
  const { data: clinic, isLoading: clinicLoading } = useClinic();
  const now = new Date();

  const timeZone = clinic?.organisation.timezone ?? 'UTC';
  const today = clinicLoading ? '' : clinicToday(timeZone);

  /**
   * TODAY, ALWAYS (2026-11-27). The reception desk works the day in front of it, so the figures
   * are today's, each compared with yesterday, and there is no period to choose.
   */
  const overview = useOverviewQuery({ range: 'today' }, { skip: clinicLoading });
  // The same day query the calendar makes, so this costs no second request.
  const todayAgenda = useAgendaQuery({ range: 'day', on: today }, { skip: today === '' });
  const counts = todayCounts(todayAgenda.data?.appointments, now, timeZone);

  if (clinicLoading || today === '') {
    return <Spinner />;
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
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_420px] 2xl:grid-cols-[minmax(0,1fr)_460px]">
        <div className="@container flex min-w-0 flex-col gap-5">
          <div>
            <HeroCard
              personName={firstName(user?.fullName ?? '')}
              timeZone={timeZone}
              voiceAgent={clinic?.voiceAgent}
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
           * Side by side from 1600px, the calls a little wider, filling down to the calendar's
           * foot; stacked below that. The breakpoint is shared with CalendarCard's height rule.
           */}
          <div className="grid gap-5 min-[100rem]:flex-1 min-[100rem]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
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
        'grid size-9 shrink-0 place-items-center rounded-xl',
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
  'px-3 pb-2.5 text-left font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px] first:pl-0 last:pr-0';
const CELL = 'border-border-chrome border-t px-3 py-3 align-middle first:pl-0 last:pr-0';

/**
 * "Recent AI Calls": the five newest, newest first. Each row gives the caller and their number,
 * the time and date, the length and direction, and the status, and opens the same call sheet
 * as the Calls screen. What came of the call and its recording are in that sheet: the card
 * shares its row with the free slots, so it keeps to what the desk reads at a glance.
 *
 * Narrower columns drop out as the card narrows, the caller and the status last.
 */
const RecentCalls = ({ timeZone }: { readonly timeZone: string }) => {
  const { data, isLoading } = useCallsQuery({ limit: 5 });
  const [open, setOpen] = useState<CallView | undefined>(undefined);

  return (
    <Panel className="@container h-full p-5">
      <CardHeader
        title="Recent AI Calls"
        description="Latest conversations handled by ClinicAI"
        aside={<ViewAll to="/calls" label="View all calls" />}
      />

      {isLoading && <Spinner />}

      {data !== undefined && data.items.length === 0 && (
        <p className="m-0 py-6 text-center text-muted text-xs">
          No calls yet. Calls answered by the AI receptionist will appear here.
        </p>
      )}

      {data !== undefined && data.items.length > 0 && (
        <table aria-label="The most recent calls" className="w-full border-collapse">
          <thead>
            <tr>
              <th scope="col" className={HEAD}>
                Caller
              </th>
              <th scope="col" className={cn(HEAD, 'hidden @xs:table-cell')}>
                When
              </th>
              <th scope="col" className={cn(HEAD, 'hidden @md:table-cell')}>
                Duration
              </th>
              <th scope="col" className={cn(HEAD, 'text-right')}>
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
                      </span>
                    </button>
                  </td>
                  <td className={cn(CELL, 'hidden @xs:table-cell')}>
                    <span className="flex flex-col gap-0.5">
                      <span className="font-semibold text-default text-xs tabular-nums">
                        {formatTime(at, timeZone).toUpperCase()}
                      </span>
                      <span className="text-muted text-xs">{formatDate(at, timeZone)}</span>
                    </span>
                  </td>
                  <td className={cn(CELL, 'hidden @md:table-cell')}>
                    <span className="flex flex-col gap-0.5">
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
