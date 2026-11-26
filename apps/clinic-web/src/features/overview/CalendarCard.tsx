import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ChevronLeft, ChevronRight, Ellipsis, Plus } from 'lucide-react';
import type { AppointmentView } from '@clinicai/api-client';
import { addDays, weekdayOf, type AppointmentStatus } from '@clinicai/shared';
import { Button } from '../../components/ui/Button';
import { CardHeader, Chip } from '../../components/ui/Card';
import { Spinner } from '../../components/ui/Spinner';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { clinicDay, formatTime } from '../../lib/clinicTime';
import { useClinic } from '../clinic/api';
import { useAgendaQuery, useAvailabilityQuery } from '../appointments/api';
import { statusBadge, statusLabel } from '../appointments/status';
import { Panel } from './cards';

/**
 * "Calendar & Bookings": the month, the chosen day's appointments and its next free times,
 * in one column beside the rest of the overview. The selected day is filled in ink and today
 * carries an accent ring, so the two are never confused when they differ.
 *
 * ─── SUNDAY FIRST, AS THE REFERENCE DRAWS IT ────────────────────────────────────
 *
 * The earlier calendar started on Monday, matching the clinic's working week. The reference
 * starts on Sunday, and it is the reference that was signed off, so the grid follows it.
 *
 * ─── ONE MONTH QUERY, NOT THIRTY ────────────────────────────────────────────────
 *
 * The dots come from one `range=month` response grouped by clinic day. The day list is its
 * own `range=day` request, because the month response is capped at a page and a busy day
 * would otherwise look empty.
 *
 * ─── THE DOTS ARE THE LEGEND'S FIVE, AND EVERY STATUS LANDS ON ONE ──────────────
 *
 *   AI Booking  blue    awaiting confirmation, booked by the agent
 *   Pending     orange  awaiting confirmation, booked by anybody else
 *   Confirmed   green   confirmed and still to come
 *   Completed   grey    it happened (2026-11-25: green for both read as one status)
 *   Cancelled   red     cancelled, and a no-show, which is a cancellation nobody phoned in
 */

const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const SUNDAY_FIRST = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];

/** The legend's five dot colours, as token classes so no hex value lives in a component. */
const DOT = {
  ai: 'bg-accent',
  confirmed: 'bg-success',
  completed: 'bg-subtle',
  pending: 'bg-warning',
  cancelled: 'bg-danger',
} as const;

const dotFor = (appointment: AppointmentView): string => {
  const status: AppointmentStatus = appointment.status;

  if (status === 'CANCELLED' || status === 'NO_SHOW') {
    return DOT.cancelled;
  }
  if (status === 'COMPLETED') {
    return DOT.completed;
  }
  if (status === 'CONFIRMED') {
    return DOT.confirmed;
  }
  return appointment.source === 'VOICE_AGENT' ? DOT.ai : DOT.pending;
};

const monthLabel = (day: string): string =>
  new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${day}T12:00:00.000Z`),
  );

const dayHeading = (day: string): string =>
  new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00.000Z`));

const shiftMonth = (day: string, by: number): string => {
  const [year, month] = day.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 1 + by, 1)).toISOString().slice(0, 10);
};

/** `9:00 AM`, as the reference writes a time, from the clinic's own clock. */
const clock = (instant: string, timeZone: string): string =>
  formatTime(instant, timeZone).toUpperCase();

