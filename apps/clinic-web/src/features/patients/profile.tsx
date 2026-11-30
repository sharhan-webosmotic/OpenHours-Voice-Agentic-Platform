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

/** The marker a timeline row opens with: what became of the visit, at a glance. */
const Marker = ({ status }: { readonly status: string }) => {
  if (status === 'COMPLETED') {
    return (
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-ink text-inverse">
        <Check size={13} strokeWidth={3} />
      </span>
    );
  }

  if (MISSED.has(status)) {
    return (
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-surface-muted text-subtle">
        <X size={13} strokeWidth={2.5} />
      </span>
    );
  }

  return <span className="block size-6 shrink-0 rounded-full border-2 border-accent bg-surface" />;
};

const TimelineEntry = ({
  item,
  timeZone,
  onOpen,
}: {
  readonly item: HistoryItem;
  readonly timeZone: string;
  readonly onOpen: (appointmentId: string) => void;
}) => (
  <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-border-chrome border-b py-3.5 last:border-b-0">
    {/* Decoration: the badge beside it says the status in words. */}
    <span aria-hidden="true" className="flex">
      <Marker status={item.status} />
    </span>

    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <strong
        className={cn(
          'font-semibold text-sm',
          MISSED.has(item.status) ? 'text-muted' : 'text-default',
        )}
      >
        {item.serviceName ?? 'Appointment'}
      </strong>
      <span className="text-muted text-xs">{`${item.doctorName} · ${sourceLabel(item.source)}`}</span>
    </span>

    <span className="whitespace-nowrap text-muted text-sm tabular-nums">
      {`${formatLongDate(item.startAt, timeZone)} · ${formatTime24(item.startAt, timeZone)}`}
    </span>

    <span className="w-[118px]">
      <Badge kind={statusBadge(item.status, item.source)}>
        {statusLabel(item.status, item.source)}
      </Badge>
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
  </li>
);

/**
 * Every appointment on the record, newest first, as the reference's "Program" list: a marker
 * that is filled for a visit that happened, a ring for one still to come and a cross for one
 * that did not, then the service, and the date right-aligned.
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
      <ol className="m-0 list-none p-0">
        {patient.appointments.map((item) => (
          <TimelineEntry key={item.id} item={item} timeZone={timeZone} onOpen={onOpen} />
        ))}
      </ol>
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
