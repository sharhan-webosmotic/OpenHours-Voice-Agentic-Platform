import type { ReactNode } from 'react';
import type { PatientSummary } from '@clinicai/api-client';
import { CalendarClock, ChevronRight, Users } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { Avatar } from '../../components/ui/Avatar';
import { Card } from '../../components/ui/Card';
import { cn } from '../../components/ui/cn';
import { SexIcon } from '../../components/ui/SexIcon';
import { Badge, Cell } from '../../components/ui/Table';
import { ageOn, formatDate, formatDateOfBirth, formatTime } from '../../lib/clinicTime';
import { formatPhone } from '../../lib/phone';
import { statusBadge, statusLabel } from '../appointments/status';
import { usePatientSummaryQuery } from './api';
import { useLive } from '../../lib/live';

/**
 * The pieces of the patient directory that are more than a table cell, from the patients
 * reference.
 *
 * ─── THE HEADER COUNTS COME FROM THEIR OWN ENDPOINT ─────────────────────────────
 *
 * The list is paged and searched, so its length is neither the clinic's patient count nor
 * stable while someone types. The counts are fetched once, under the same doctor scope as the
 * list, and do not move with the search box.
 *
 * ─── EVERY ROW IS TWO LINES ─────────────────────────────────────────────────────
 *
 * A primary line and a muted one in every column that has something to add, so rows are one
 * height whether or not a visit is booked, and the eye can run down any column. The status
 * has a column of its own for the same reason: a badge buried at the end of a panel cannot
 * be scanned.
 */

/**
 * The directory's head: the clinic's two counts on the left and the page's tools on the right,
 * in one strip (the 2026-11-25 redesign), where there used to be a banner and a separate
 * toolbar. The counts are the summary endpoint's and nothing else; a third tile would mean a
 * number the API does not return.
 */
