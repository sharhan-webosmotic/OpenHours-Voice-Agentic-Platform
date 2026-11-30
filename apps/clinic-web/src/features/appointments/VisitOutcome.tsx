import { useState, type ReactNode } from 'react';
import { Check, ChevronRight, Clock, UserX } from 'lucide-react';
import type { AppointmentView } from '@clinicai/api-client';
import { canTransition, isClinicDay } from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Overlay } from '../../components/ui/Overlay';
import { cn } from '../../components/ui/cn';
import { errorMessage } from '../../lib/problem';
import { formatIsoDay, formatLongDate, formatTime } from '../../lib/clinicTime';
import { useBooking } from './BookingProvider';
import { useChangeStatusMutation } from './api';
import { VisitForm } from './VisitForm';

/**
 * What became of a visit, from a button at the end of its row (2026-11-30).
 *
 * It used to sit in the appointment drawer. The clinic wanted the drawer for reading and this
 * as its own step: a modal that asks "visited, or did not come?", and for a visit goes on to the
 * prescription and the follow-up (D-024), whose date opens the booking for the follow-up.
 *
 * A no show waits for the start time: nobody can fail to come to a visit that has not begun.
 * "Visited" has no such wait, because a patient seen early is still seen.
 */
export const VisitOutcome = ({
  appointment,
  timeZone,
  onClose,
  now = new Date(),
}: {
  readonly appointment: AppointmentView;
  readonly timeZone: string;
  readonly onClose: () => void;
  /** The moment "has this visit started" is judged against. A prop, for tests. */
  readonly now?: Date | undefined;
}) => {
  const [step, setStep] = useState<'choose' | 'visited'>('choose');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [changeStatus, changing] = useChangeStatusMutation();
  const openBooking = useBooking();

  const started = new Date(appointment.startAt).getTime() <= now.getTime();
  const canVisit = canTransition(appointment.status, 'COMPLETED');
  const canNoShow = canTransition(appointment.status, 'NO_SHOW') && started;
  const who = appointment.patient.fullName ?? 'this patient';

  if (step === 'visited') {
    return (
      <VisitForm
        appointmentId={appointment.id}
        today={formatIsoDay(now.toISOString(), timeZone)}
        onCancel={onClose}
        onDone={(followUpOn) => {
          onClose();
          /**
           * A FOLLOW-UP DATE IS A BOOKING TO MAKE: the sheet opens on that day, with the patient
           * and the doctor chosen, and the desk picks the time, which a date does not say.
           */
          if (followUpOn !== undefined && isClinicDay(followUpOn)) {
            openBooking({
              purpose: 'follow-up',
              patientId: appointment.patient.id,
              doctorId: appointment.doctor.id,
              day: followUpOn,
            });
          }
        }}
      />
    );
  }

  const markNoShow = async (): Promise<void> => {
    setProblem(undefined);
    try {
      await changeStatus({ appointmentId: appointment.id, status: 'NO_SHOW' }).unwrap();
      onClose();
    } catch (error) {
      setProblem(errorMessage(error, 'That did not work. Reload and try again.'));
    }
  };

  return (
    <Overlay eyebrow="VISIT OUTCOME" title={`How did ${who}'s visit go?`} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="m-0 text-muted text-sm">
          {appointment.service?.name ?? 'Appointment'} with {appointment.doctor.fullName},{' '}
          {formatLongDate(appointment.startAt, timeZone)} at{' '}
          {formatTime(appointment.startAt, timeZone)}.
        </p>

        <Choice
          icon={<Check size={18} aria-hidden="true" />}
          tone="success"
          title="Mark as visited"
          detail="Upload the prescription, and set a follow-up date if one is needed."
          disabled={!canVisit || changing.isLoading}
          onChoose={() => {
            setStep('visited');
          }}
        />

        <Choice
          icon={<UserX size={18} aria-hidden="true" />}
          tone="danger"
          title="Mark as no show"
          detail={
            started
              ? 'The patient did not come. The visit is closed and stays in their history.'
              : `Available from ${formatTime(appointment.startAt, timeZone)}, when the visit starts.`
          }
          disabled={!canNoShow || changing.isLoading}
          onChoose={() => {
            void markNoShow();
          }}
        />

        {!started && (
          <p className="m-0 flex items-center gap-1.5 text-subtle text-xs">
            <Clock size={12} aria-hidden="true" />A no show can be recorded once the visit has
            started.
          </p>
        )}

        {problem !== undefined && <Alert kind="danger">{problem}</Alert>}
      </div>
    </Overlay>
  );
};

/** One of the two answers, as a large button that says what happens next. */
const Choice = ({
  icon,
  tone,
  title,
  detail,
  disabled,
  onChoose,
}: {
  readonly icon: ReactNode;
  readonly tone: 'success' | 'danger';
  readonly title: string;
  readonly detail: string;
  readonly disabled: boolean;
  readonly onChoose: () => void;
}) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onChoose}
    className="flex w-full items-center gap-3.5 rounded-2xl border border-border-chrome bg-surface p-4 text-left transition-colors hover:border-accent/40 hover:bg-accent-surface/40 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-border-chrome disabled:hover:bg-surface"
  >
    <span
      className={cn(
        'grid size-10 shrink-0 place-items-center rounded-xl',
        tone === 'success' ? 'bg-success-surface text-success' : 'bg-danger-surface text-danger',
      )}
    >
      {icon}
    </span>
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <strong className="font-semibold text-default text-sm">{title}</strong>
      <span className="text-muted text-xs">{detail}</span>
    </span>
    <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-subtle" />
  </button>
);