export const CalendarCard = ({
  timeZone,
  today,
}: {
  readonly timeZone: string;
  readonly today: string;
}) => {
  const [monthStart, setMonthStart] = useState(() => `${today.slice(0, 7)}-01`);
  const [selected, setSelected] = useState(today);
  const { data: clinic } = useClinic();

  const month = useAgendaQuery({ range: 'month', on: monthStart });
  const day = useAgendaQuery({ range: 'day', on: selected });

  /**
   * The first active doctor and service, for the "Available Slots" row.
   *
   * The reference shows free times without asking which doctor or which service, which is
   * only meaningful when there is one of each: the pilot's shape. A clinic with several sees
   * the first of each here, and the full schedule on the appointments screen.
   */
  const doctor = clinic?.doctors.find((row) => row.active);
  const service = clinic?.services.find((row) => row.active);
  const slots = useAvailabilityQuery(
    { doctorId: doctor?.id ?? '', serviceId: service?.id ?? '', date: selected },
    { skip: doctor === undefined || service === undefined },
  );

  const byDay = useMemo(() => {
    const grouped = new Map<string, AppointmentView[]>();
    for (const appointment of month.data?.appointments ?? []) {
      const key = clinicDay(appointment.startAt, timeZone);
      grouped.set(key, [...(grouped.get(key) ?? []), appointment]);
    }
    return grouped;
  }, [month.data, timeZone]);

  const days = useMemo(() => {
    const offset = SUNDAY_FIRST.indexOf(weekdayOf(monthStart));
    const start = addDays(monthStart, -offset);
    return Array.from({ length: 42 }, (_, index) => addDays(start, index));
  }, [monthStart]);

  const appointments = day.data?.appointments ?? [];

  return (
    <Panel className="flex flex-col p-5">
      <CardHeader
        title="Calendar & Bookings"
        description="Manage clinic availability and appointments"
        aside={
          <>
            <Button
              kind="ghost"
              size="sm"
              onClick={() => {
                setMonthStart(`${today.slice(0, 7)}-01`);
                setSelected(today);
              }}
            >
              Today
            </Button>
            <Link
              to="/appointments?book=1"
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-accent pr-3.5 pl-2.5 font-semibold text-inverse text-xs shadow-accent hover:bg-accent-strong"
            >
              <Plus size={15} aria-hidden="true" />
              New
            </Link>
          </>
        }
      />

      <div className="flex items-center justify-between pb-3">
        <strong className="font-semibold text-default text-md tracking-[-0.2px]">
          {monthLabel(monthStart)}
        </strong>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous month"
            onClick={() => {
              setMonthStart((current) => shiftMonth(current, -1));
            }}
            className="grid size-8 place-items-center rounded-full bg-surface-muted text-muted hover:bg-border hover:text-default"
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Next month"
            onClick={() => {
              setMonthStart((current) => shiftMonth(current, 1));
            }}
            className="grid size-8 place-items-center rounded-full bg-surface-muted text-muted hover:bg-border hover:text-default"
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/*
       * A REAL TABLE, so a screen reader reads a month as a month. Unruled since the
       * redesign: each day is its own rounded button, which reads as a calendar at a glance.
       */}
      <table className="w-full table-fixed border-collapse">
        <caption className="sr-only">Appointments by day for {monthLabel(monthStart)}</caption>
        <thead>
          <tr>
            {WEEK.map((heading) => (
              <th
                key={heading}
                scope="col"
                className="h-7 font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]"
              >
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 6 }, (_, week) => (
            <tr key={days[week * 7] ?? week}>
              {days.slice(week * 7, week * 7 + 7).map((date) => {
                const inMonth = date.slice(0, 7) === monthStart.slice(0, 7);
                const dots = byDay.get(date) ?? [];
                const isSelected = date === selected;
                const isToday = date === today;

                return (
                  <td key={date} className="p-0.5">
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      aria-label={`${date}, ${String(dots.length)} appointments`}
                      onClick={() => {
                        setSelected(date);
                      }}
                      className={cn(
                        'flex h-11 w-full flex-col items-center justify-center gap-1 rounded-xl transition-colors',
                        isSelected
                          ? 'bg-ink text-inverse shadow-control'
                          : isToday
                            ? 'text-accent ring-2 ring-accent/60 ring-inset hover:bg-accent-surface'
                            : inMonth
                              ? 'text-default hover:bg-surface-muted'
                              : 'text-subtle/70 hover:bg-surface-muted',
                      )}
                    >
                      <span
                        className={cn(
                          'text-sm tabular-nums leading-none',
                          isSelected || isToday ? 'font-bold' : 'font-medium',
                        )}
                      >
                        {Number(date.slice(-2))}
                      </span>
                      <span aria-hidden="true" className="flex h-1.5 gap-0.5">
                        {/* Three at most: a fourth in a cell this size is a smudge, and the
                            exact count is in the button's accessible name. */}
                        {dots.slice(0, 3).map((appointment) => (
                          <span
                            key={appointment.id}
                            className={cn(
                              'size-1.5 rounded-full',
                              dotFor(appointment),
                              isSelected && 'ring-1 ring-ink',
                            )}
                          />
                        ))}
                      </span>
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="m-0 flex list-none flex-wrap items-center justify-center gap-x-4 gap-y-1 py-3 p-0">
        {(
          [
            [DOT.ai, 'AI Booking'],
            [DOT.confirmed, 'Confirmed'],
            [DOT.completed, 'Completed'],
            [DOT.pending, 'Pending'],
            [DOT.cancelled, 'Cancelled'],
          ] as const
        ).map(([colour, label]) => (
          <li key={label} className="flex items-center gap-1.5 font-medium text-muted text-xs">
            <span aria-hidden="true" className={cn('size-2 rounded-full', colour)} />
            {label}
          </li>
        ))}
      </ul>

      <section className="border-border-chrome border-t pt-4">
        <div className="flex items-center justify-between pb-2">
          <h3 className="m-0 font-semibold text-default text-sm">{dayHeading(selected)}</h3>
          {day.data !== undefined && (
            <Chip>
              {`${String(appointments.length)} appointment${appointments.length === 1 ? '' : 's'}`}
            </Chip>
          )}
        </div>

        {day.isFetching && day.data === undefined && (
          <div className="py-4">
            <Spinner />
          </div>
        )}

        {day.data !== undefined && appointments.length === 0 && (
          <p className="m-0 py-4 text-muted text-xs">Nothing booked on this day.</p>
        )}

        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {appointments.map((appointment) => (
            <li
              key={appointment.id}
              className="flex items-center justify-between gap-3 rounded-xl px-2 py-2.5 hover:bg-surface-muted"
            >
              <span className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-[68px] shrink-0 items-center justify-center rounded-lg bg-surface-muted font-semibold text-default text-xs tabular-nums">
                  {clock(appointment.startAt, timeZone)}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <strong className="truncate font-semibold text-default text-sm">
                    {appointment.patient.fullName ?? 'Name hidden'}
                  </strong>
                  <span className="truncate text-muted text-xs">
                    {appointment.service === null
                      ? appointment.doctor.fullName
                      : `${appointment.service.name} · ${appointment.doctor.fullName}`}
                  </span>
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <Badge kind={statusBadge(appointment.status, appointment.source)}>
                  {statusLabel(appointment.status, appointment.source)}
                </Badge>
                <Link
                  to="/appointments"
                  aria-label={`Open ${appointment.patient.fullName ?? 'this appointment'}`}
                  className="grid size-7 place-items-center rounded-full text-subtle hover:bg-border hover:text-default"
                >
                  <Ellipsis size={16} aria-hidden="true" />
                </Link>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="border-border-chrome border-t pt-4 mt-3">
        <div className="flex items-center justify-between">
          <h3 className="m-0 font-semibold text-default text-sm">Available Slots</h3>
          <Link
            to="/appointments"
            className="inline-flex h-8 items-center rounded-full bg-surface-muted px-3.5 font-semibold text-default text-xs hover:bg-border"
          >
            View Full Schedule
          </Link>
        </div>

        {(doctor === undefined || service === undefined) && (
          <p className="m-0 pt-3 text-muted text-xs">
            Add a doctor and a service to see free times here.
          </p>
        )}

        {slots.data !== undefined && slots.data.slots.length === 0 && (
          <p className="m-0 pt-3 text-muted text-xs">No free times on this day.</p>
        )}

        <div className="grid grid-cols-2 gap-2.5 pt-3">
          {(slots.data?.slots ?? []).slice(0, 2).map((slot) => (
            <div
              key={slot.startAt}
              className="flex items-center justify-between rounded-xl bg-surface-muted px-3 py-2.5"
            >
              <span className="flex flex-col gap-0.5">
                <strong className="font-semibold text-default text-xs tabular-nums">
                  {clock(slot.startAt, timeZone)} · {slots.data?.durationMinutes ?? 0} min
                </strong>
                <span className="flex items-center gap-1 font-medium text-success text-xs">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                  Available
                </span>
              </span>
              <Link
                to="/appointments?book=1"
                className="inline-flex h-7 items-center rounded-full bg-accent px-3 font-semibold text-inverse text-xs hover:bg-accent-strong"
              >
                Book
              </Link>
            </div>
          ))}
        </div>
      </section>
    </Panel>
  );
};
