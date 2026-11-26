import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronRight, PhoneIncoming, PhoneMissed, PhoneOutgoing } from 'lucide-react';
import type { AppointmentView, CallView, OverviewRange } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { CardHeader } from '../../components/ui/Card';
import { cn } from '../../components/ui/cn';
import { Spinner } from '../../components/ui/Spinner';
import { Badge } from '../../components/ui/Table';
import { useAuth } from '../../app/AuthProvider';
import { errorMessage } from '../../lib/problem';
import { clinicToday, formatDate, formatTime } from '../../lib/clinicTime';
import { useClinic } from '../clinic/api';
import { useAgendaQuery, useAppointmentsQuery } from '../appointments/api';
import { statusBadge, statusLabel } from '../appointments/status';
import { useCallsQuery } from '../calls/api';
import {
  callerLabel,
  durationLabel,
  statusBadge as callBadge,
  statusLabel as callStatus,
} from '../calls/status';
import { useOverviewQuery } from './api';
import { CalendarCard } from './CalendarCard';
import { HeroCard, KpiRow, Panel, type TodayCounts } from './cards';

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
 * Today's appointments as the hero counts them. Booked is everything not cancelled; "still
 * to come" is what has not started yet, so the figure falls through the day.
 */
const todayCounts = (
  appointments: readonly AppointmentView[] | undefined,
  now: Date,
): TodayCounts | undefined => {
  if (appointments === undefined) {
    return undefined;
  }

  const kept = appointments.filter((row) => row.status !== 'CANCELLED');
  return {
    booked: kept.length,
    seen: kept.filter((row) => row.status === 'COMPLETED').length,
    toCome: kept.filter(
      (row) =>
        (row.status === 'SCHEDULED' || row.status === 'CONFIRMED') &&
        new Date(row.startAt).getTime() > now.getTime(),
    ).length,
    missed: kept.filter((row) => row.status === 'NO_SHOW').length,
  };
};

/** The first name, as a greeting uses it: "Priya Shah" greets Priya. */
const firstName = (fullName: string): string => fullName.trim().split(/\s+/)[0] ?? fullName;

