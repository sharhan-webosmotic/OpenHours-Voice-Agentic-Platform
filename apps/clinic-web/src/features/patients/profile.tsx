import { useState } from 'react';
import type { PatientDetail } from '@clinicai/api-client';
import { Check, X } from 'lucide-react';
import { useBooking } from '../appointments/BookingProvider';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader, Chip } from '../../components/ui/Card';
import { MetricRow } from '../../components/ui/Stat';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { clinicDay, clinicToday, formatLongDate, formatTime } from '../../lib/clinicTime';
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
          `${formatLongDate(next.startAt, timeZone)} at ${formatTime(next.startAt, timeZone)}`,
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
      <MetricRow label="Not visited" value={count((item) => item.status === 'NO_SHOW')} />
    </Card>
  );
};

/** The ring and centre of an open visit's marker, in its status's own colour. */
const OPEN_MARKER: Readonly<Record<string, { readonly ring: string; readonly dot: string }>> = {
  success: { ring: 'border-success', dot: 'bg-success' },
  warning: { ring: 'border-warning', dot: 'bg-warning' },
  info: { ring: 'border-accent', dot: 'bg-accent' },
  neutral: { ring: 'border-border-strong', dot: 'bg-border-strong' },
};

/**
 * The marker on the line, coloured as the status (2026-11-30): it replaced the status chip, so
 * it carries the status in words too, as its accessible name and its tooltip. Colour is never
 * the only signal: a tick is a visit that happened, a cross one that did not, a ring one still
 * to come.
 */
const Marker = ({ item }: { readonly item: HistoryItem }) => {
  const label = statusLabel(item.status, item.source);
  const kind = statusBadge(item.status, item.source);

  if (item.status === 'COMPLETED') {
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className="grid size-5 place-items-center rounded-full bg-ink text-inverse ring-4 ring-surface"
      >
        <Check size={11} strokeWidth={3} aria-hidden="true" />
      </span>
    );
  }

  if (MISSED.has(item.status)) {
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className="grid size-5 place-items-center rounded-full border border-danger/40 bg-danger-surface text-danger ring-4 ring-surface"
      >
        <X size={10} strokeWidth={2.75} aria-hidden="true" />
      </span>
    );
  }

  const colour = OPEN_MARKER[kind] ?? OPEN_MARKER.neutral;

  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        'grid size-5 place-items-center rounded-full border-2 bg-surface ring-4 ring-surface',
        colour?.ring,
      )}
    >
      <span className={cn('size-1.5 rounded-full', colour?.dot)} />
    </span>
  );
};

/** The day and time beside the line, in the clinic's own clock: "30 Nov", then "Mon · 11:15". */
const WhenColumn = ({
  startAt,
  timeZone,
  inline = false,
  rightOfLine = false,
}: {
  readonly startAt: string;
  readonly timeZone: string;
  /** On one line inside the visit's card, for a phone, where the column has no room. */
  readonly inline?: boolean;
  /** From `md` up, the column sits right of the line and reads from it, so it aligns left. */
  readonly rightOfLine?: boolean;
}) => {
  const part = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat('en-GB', { timeZone, ...options }).format(new Date(startAt));

  if (inline) {
    return (
      <span aria-hidden="true" className="text-muted text-xs tabular-nums sm:hidden">
        {`${part({ day: 'numeric', month: 'short' })} · ${part({ weekday: 'short' })} · ${formatTime(startAt, timeZone)}`}
      </span>
    );
  }

  return (
    <span
      className={cn(
        'flex flex-col items-end whitespace-nowrap text-right leading-tight max-sm:sr-only',
        rightOfLine && 'md:col-start-3 md:row-start-1 md:items-start md:text-left',
      )}
    >
      <span className="font-semibold text-default text-sm tabular-nums">
        {part({ day: 'numeric', month: 'short' })}
      </span>
      <span className="text-muted text-xs tabular-nums">
        {`${part({ weekday: 'short' })} · ${formatTime(startAt, timeZone)}`}
      </span>
    </span>
  );
};

