import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  ArrowDownUp,
  ChevronLeft,
  ChevronRight,
  Play,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import type { AppointmentView } from '@clinicai/api-client';
import {
  APPOINTMENT_STATUSES,
  addDays,
  isClinicDay,
  startOfClinicDay,
  type ClinicDay,
} from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageSkeleton, TableSkeleton } from '../../components/ui/Skeleton';
import { Badge, Cell, Row, Table } from '../../components/ui/Table';
import { PillSelect } from '../../components/ui/PillSelect';
import { DateInput, Pager, SearchInput } from '../../components/ui/Toolbar';
import { cn } from '../../components/ui/cn';
import { useCan } from '../../lib/useCan';
import { errorMessage } from '../../lib/problem';
import { clinicToday, formatLongDate, formatMoney, formatTime } from '../../lib/clinicTime';
import { formatPhone } from '../../lib/phone';
import { useClinic } from '../clinic/api';
import { AppointmentDetail } from './AppointmentDetail';
import { RowOutcome, VisitOutcome } from './VisitOutcome';
import { PaymentChip } from './Charges';
import { useBooking } from './BookingProvider';
import { RescheduleForm } from './RescheduleForm';
import { useAppointmentQuery, useAppointmentsQuery } from './api';
import { guardianOutstanding, statusBadge, statusLabel } from './status';
import { DayView, MonthView, WeekView, weekStart } from './views';
import { useLive } from '../../lib/live';

/**
 * Appointments, as the clinic's reference draws it: one toolbar and four views of the same
 * book, Month, Week, Day and List.
 *
 * ─── THE VIEW AND THE DAY LIVE IN THE ADDRESS ───────────────────────────────────
 *
 * `?view=week&date=2026-11-03`, so a reload, a back button or a link a colleague sends lands
 * on the same view of the same day (apps/clinic-web/CLAUDE.md: the URL holds filters, page
 * and selected date, never patient data).
 *
 * ─── WHAT THE ARROWS MOVE ───────────────────────────────────────────────────────
 *
 * A month in Month and List, a week in Week, a day in Day. The list is scoped to the month
 * the toolbar names, which is what makes its title and its arrows mean something; choosing a
 * date in its filter bar narrows that to one day.
 */

const VIEWS = ['month', 'week', 'day', 'list'] as const;
type View = (typeof VIEWS)[number];

const PAGE_SIZE = 25;

const hasRecording = (appointment: AppointmentView): boolean =>
  appointment.bookingCall?.hasRecording === true;

type ListSort = 'created_desc' | 'start_desc' | 'start_asc';

const SORT_OPTIONS: readonly { readonly value: ListSort; readonly label: string }[] = [
  { value: 'created_desc', label: 'Newest bookings first' },
  { value: 'start_desc', label: 'Visit date, latest first' },
  { value: 'start_asc', label: 'Visit date, earliest first' },
];

const SORT_CAPTIONS: Readonly<Record<ListSort, string>> = {
  created_desc: 'Appointments, newest booking first',
  start_desc: 'Appointments, latest visit first',
  start_asc: 'Appointments, earliest visit first',
};

const BOOKED_BY_OPTIONS = [
  { value: '', label: 'Booked by anyone' },
  { value: 'VOICE_AGENT', label: 'AI receptionist' },
  { value: 'DASHBOARD', label: 'Front desk' },
];

type Scope = { readonly kind: 'awaiting' } | { readonly kind: 'ai'; readonly madeOn: ClinicDay };

/** Which list a card opened, and the way back to the whole book. */
const ScopeBar = ({ label, onClear }: { readonly label: string; readonly onClear: () => void }) => (
  <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-accent/30 bg-accent-surface px-4 py-2.5 text-sm">
    <span className="font-medium text-default">Showing {label}</span>
    <button
      type="button"
      onClick={onClear}
      className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 font-semibold text-accent text-xs hover:bg-surface"
    >
      <X size={14} aria-hidden="true" />
      Show all appointments
    </button>
  </div>
);

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  ...APPOINTMENT_STATUSES.map((status) => ({
    value: status,
    // A no show reads "Not visited", as everywhere else on screen (2026-11-30).
    label:
      status === 'NO_SHOW'
        ? 'Not visited'
        : status.charAt(0) + status.slice(1).toLowerCase().replace('_', ' '),
  })),
];

