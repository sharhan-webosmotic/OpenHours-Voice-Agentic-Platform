import { useState } from 'react';
import type { PatientDetail } from '@clinicai/api-client';
import { Check, X } from 'lucide-react';
import { useBooking } from '../appointments/BookingProvider';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader, Chip } from '../../components/ui/Card';
import { MetricRow } from '../../components/ui/Stat';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { clinicDay, clinicToday, formatLongDate, formatTime24 } from '../../lib/clinicTime';
import { AppointmentDetail } from '../appointments/AppointmentDetail';
import { RescheduleForm } from '../appointments/RescheduleForm';
import { useAppointmentQuery } from '../appointments/api';
import { sourceLabel, statusBadge, statusLabel } from '../appointments/status';

/**
 * The cards of the patient profile (the 2026-11-25 redesign): the next appointment, the visit
 * record in counts, and the timeline.
 *
 * ─── WHAT THE REFERENCE HAS THAT THIS DOES NOT ──────────────────────────────────
 *
 * Its timeline also carries documents, a prescription picker, an upload button and an
 * "Add follow-up" action. None of those has an endpoint, and a control that does nothing is
 * worse than no control: a receptionist who uploads a report that goes nowhere believes it
 * is on file. They arrive with their own features. The timeline here is appointments only,
 * and says so.
 */

type HistoryItem = PatientDetail['appointments'][number];

const UPCOMING = new Set(['SCHEDULED', 'CONFIRMED']);
const MISSED = new Set(['CANCELLED', 'NO_SHOW']);

/** The API returns at most this many past and future appointments for a profile. */
const HISTORY_LIMIT = 50;

/** Whole days from one clinic day to another, by the calendar rather than by the clock. */
const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

const whenChip = (days: number): string =>
  days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : `in ${String(days)} days`;

/** A pill-shaped link that reads as the ghost button beside a primary action. */
/** A quiet pill action. */
const GhostButton = ({
  onClick,
  children,
}: {
  readonly onClick: () => void;
  readonly children: string;
}) => (
  <button
    type="button"
    onClick={onClick}
    className="inline-flex h-10 items-center justify-center rounded-full bg-surface-muted px-[18px] font-semibold text-default text-sm transition-colors hover:bg-border"
  >
    {children}
  </button>
);
/**
 * The next appointment, as the redesign's reference draws its "Next booster" card: the day
 * large, the time and doctor under it, how far away it is in a chip, and the two actions as
 * a filled and a quiet pill.
 */
export const NextAppointmentCard = ({
  patient,
  timeZone,
  canBook,
  onOpen,
}: {
  readonly patient: PatientDetail;
  readonly timeZone: string;
  readonly canBook: boolean;
  readonly onOpen: (appointmentId: string) => void;
}) => {
  const next = patient.nextAppointment;
  const openBooking = useBooking();
  // Over this profile, with the patient chosen (2026-11-30).
  const bookAnother = (): void => {
    openBooking({ patientId: patient.id });
  };

  if (next === null) {
    return (
      <Card className="flex flex-col">
        <CardHeader title="Next appointment" />
        <p className="m-0 text-muted text-sm">Nothing is booked for this patient.</p>
        <div className="flex-1" />
        {canBook && (
          <div className="pt-5">
            <GhostButton onClick={bookAnother}>Book an appointment</GhostButton>
          </div>
        )}
      </Card>
    );
  }

  /**
   * The history is the full record of this patient's appointments, newest first, so the next
   * one is in it; matching it there supplies the doctor and the id the summary does not carry.
   */
  const row = patient.appointments.find(
    (item) => item.startAt === next.startAt && item.status === next.status,
  );
  const days = daysBetween(clinicToday(timeZone), clinicDay(next.startAt, timeZone));

  return (
    <Card className="flex flex-col">
      <CardHeader title="Next appointment" aside={<Chip>{whenChip(days)}</Chip>} />

      <p className="m-0 font-bold text-2xl text-default tracking-[-0.6px]">
        {next.serviceName ?? 'Appointment'}
      </p>
      <p className="m-0 pt-1 text-muted text-sm">
        {[
          `${formatLongDate(next.startAt, timeZone)} at ${formatTime24(next.startAt, timeZone)}`,
          row?.doctorName,
        ]
          .filter((part) => part !== undefined)
          .join(' · ')}
      </p>
      <div className="pt-3">
        <Badge kind={statusBadge(next.status, next.source)}>
          {statusLabel(next.status, next.source)}
        </Badge>
      </div>

      <div className="flex-1" />

      <div className="flex flex-wrap gap-2 pt-5">
        {row !== undefined && (
          <Button
            kind="ink"
            onClick={() => {
              onOpen(row.id);
            }}
          >
            View details
          </Button>
        )}
        {canBook && <GhostButton onClick={bookAnother}>Book another</GhostButton>}
      </div>
    </Card>
  );
};