/**
 * One visit on the line: its date on one side, its marker on the line, and a card for what it
 * was, who it was with and what became of it on the other.
 *
 * From `md` up the line runs down the middle and `cardOnLeft` swaps the two sides, by grid
 * placement only: the DOM keeps date, marker, card, so a screen reader hears every visit the
 * same way whichever side it is drawn on. Below `md` both sides sit right of a line on the left.
 */
const TimelineEntry = ({
  item,
  timeZone,
  onOpen,
  cardOnLeft,
}: {
  readonly item: HistoryItem;
  readonly timeZone: string;
  readonly onOpen: (appointmentId: string) => void;
  readonly cardOnLeft: boolean;
}) => {
  const missed = MISSED.has(item.status);

  return (
    <li className="grid grid-cols-[72px_20px_minmax(0,1fr)] items-center gap-x-4 pb-3 last:pb-0 max-sm:grid-cols-[20px_minmax(0,1fr)] max-sm:gap-x-3 md:grid-cols-[minmax(0,1fr)_20px_minmax(0,1fr)]">
      <WhenColumn startAt={item.startAt} timeZone={timeZone} rightOfLine={cardOnLeft} />

      <span
        className={cn(
          'relative z-10 flex justify-center',
          cardOnLeft && 'md:col-start-2 md:row-start-1',
        )}
      >
        <Marker item={item} />
      </span>

      <div
        className={cn(
          'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-2.5 transition-colors max-sm:px-3',
          cardOnLeft && 'md:col-start-1 md:row-start-1',
          missed
            ? 'border-border-chrome border-dashed bg-surface'
            : 'border-border-chrome bg-surface hover:border-accent/40 hover:bg-accent-surface/30',
        )}
      >
        {/* At least 12rem from `md` up, where a card has half the width: on a narrow half the
            button wraps below rather than cutting the visit's name short. */}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 max-sm:basis-full md:basis-48">
          <WhenColumn startAt={item.startAt} timeZone={timeZone} inline />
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
 * Every appointment on the record, newest first, as a timeline (2026-11-30): a line with a
 * marker per visit (filled for a visit that happened, a ring for one still to come, a cross
 * for one that did not), its day and time on one side of the line and a card for the visit on
 * the other. The months are labelled on the line, so a long history reads in chapters.
 *
 * From `md` up the line runs down the centre and the visits alternate sides, the newest on the
 * right (2026-12-03). The alternation counts across months, so a month of one visit does not
 * put two cards on the same side in a row. Below `md` two sides do not fit, so the line stays
 * on the left.
 */
export const PatientTimeline = ({
  patient,
  timeZone,
  onOpen,
}: {
  readonly patient: PatientDetail;
  readonly timeZone: string;
  readonly onOpen: (appointmentId: string) => void;
}) => {
  const position = new Map(patient.appointments.map((item, index) => [item.id, index]));

  return (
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
            className="absolute top-3 bottom-3 left-[97px] w-0.5 max-sm:left-[9px] rounded-full bg-border-chrome md:left-1/2 md:-translate-x-1/2"
          />
          {byMonth(patient.appointments, timeZone).map((group) => (
            <section key={group.month} aria-label={group.month} className="relative">
              <h4 className="m-0 mb-3 ml-[84px] flex w-fit max-sm:ml-0 rounded-full border border-border-chrome bg-surface px-3 py-1 font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px] md:mx-auto">
                {group.month}
              </h4>
              <ol className="m-0 mb-4 list-none p-0">
                {group.items.map((item) => (
                  <TimelineEntry
                    key={item.id}
                    item={item}
                    timeZone={timeZone}
                    onOpen={onOpen}
                    cardOnLeft={(position.get(item.id) ?? 0) % 2 === 1}
                  />
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
    </Card>
  );
};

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