const monthTitle = (day: ClinicDay): string =>
  new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${day}T12:00:00.000Z`),
  );

/** "May 18 – May 24, 2025", as the reference titles a week. */
const weekTitle = (day: ClinicDay): string => {
  const sunday = weekStart(day);
  const saturday = addDays(sunday, 6);
  const short = (value: ClinicDay): string =>
    new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
      new Date(`${value}T12:00:00.000Z`),
    );

  return `${short(sunday)} – ${short(saturday)}, ${saturday.slice(0, 4)}`;
};

/** A month forward or back, keeping the day of the month where the target month has it. */
const shiftMonth = (day: ClinicDay, by: number): ClinicDay => {
  const [year, month, dayOfMonth] = day.split('-').map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(year, month - 1 + by + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + by, Math.min(dayOfMonth, lastDay)))
    .toISOString()
    .slice(0, 10);
};

export const AppointmentsPage = () => {
  const { data: clinic, isLoading: clinicLoading } = useClinic();
  const timeZone = clinic?.organisation.timezone ?? 'UTC';
  const canWrite = useCan('appointments', 'write');
  const today = clinicLoading ? '' : clinicToday(timeZone);

  const [params, setParams] = useSearchParams();

  const viewParam = params.get('view');
  const view: View = VIEWS.includes(viewParam as View) ? (viewParam as View) : 'list';
  const dateParam = params.get('date') ?? '';
  const anchor: ClinicDay = isClinicDay(dateParam) ? dateParam : today;

  const navigate = (next: { readonly view?: View; readonly date?: ClinicDay }): void => {
    const updated = new URLSearchParams(params);
    if (next.view !== undefined) {
      updated.set('view', next.view);
    }
    if (next.date !== undefined) {
      updated.set('date', next.date);
    }
    setParams(updated, { replace: true });
  };

  /**
   * A LIST THE OVERVIEW'S CARDS OPEN (2026-11-27), kept in the URL so a refresh keeps it.
   * `scope=awaiting` is "Awaiting confirmation": every visit still SCHEDULED from now on, on any
   * date. `scope=ai&madeOn=` is "AI Bookings": what the agent booked on that day, whenever the
   * visit is. Each counts the same rows as its card.
   */
  const scopeParam = params.get('scope');
  const madeOnParam = params.get('madeOn') ?? '';
  const scope: Scope | undefined =
    scopeParam === 'awaiting'
      ? { kind: 'awaiting' }
      : scopeParam === 'ai' && isClinicDay(madeOnParam)
        ? { kind: 'ai', madeOn: madeOnParam }
        : undefined;
  // "From now" is fixed when the list opens: a fresh instant per render would be a new query.
  const [openedAt] = useState(() => new Date().toISOString());

  const clearScope = (): void => {
    const next = new URLSearchParams(params);
    next.delete('scope');
    next.delete('madeOn');
    setParams(next, { replace: true });
  };

  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [day, setDay] = useState('');
  const [status, setStatus] = useState('');
  /** Who booked: the AI receptionist or the front desk (2026-11-30). */
  const [bookedBy, setBookedBy] = useState('');
  const [doctorFilter, setDoctorFilter] = useState('');
  /** Newest booking first by default: the desk looks for what just came in (2026-11-30). */
  const [sort, setSort] = useState<ListSort>('created_desc');
  /** The row whose "Visit outcome" modal is open (2026-11-30). */
  const [outcomeFor, setOutcomeFor] = useState<AppointmentView | undefined>(undefined);
  /** A row's play button opens the sheet already playing the booking call. */
  const [playRecording, setPlayRecording] = useState(false);
  const [cursors, setCursors] = useState<readonly (string | undefined)[]>([undefined]);
  const [selected, setSelected] = useState<AppointmentView | undefined>(undefined);
  const [rescheduling, setRescheduling] = useState<AppointmentView | undefined>(undefined);

  /**
   * `?open=<id>` opens one appointment's sheet, which is how the top bar's search lands here.
   * An ID only: the address bar never carries a patient's name.
   */
  const openParam = params.get('open') ?? '';
  const linked = useAppointmentQuery(openParam, { skip: openParam === '' });
  const shown = selected ?? (openParam === '' ? undefined : linked.data);

  const closeDetail = (): void => {
    setSelected(undefined);
    if (openParam !== '') {
      const next = new URLSearchParams(params);
      next.delete('open');
      setParams(next, { replace: true });
    }
  };

  /**
   * The booking sheet is the shell's, over every screen (2026-11-30), and a `?book=1` link is
   * read there. `patientId` stays in the URL for this list, which shows that patient's visits.
   */
  const openBookingSheet = useBooking();
  const initialPatientId = params.get('patientId') ?? undefined;

  useEffect(() => {
    // 300ms, the same as the patient list: below laggy, above the rate a person types.
    const timer = setTimeout(() => {
      setDebounced(search);
    }, 300);

    return () => {
      clearTimeout(timer);
    };
  }, [search]);

  useEffect(() => {
    // A new filter starts a new sequence of pages: the old cursor points at a row the new
    // filter may not return.
    setCursors([undefined]);
  }, [debounced, day, status, bookedBy, doctorFilter, sort, anchor, scopeParam, madeOnParam]);

  const cursor = cursors[cursors.length - 1];
  const filtered =
    debounced !== '' ||
    day !== '' ||
    status !== '' ||
    bookedBy !== '' ||
    doctorFilter !== '' ||
    scope !== undefined;

  const clearFilters = (): void => {
    setSearch('');
    setDay('');
    setStatus('');
    setBookedBy('');
    setDoctorFilter('');
  };

  /**
   * EVERY APPOINTMENT, NOT A MONTH (2026-11-30). The list is the clinic's whole book, newest
   * booking first, so it has no window unless a day is chosen in its filter. Converted to
   * instants here because the endpoint takes instants, and only the clinic's zone says which
   * instants a clinic day is.
   */
  const period = day === '' ? undefined : { from: day, to: addDays(day, 1) };

  const live = useLive();
  const list = useAppointmentsQuery(
    {
      ...(debounced === '' ? {} : { q: debounced }),
      ...(period === undefined
        ? {}
        : {
            from: startOfClinicDay(period.from, timeZone).toISOString(),
            to: startOfClinicDay(period.to, timeZone).toISOString(),
          }),
      ...(status === '' ? {} : { status: [status] as never }),
      ...(bookedBy === '' ? {} : { source: bookedBy as 'VOICE_AGENT' | 'DASHBOARD' }),
      ...(doctorFilter === '' ? {} : { doctorId: doctorFilter }),
      sort,
      ...(scope?.kind === 'awaiting'
        ? {
            status: ['SCHEDULED' as const],
            ...(period === undefined ? { from: openedAt } : {}),
          }
        : {}),
      ...(scope?.kind === 'ai'
        ? {
            bookedBy: 'AI' as const,
            createdFrom: startOfClinicDay(scope.madeOn, timeZone).toISOString(),
            createdTo: startOfClinicDay(addDays(scope.madeOn, 1), timeZone).toISOString(),
          }
        : {}),
      ...(initialPatientId === undefined ? {} : { patientId: initialPatientId }),
      cursor,
      limit: PAGE_SIZE,
    },
    { skip: clinicLoading || view !== 'list', ...live },
  );
  const pageHasRecording = list.data?.items.some(hasRecording) ?? false;

  const step = (by: number): void => {
    navigate({
      date:
        view === 'week'
          ? addDays(anchor, by * 7)
          : view === 'day'
            ? addDays(anchor, by)
            : shiftMonth(anchor, by),
    });
  };

  const openBooking = canWrite
    ? (date?: ClinicDay) => {
        openBookingSheet(date === undefined ? {} : { day: date });
      }
    : undefined;

  const doctors = (clinic?.doctors ?? []).filter((doctor) => doctor.active);

  if (clinicLoading || anchor === '') {
    return <PageSkeleton label="Loading the appointments" cards={1} />;
  }

  return (
    <div className="flex flex-col gap-4">
      {/* The reference's toolbar: arrows and Today, the period, and the four views. */}
      <Card
        padded={false}
        className={cn(
          'flex flex-wrap items-center gap-3 px-4 py-3',
          view === 'list' ? 'justify-end' : 'justify-between',
        )}
      >
        {/*
         * The arrows, Today and the period name the window a calendar shows. The list has no
         * window (2026-11-30), so in it they would move nothing and are not drawn.
         */}
        {view !== 'list' && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Previous"
              onClick={() => {
                step(-1);
              }}
              className="grid size-9 shrink-0 place-items-center rounded-full border border-border-chrome bg-surface text-default shadow-control hover:border-border-strong hover:bg-surface-muted max-md:size-10"
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                navigate({ date: today });
              }}
              className="h-9 shrink-0 rounded-full bg-surface-muted px-4 font-semibold text-default text-sm hover:bg-border max-md:h-10"
            >
              Today
            </button>
            <button
              type="button"
              aria-label="Next"
              onClick={() => {
                step(1);
              }}
              className="grid size-9 shrink-0 place-items-center rounded-full border border-border-chrome bg-surface text-default shadow-control hover:border-border-strong hover:bg-surface-muted max-md:size-10"
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
            <strong className="ml-3 font-bold text-lg text-default tracking-[-0.3px]">
              {view === 'week' ? weekTitle(anchor) : monthTitle(anchor)}
            </strong>
          </div>
        )}

        <div
          role="tablist"
          aria-label="Calendar view"
          className="flex gap-0.5 rounded-full bg-surface-muted p-1 max-md:p-0.5"
        >
          {VIEWS.map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={view === option}
              onClick={() => {
                navigate({ view: option });
              }}
              /*
               * The redesign's segmented pill, ink-filled when selected. Tabs rather than a radio
               * group: each choice swaps the panel below it, which is what a tab is, and the
               * tests read the tab roles.
               */
              className={cn(
                'h-8 rounded-full px-4 font-semibold text-sm capitalize transition-colors max-md:h-10',
                view === option
                  ? 'bg-ink text-inverse shadow-control'
                  : 'text-muted hover:bg-surface hover:text-default',
              )}
            >
              {option}
            </button>
          ))}
        </div>
      </Card>

      {view === 'month' && (
        <MonthView
          anchor={anchor}
          today={today}
          timeZone={timeZone}
          onSelectDay={(date) => {
            navigate({ date });
          }}
          onOpen={setSelected}
          onBook={openBooking}
          hours={clinic?.hours ?? []}
        />
      )}

      {view === 'week' && (
        <WeekView
          anchor={anchor}
          today={today}
          timeZone={timeZone}
          onSelectDay={(date) => {
            navigate({ date });
          }}
          onOpen={setSelected}
          onBook={openBooking}
          hours={clinic?.hours ?? []}
        />
      )}

      {view === 'day' && (
        <DayView
          anchor={anchor}
          today={today}
          timeZone={timeZone}
          onSelectDay={(date) => {
            navigate({ date });
          }}
          onOpen={setSelected}
          onBook={openBooking}
          hours={clinic?.hours ?? []}
          // The reference names the doctor beside the hours. With several, it would be a
          // guess which one, so the name appears only when there is exactly one.
          doctorName={doctors.length === 1 ? doctors[0]?.fullName : undefined}
        />
      )}

      {view === 'list' && (
        <>
          {/*
           * THE FILTERS (2026-11-30): search and the order on one line, and the narrowing below
           * it as pills, each saying what it filters by its own wording ("All statuses").
           */}
          <Card padded={false} className="flex flex-col gap-3 px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-[260px] flex-1 sm:max-w-[380px]">
                <SearchInput
                  label="Search appointments"
                  placeholder="Search patient name or number"
                  value={search}
                  onChange={setSearch}
                />
              </div>
              <span className="flex items-center gap-2">
                <ArrowDownUp size={14} aria-hidden="true" className="text-muted" />
                <PillSelect
                  label="Sort by"
                  value={sort}
                  onChange={(value) => {
                    setSort(value as ListSort);
                  }}
                  options={SORT_OPTIONS}
                />
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <SlidersHorizontal size={14} aria-hidden="true" className="text-muted" />
              <DateInput
                label="Date"
                hideLabel
                value={day}
                today={clinicToday(timeZone)}
                onChange={setDay}
              />
              <PillSelect
                label="Status"
                value={status}
                onChange={setStatus}
                options={STATUS_OPTIONS}
              />
              <PillSelect
                label="Booked by"
                value={bookedBy}
                onChange={setBookedBy}
                options={BOOKED_BY_OPTIONS}
              />
              {doctors.length > 1 && (
                <PillSelect
                  label="Doctor"
                  value={doctorFilter}
                  onChange={setDoctorFilter}
                  options={[
                    { value: '', label: 'All doctors' },
                    ...doctors.map((doctor) => ({ value: doctor.id, label: doctor.fullName })),
                  ]}
                />
              )}
              {filtered && scope === undefined && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex h-10 items-center gap-1 rounded-full px-3 font-semibold text-accent text-xs hover:bg-accent-surface"
                >
                  <X size={13} aria-hidden="true" />
                  Clear filters
                </button>
              )}
            </div>
          </Card>

          {scope !== undefined && (
            <ScopeBar
              label={
                scope.kind === 'awaiting'
                  ? 'Awaiting confirmation: upcoming visits not yet confirmed, on any date'
                  : `AI bookings: made by the AI receptionist ${
                      scope.madeOn === today
                        ? 'today'
                        : `on ${formatLongDate(startOfClinicDay(scope.madeOn, timeZone).toISOString(), timeZone)}`
                    }`
              }
              onClear={clearScope}
            />
          )}

          {list.isLoading && <TableSkeleton label="Loading the appointments" columns={7} />}

          {list.isError && (
            <div className="flex flex-col items-start gap-3">
              <Alert kind="danger">
                {errorMessage(list.error, 'The appointments could not be loaded.')}
              </Alert>
              <Button
                kind="secondary"
                onClick={() => {
                  void list.refetch();
                }}
              >
                Try again
              </Button>
            </div>
          )}

          {list.data !== undefined && list.data.items.length === 0 && (
            /**
             * TWO DIFFERENT EMPTY STATES: a month with nothing in it is a month to book, and a
             * filter that matched nothing is a filter to clear.
             */
            <EmptyState
              title={filtered ? 'Nothing matches that filter' : 'No appointments yet'}
              body={
                filtered
                  ? 'No appointment matches what you have selected. Clearing the filters shows them all.'
                  : 'Nothing is booked yet. Bookings made here and by the AI receptionist appear as soon as they are made.'
              }
              action={
                filtered ? (
                  <Button kind="secondary" onClick={clearFilters}>
                    Clear the filters
                  </Button>
                ) : canWrite ? (
                  <Button
                    onClick={() => {
                      openBookingSheet();
                    }}
                  >
                    ＋ New Appointment
                  </Button>
                ) : undefined
              }
            />
          )}

          {list.data !== undefined && list.data.items.length > 0 && (
            <>
              <Table
                caption={SORT_CAPTIONS[sort]}
                /*
                 * ONE "VISIT" COLUMN FOR THE BILL AND THE OUTCOME (2026-12-15). A row has the
                 * outcome buttons while the visit is open and the bill once it is closed, never
                 * both, so two columns spent a laptop's width on a gap in every row.
                 */
                head={['When', 'Patient', 'Doctor & service', 'Status', 'Visit']}
                stacked
              >
                {list.data.items.map((appointment) => {
                  const byAgent = appointment.source === 'VOICE_AGENT';
                  const recording = hasRecording(appointment);

                  return (
                    <Row
                      key={appointment.id}
                      // The whole row opens the drawer (2026-11-30); the name is the button.
                      onClick={() => {
                        setPlayRecording(false);
                        setSelected(appointment);
                      }}
                      // The agent's bookings stand apart in the accent's pale tint (2026-11-30).
                      className={
                        byAgent ? 'bg-accent-surface/45 hover:bg-accent-surface/70' : undefined
                      }
                    >
                      <Cell className="relative max-md:static max-md:order-3">
                        {byAgent && (
                          <>
                            <span
                              aria-hidden="true"
                              className="absolute top-0 bottom-0 left-0 w-1 bg-[image:var(--ca-gradient-brand)]"
                            />
                            {/* Who booked, in words: the tint, the edge and the tag only repeat it. */}
                            <span className="sr-only">Booked by the AI receptionist</span>
                          </>
                        )}
                        <span className="flex items-center gap-3">
                          {/*
                           * A fixed slot for the booking call's play button, on every row of a
                           * page that has one, so the times line up. A page with no recording
                           * reserves nothing, or every time would sit behind an empty gap.
                           */}
                          <span
                            className={cn(
                              'flex w-8 shrink-0 justify-center',
                              !recording && 'max-md:hidden',
                              !pageHasRecording && 'hidden',
                            )}
                          >
                            {recording && (
                              <button
                                type="button"
                                aria-label={`Play the booking call for ${appointment.patient.fullName ?? 'this patient'}`}
                                title="Play the booking call"
                                onClick={(event) => {
                                  // Not also the row's click, which would open without playing.
                                  event.stopPropagation();
                                  setPlayRecording(true);
                                  setSelected(appointment);
                                }}
                                className="grid size-8 shrink-0 place-items-center rounded-full bg-[image:var(--ca-gradient-brand)] text-inverse shadow-accent transition-transform hover:scale-105"
                              >
                                <Play
                                  size={13}
                                  aria-hidden="true"
                                  className="translate-x-px fill-current"
                                />
                              </button>
                            )}
                          </span>
                          <span className="flex flex-col gap-0.5 leading-tight">
                            <span className="flex items-center gap-1.5">
                              <strong className="font-semibold text-[0.9375rem] text-default tabular-nums">
                                {formatTime(appointment.startAt, timeZone)}
                              </strong>
                              {byAgent && (
                                <span
                                  aria-hidden="true"
                                  className="inline-flex h-[18px] items-center gap-1 rounded-full bg-[image:var(--ca-gradient-brand)] pr-2 pl-1.5 font-bold text-[0.625rem] text-inverse uppercase tracking-[0.4px] shadow-accent"
                                >
                                  <Sparkles size={11} strokeWidth={2.25} aria-hidden="true" />
                                  AI
                                </span>
                              )}
                            </span>
                            <span className="whitespace-nowrap text-muted text-xs tabular-nums">
                              {formatLongDate(appointment.startAt, timeZone)}
                            </span>
                          </span>
                        </span>
                      </Cell>
                      <Cell className="max-md:order-1">
                        <span className="flex items-center gap-3">
                          {/* Off on a laptop's table, where its width is a column's worth of text. */}
                          <span className="contents md:max-2xl:hidden">
                            <Avatar name={appointment.patient.fullName} />
                          </span>
                          <span className="flex min-w-0 flex-col md:max-2xl:max-w-[9rem]">
                            <button
                              type="button"
                              aria-label={`Open the appointment for ${appointment.patient.fullName ?? 'this patient'}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                setPlayRecording(false);
                                setSelected(appointment);
                              }}
                              className="line-clamp-2 break-words rounded-sm text-left font-semibold text-default hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              {appointment.patient.fullName ?? 'Name hidden'}
                            </button>
                            <span className="truncate text-muted text-xs tabular-nums">
                              {appointment.patient.phone === null
                                ? 'Number hidden'
                                : formatPhone(appointment.patient.phone)}
                            </span>
                          </span>
                        </span>
                      </Cell>
                      <Cell className="max-md:order-5 max-md:col-span-2">
                        {/*
                         * Wrapped to two lines within a width, never cut: "Follow up (<1.5 Years)"
                         * and "(>1.5 Years)" differ only at the end of the name.
                         */}
                        <span className="flex min-w-0 flex-col gap-0.5 md:max-w-[11rem] 2xl:max-w-[16rem]">
                          <span className="line-clamp-2 break-words font-medium text-default text-sm">
                            {appointment.service?.name ?? 'No service'}
                          </span>
                          <span className="truncate text-muted text-xs">
                            {appointment.doctor.fullName}
                          </span>
                        </span>
                      </Cell>
                      <Cell className="max-md:order-2 max-md:justify-self-end">
                        <span className="flex flex-col items-start gap-1 max-md:items-end">
                          <Badge kind={statusBadge(appointment.status, appointment.source)}>
                            {statusLabel(appointment.status, appointment.source)}
                          </Badge>
                          {/* A minor's booking still waiting on their guardian (2026-12-15). */}
                          {guardianOutstanding(appointment) && (
                            <Badge kind="warning">Guardian needed</Badge>
                          )}
                        </span>
                      </Cell>
                      {/*
                       * THE BILL, bold, with how it was paid as a small chip (2026-12-01). "Not
                       * billed" for a visit closed without one. Null billing for a role that may
                       * not read it. While the visit is open, its outcome buttons instead.
                       */}
                      {appointment.billing !== null || appointment.status === 'COMPLETED' ? (
                        <Cell className="max-md:order-4 max-md:justify-self-end">
                          {appointment.billing !== null ? (
                            <span className="inline-flex items-center gap-2">
                              <strong className="font-bold text-[0.9375rem] text-default tabular-nums">
                                {formatMoney(appointment.billing.totalMinor)}
                              </strong>
                              {appointment.billing.paymentMode !== null && (
                                <PaymentChip mode={appointment.billing.paymentMode} />
                              )}
                            </span>
                          ) : (
                            <span className="text-subtle text-sm">Not billed</span>
                          )}
                        </Cell>
                      ) : (
                        <Cell className="max-md:order-6 max-md:col-span-2">
                          {canWrite &&
                            (appointment.status === 'SCHEDULED' ||
                              appointment.status === 'CONFIRMED') && (
                              <RowOutcome
                                appointment={appointment}
                                timeZone={timeZone}
                                onVisited={() => {
                                  setOutcomeFor(appointment);
                                }}
                              />
                            )}
                        </Cell>
                      )}
                    </Row>
                  );
                })}
              </Table>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <Pager
                  page={cursors.length}
                  hasNext={list.data.nextCursor !== null}
                  busy={list.isFetching}
                  onPrevious={() => {
                    setCursors((previous) => previous.slice(0, -1));
                  }}
                  onNext={() => {
                    setCursors((previous) =>
                      list.data?.nextCursor === null || list.data?.nextCursor === undefined
                        ? previous
                        : [...previous, list.data.nextCursor],
                    );
                  }}
                />
                <span className="text-muted text-xs">
                  Showing {list.data.items.length} appointment
                  {list.data.items.length === 1 ? '' : 's'}
                </span>
              </div>
            </>
          )}
        </>
      )}

      {outcomeFor !== undefined && (
        <VisitOutcome
          appointment={outcomeFor}
          timeZone={timeZone}
          onClose={() => {
            setOutcomeFor(undefined);
          }}
        />
      )}

      {openParam !== '' && linked.isError && (
        <Alert kind="danger">
          {errorMessage(linked.error, 'That appointment could not be opened.')}
        </Alert>
      )}

      {shown !== undefined && (
        <AppointmentDetail
          appointment={shown}
          timeZone={timeZone}
          playRecording={playRecording}
          onClose={closeDetail}
          onReschedule={() => {
            setRescheduling(shown);
            closeDetail();
          }}
        />
      )}

      {rescheduling !== undefined && (
        <RescheduleForm
          appointment={rescheduling}
          timeZone={timeZone}
          onClose={() => {
            setRescheduling(undefined);
          }}
        />
      )}
    </div>
  );
};