/**
 * The patient's record in four counts, as the reference lists its measurements: label left,
 * figure right. Counted from the history the profile already loaded, so no new request and
 * no number the API did not return; a full history says it is the latest fifty.
 */
export const VisitSummaryCard = ({
  patient,
  now,
}: {
  readonly patient: PatientDetail;
  readonly now: number;
}) => {
  const items = patient.appointments;
  const count = (test: (item: HistoryItem) => boolean): number => items.filter(test).length;

  return (
    <Card>
      <CardHeader
        title="Visit record"
        aside={
          <Chip>
            {items.length >= HISTORY_LIMIT
              ? `Latest ${String(HISTORY_LIMIT)}`
              : `${String(items.length)} on record`}
          </Chip>
        }
      />
      <MetricRow label="Visits completed" value={count((item) => item.status === 'COMPLETED')} />
      <MetricRow
        label="Upcoming"
        value={count((item) => UPCOMING.has(item.status) && Date.parse(item.startAt) >= now)}
      />
      <MetricRow label="Cancelled" value={count((item) => item.status === 'CANCELLED')} />
      <MetricRow label="Missed" value={count((item) => item.status === 'NO_SHOW')} />
    </Card>
  );
};

/** The marker on the line: what became of the visit, at a glance. */
const Marker = ({ status }: { readonly status: string }) => {
  if (status === 'COMPLETED') {
    return (
      <span className="grid size-7 place-items-center rounded-full bg-ink text-inverse ring-4 ring-surface">
        <Check size={14} strokeWidth={3} />
      </span>
    );
  }

  if (MISSED.has(status)) {
    return (
      <span className="grid size-7 place-items-center rounded-full border border-border-chrome bg-surface-muted text-subtle ring-4 ring-surface">
        <X size={13} strokeWidth={2.5} />
      </span>
    );
  }

  return (
    <span className="grid size-7 place-items-center rounded-full border-2 border-accent bg-accent-surface ring-4 ring-surface">
      <span className="size-2 rounded-full bg-accent" />
    </span>
  );
};

/** The day and time beside the line, in the clinic's own clock. */
const WhenColumn = ({
  startAt,
  timeZone,
}: {
  readonly startAt: string;
  readonly timeZone: string;
}) => {
  const part = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat('en-GB', { timeZone, ...options }).format(new Date(startAt));

  return (
    <span className="flex flex-col items-end pt-0.5 text-right leading-tight">
      <span className="font-bold text-[1.375rem] text-default tabular-nums tracking-[-0.5px]">
        {part({ day: 'numeric' })}
      </span>
      <span className="whitespace-nowrap font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.5px]">
        {`${part({ weekday: 'short' })} · ${part({ month: 'short' })}`}
      </span>
      <span className="pt-0.5 text-muted text-xs tabular-nums">
        {formatTime24(startAt, timeZone)}
      </span>
    </span>
  );
};

/**
 * One visit on the line: its date on the left, its marker on the line, and a card for what it
 * was, who it was with and what became of it.
 */