export const DirectoryHeader = ({ tools }: { readonly tools: ReactNode }) => {
  const { data } = usePatientSummaryQuery(undefined, useLive());

  return (
    <Card
      padded={false}
      className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-4 px-5 py-4"
    >
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
        <SummaryTile icon={<Users size={18} />}>
          <h2 className="m-0 flex items-baseline gap-2 font-normal">
            {data === undefined ? (
              <span className="font-semibold text-default text-md">Registered patients</span>
            ) : (
              <>
                <span className="font-bold text-2xl text-default tabular-nums tracking-[-0.6px]">
                  {data.registered}
                </span>{' '}
                <span className="text-muted text-sm">
                  {data.registered === 1 ? 'registered patient' : 'registered patients'}
                </span>
              </>
            )}
          </h2>
        </SummaryTile>

        {data !== undefined && (
          <>
            <span aria-hidden="true" className="hidden h-10 w-px bg-border-chrome sm:block" />
            <SummaryTile icon={<CalendarClock size={18} />}>
              <p className="m-0 flex items-baseline gap-2">
                <strong className="font-bold text-2xl text-default tabular-nums tracking-[-0.6px]">
                  {data.upcomingVisits}
                </strong>
                <span className="text-muted text-sm">
                  {data.upcomingVisits === 1 ? 'upcoming visit' : 'upcoming visits'}
                </span>
              </p>
            </SummaryTile>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 max-sm:grid max-sm:w-full max-sm:grid-cols-2 max-sm:[&>:first-child]:col-span-2">
        {tools}
      </div>
    </Card>
  );
};

const SummaryTile = ({
  icon,
  children,
}: {
  readonly icon: ReactNode;
  readonly children: ReactNode;
}) => (
  <div className="flex items-center gap-3">
    <span
      aria-hidden="true"
      className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-surface text-accent"
    >
      {icon}
    </span>
    {children}
  </div>
);

export const DIRECTORY_COLUMNS = [
  'Patient',
  // "Phone" since 2026-11-30: the column leads with the number calls are matched by.
  'Phone',
  'Last appointment',
  'Next appointment',
  'Status',
  'Profile',
] as const;

/** `14 Jun 1988 · 38 yrs`, or a plain statement that no date of birth is recorded. */
const identityLine = (patient: PatientSummary, today: string): string =>
  patient.dateOfBirth === null
    ? 'Date of birth not recorded'
    : `${formatDateOfBirth(patient.dateOfBirth)} · ${String(ageOn(patient.dateOfBirth, today))} yrs`;

const Quiet = ({ children }: { readonly children: string }) => (
  <span className="text-subtle">{children}</span>
);

export const PatientRow = ({
  patient,
  timeZone,
  today,
}: {
  readonly patient: PatientSummary;
  readonly timeZone: string;
  readonly today: string;
}) => {
  const next = patient.nextAppointment;
  const navigate = useNavigate();
  const profile = `/patients/${patient.id}`;

  return (
    /**
     * THE WHOLE ROW OPENS THE PROFILE for a mouse, because that is where every row leads and
     * a 40px link at the far right is a long way to travel. The link in the last cell stays
     * the one control a keyboard and a screen reader use, so the row adds no second tab stop
     * and announces nothing new.
     */
    <tr
      className="cursor-pointer border-border-chrome border-b transition-colors last:border-b-0 hover:bg-surface-muted"
      onClick={(event) => {
        if (!(event.target instanceof Element) || event.target.closest('a, button') === null) {
          void navigate(profile);
        }
      }}
    >
      <Cell className="max-md:order-1">
        <span className="flex items-center gap-3">
          <Avatar name={patient.fullName} size="md" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex items-center gap-1.5">
              <strong className="whitespace-nowrap font-semibold text-default text-sm">
                {/* Masked for a platform role, which is a state and not an error. */}
                {patient.fullName ?? 'Name hidden'}
              </strong>
              <SexIcon sex={patient.sex} />
            </span>
            <span className="whitespace-nowrap text-muted text-xs">
              {identityLine(patient, today)}
            </span>
          </span>
        </span>
      </Cell>

      <Cell className="max-md:order-3 max-md:col-span-2">
        {patient.phone === null ? (
          <Quiet>Hidden</Quiet>
        ) : (
          <span className="flex flex-col gap-0.5">
            <span className="whitespace-nowrap font-medium text-default tabular-nums">
              {formatPhone(patient.phone)}
            </span>
            {patient.contactPhone !== null && (
              <span className="whitespace-nowrap text-muted text-xs tabular-nums">
                Contact: {formatPhone(patient.contactPhone)}
              </span>
            )}
            {patient.email !== null && (
              <span className="max-w-[220px] truncate text-muted text-xs">{patient.email}</span>
            )}
          </span>
        )}
      </Cell>

      <Cell className="max-md:order-6 max-md:col-span-2">
        <span className="mb-0.5 block text-subtle text-xs md:hidden">Last visit</span>
        {patient.lastAppointmentAt === null ? (
          <Quiet>None yet</Quiet>
        ) : (
          <span className="whitespace-nowrap text-muted">
            {formatDate(patient.lastAppointmentAt, timeZone)}
          </span>
        )}
      </Cell>

      <Cell className="max-md:order-4">
        <span className="mb-0.5 block text-subtle text-xs md:hidden">Next visit</span>
        {next === null ? (
          <Quiet>Not booked</Quiet>
        ) : (
          <span className="flex flex-col gap-0.5">
            <span className="whitespace-nowrap font-medium text-default tabular-nums">
              {`${formatDate(next.startAt, timeZone)} · ${formatTime(next.startAt, timeZone)}`}
            </span>
            <span className="text-muted text-xs">{next.serviceName ?? 'No service named'}</span>
          </span>
        )}
      </Cell>

      <Cell
        className={cn('max-md:order-5 max-md:justify-self-end', next === null && 'max-md:hidden')}
      >
        {next === null ? (
          <Quiet>—</Quiet>
        ) : (
          <Badge kind={statusBadge(next.status, next.source)}>
            {statusLabel(next.status, next.source)}
          </Badge>
        )}
      </Cell>

      <Cell className="max-md:order-2 max-md:justify-self-end">
        <Link
          to={profile}
          className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-full bg-surface-muted pr-2.5 pl-3.5 font-semibold text-default text-xs transition-colors hover:bg-accent-surface hover:text-accent max-lg:size-10 max-lg:justify-center max-lg:p-0"
        >
          <span className="max-lg:sr-only">View profile</span>
          <ChevronRight size={14} aria-hidden="true" className="max-lg:size-4" />
        </Link>
      </Cell>
    </tr>
  );
};