export const OverviewPage = () => {
  const { user } = useAuth();
  const { data: clinic, isLoading: clinicLoading } = useClinic();
  const [range, setRange] = useState<OverviewRange>('7d');
  const now = new Date();

  const timeZone = clinic?.organisation.timezone ?? 'UTC';
  const today = clinicLoading ? '' : clinicToday(timeZone);

  const overview = useOverviewQuery({ range }, { skip: clinicLoading });
  // The same day query the calendar makes, so this costs no second request.
  const todayAgenda = useAgendaQuery({ range: 'day', on: today }, { skip: today === '' });
  const counts = todayCounts(todayAgenda.data?.appointments, now);

  if (clinicLoading || today === '') {
    return <Spinner />;
  }

  return (
    <>
      {/*
       * The page's own heading, visually hidden. The design opens on the greeting card with
       * no title above it, and a page still needs a landmark heading named after it.
       */}
      <h1 className="sr-only">Overview</h1>

      {/*
       * THE LEFT COLUMN IS A CONTAINER, and the cards inside it lay out by its width rather
       * than by the window's. Beside the calendar on a 1440px laptop it is about 720px wide,
       * far narrower than the window breakpoint implied, and viewport rules squeezed the
       * activity card into one word per line.
       */}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px] 2xl:grid-cols-[minmax(0,1fr)_460px]">
        <div className="@container flex min-w-0 flex-col gap-5">
          <div>
            <HeroCard
              personName={firstName(user?.fullName ?? '')}
              timeZone={timeZone}
              agent={overview.data?.agent}
              voiceAgent={clinic?.voiceAgent}
              today={counts}
              range={range}
              onRangeChange={setRange}
              now={now}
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

          <KpiRow overview={overview.data} range={range} />
          <div className="grid gap-5 @5xl:grid-cols-2">
            <UpcomingAppointments timeZone={timeZone} now={now} />
            <RecentCalls timeZone={timeZone} />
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

/** One row of a compact list: who, what, when, and the status, as the reference's lists. */
const ListRow = ({
  name,
  detail,
  when,
  whenDetail,
  badge,
  leading,
}: {
  readonly name: string;
  readonly detail: string;
  readonly when: string;
  readonly whenDetail?: string | undefined;
  readonly badge: ReactNode;
  readonly leading: ReactNode;
}) => (
  <li className="flex items-center gap-3.5 border-border-chrome border-t py-3 first:border-t-0 first:pt-0 last:pb-0">
    {leading}
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <strong className="truncate font-semibold text-default text-sm">{name}</strong>
      <span className="truncate text-muted text-xs">{detail}</span>
    </span>
    <span className="hidden shrink-0 flex-col items-end gap-0.5 @lg:flex">
      <span className="font-semibold text-default text-xs tabular-nums">{when}</span>
      {whenDetail !== undefined && <span className="text-muted text-xs">{whenDetail}</span>}
    </span>
    <span className="flex w-[118px] shrink-0 justify-end">{badge}</span>
  </li>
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

/** "Recent AI Calls": the four newest, newest first. */
const RecentCalls = ({ timeZone }: { readonly timeZone: string }) => {
  const { data, isLoading } = useCallsQuery({ limit: 4 });

  return (
    <Panel className="@container p-5">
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
        <ul aria-label="The four most recent calls" className="m-0 list-none p-0">
          {data.items.map((call) => (
            <ListRow
              key={call.id}
              leading={<CallGlyph call={call} />}
              name={callerLabel(call)}
              detail={`${call.direction === 'OUTBOUND' ? 'Outgoing' : 'Incoming'} · ${durationLabel(call.durationSeconds)}`}
              when={formatTime(call.startedAt ?? call.createdAt, timeZone).toUpperCase()}
              whenDetail={formatDate(call.startedAt ?? call.createdAt, timeZone)}
              badge={<Badge kind={callBadge(call.status)}>{callStatus(call.status)}</Badge>}
            />
          ))}
        </ul>
      )}
    </Panel>
  );
};

/** "Upcoming Appointments": the next four from now. */
const UpcomingAppointments = ({
  timeZone,
  now,
}: {
  readonly timeZone: string;
  readonly now: Date;
}) => {
  const { data, isLoading } = useAppointmentsQuery({
    from: now.toISOString(),
    status: ['SCHEDULED', 'CONFIRMED'],
    limit: 4,
  });

  return (
    <Panel className="@container p-5">
      <CardHeader
        title="Upcoming Appointments"
        description="Next confirmed and pending visits"
        aside={<ViewAll to="/appointments" label="View all appointments" />}
      />

      {isLoading && <Spinner />}

      {data !== undefined && data.items.length === 0 && (
        <p className="m-0 py-6 text-center text-muted text-xs">Nothing upcoming is booked.</p>
      )}

      {data !== undefined && data.items.length > 0 && (
        <ul aria-label="The next four appointments" className="m-0 list-none p-0">
          {data.items.map((appointment) => (
            <ListRow
              key={appointment.id}
              leading={<Avatar name={appointment.patient.fullName} />}
              name={appointment.patient.fullName ?? 'Name hidden'}
              detail={`${appointment.service?.name ?? 'Visit'} · ${appointment.doctor.fullName}`}
              when={formatTime(appointment.startAt, timeZone).toUpperCase()}
              whenDetail={formatDate(appointment.startAt, timeZone)}
              badge={
                <Badge kind={statusBadge(appointment.status, appointment.source)}>
                  {statusLabel(appointment.status, appointment.source)}
                </Badge>
              }
            />
          ))}
        </ul>
      )}
    </Panel>
  );
};