const TimelineEntry = ({
  item,
  timeZone,
  onOpen,
}: {
  readonly item: HistoryItem;
  readonly timeZone: string;
  readonly onOpen: (appointmentId: string) => void;
}) => {
  const missed = MISSED.has(item.status);

  return (
    <li className="grid grid-cols-[80px_28px_minmax(0,1fr)] items-start gap-x-4 pb-4 last:pb-0">
      <WhenColumn startAt={item.startAt} timeZone={timeZone} />

      {/* Decoration: the badge in the card says the status in words. */}
      <span aria-hidden="true" className="relative z-10 flex justify-center pt-2">
        <Marker status={item.status} />
      </span>

      <div
        className={cn(
          'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3 transition-colors',
          missed
            ? 'border-border-chrome border-dashed bg-surface'
            : 'border-border-chrome bg-surface hover:border-accent/40 hover:bg-accent-surface/30',
        )}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <strong
            className={cn(
              'truncate font-semibold text-sm',
              missed ? 'text-muted line-through decoration-border' : 'text-default',
            )}
          >
            {item.serviceName ?? 'Appointment'}
          </strong>
          <span className="truncate text-muted text-xs">
            {`${item.doctorName} · ${sourceLabel(item.source)}`}
          </span>
        </span>

        <Badge kind={statusBadge(item.status, item.source)}>
          {statusLabel(item.status, item.source)}
        </Badge>

        <Button
          kind="ghost"
          size="sm"
          onClick={() => {
            onOpen(item.id);
          }}
        >
          View appointment
        </Button>
      </div>
    </li>
  );
};

/** The visits grouped by month in the clinic's calendar, keeping their newest-first order. */
const byMonth = (
  items: readonly HistoryItem[],
  timeZone: string,
): readonly { readonly month: string; readonly items: readonly HistoryItem[] }[] => {
  const groups: { month: string; items: HistoryItem[] }[] = [];
  const monthOf = (startAt: string): string =>
    new Intl.DateTimeFormat('en-GB', { timeZone, month: 'long', year: 'numeric' }).format(
      new Date(startAt),
    );

  for (const item of items) {
    const month = monthOf(item.startAt);
    const last = groups.at(-1);
    if (last?.month === month) {
      last.items.push(item);
    } else {
      groups.push({ month, items: [item] });
    }
  }

  return groups;
};

/**
 * Every appointment on the record, newest first, as a timeline (2026-11-30): a line down the
 * left with a marker per visit (filled for a visit that happened, a ring for one still to
 * come, a cross for one that did not), its day and time beside the line, and a card for the
 * visit. The months are labelled on the line, so a long history reads in chapters.
 */
export const PatientTimeline = ({
  patient,
  timeZone,
  onOpen,
}: {
  readonly patient: PatientDetail;
  readonly timeZone: string;
  readonly onOpen: (appointmentId: string) => void;
}) => (
  <Card>
    <CardHeader
      title="Patient timeline"
      description="Every appointment on this record, newest first."
    />

    {patient.appointments.length === 0 ? (
      <p className="m-0 py-8 text-center text-muted text-sm">No appointments yet.</p>
    ) : (
      <div className="relative pt-1">
        {/* The line itself, behind the markers, centred on their column. */}
        <span
          aria-hidden="true"
          className="absolute top-3 bottom-3 left-[109px] w-0.5 rounded-full bg-border-chrome"
        />
        {byMonth(patient.appointments, timeZone).map((group) => (
          <section key={group.month} aria-label={group.month} className="relative">
            <h4 className="m-0 mb-3 ml-[96px] inline-flex rounded-full border border-border-chrome bg-surface px-3 py-1 font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]">
              {group.month}
            </h4>
            <ol className="m-0 mb-4 list-none p-0">
              {group.items.map((item) => (
                <TimelineEntry key={item.id} item={item} timeZone={timeZone} onOpen={onOpen} />
              ))}
            </ol>
          </section>
        ))}
      </div>
    )}
  </Card>
);

/**
 * The appointment dialog, opened from the profile.
 *
 * The SAME dialog the appointments screen uses, loaded by id, so confirming, rescheduling
 * and cancelling behave identically wherever a receptionist starts from.
 */
export const AppointmentOverlay = ({
  appointmentId,
  timeZone,
  onClose,
}: {
  readonly appointmentId: string;
  readonly timeZone: string;
  readonly onClose: () => void;
}) => {
  const { data } = useAppointmentQuery(appointmentId);
  const [rescheduling, setRescheduling] = useState(false);

  if (data === undefined) {
    return null;
  }

  return rescheduling ? (
    <RescheduleForm appointment={data} timeZone={timeZone} onClose={onClose} />
  ) : (
    <AppointmentDetail
      appointment={data}
      timeZone={timeZone}
      onClose={onClose}
      onReschedule={() => {
        setRescheduling(true);
      }}
    />
  );
};
