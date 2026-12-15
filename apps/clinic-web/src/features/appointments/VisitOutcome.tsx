import { useState } from 'react';
import { CalendarCheck, Check, UserX } from 'lucide-react';
import type { AppointmentView } from '@clinicai/api-client';
import { isClinicDay } from '@clinicai/shared';
import { cn } from '../../components/ui/cn';
import { useToast } from '../../components/ui/Toast';
import { formatIsoDay, formatTime } from '../../lib/clinicTime';
import { errorMessage } from '../../lib/problem';
import { useBooking } from './BookingProvider';
import { useChangeStatusMutation } from './api';
import { VisitForm } from './VisitForm';

/**
 * "Visited", from the row's own button (2026-11-30): the prescription and the follow-up
 * (D-024) in a modal. A follow-up date books itself; the booking sheet opens only when it could
 * not.
 *
 * Not visited is the row's other button, which records a no show without a modal. Neither
 * lives in the appointment drawer, which is for reading.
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
  /** The clinic's today is read from this: a follow-up cannot be set before it. For tests. */
  readonly now?: Date | undefined;
}) => {
  const openBooking = useBooking();

  return (
    <VisitForm
      appointment={appointment}
      today={formatIsoDay(now.toISOString(), timeZone)}
      onCancel={onClose}
      onDone={(followUp) => {
        onClose();
        /**
         * A FOLLOW-UP DATE IS A BOOKING (2026-12-01). The server books the first free time that
         * day with the same doctor and service. Only when it could not, a full day or a service
         * no longer booked, does the sheet open on that day for the desk to choose.
         */
        if (followUp !== undefined && !followUp.booked && isClinicDay(followUp.day)) {
          openBooking({
            purpose: 'follow-up',
            patientId: appointment.patient.id,
            doctorId: appointment.doctor.id,
            day: followUp.day,
          });
        }
      }}
    />
  );
};

/**
 * The row's two outcome buttons (2026-11-30), so recording an outcome is one click from the list.
 *
 * NOT VISITED ASKS ONCE, ON ITSELF. A no show cannot be undone and sits beside "Visited", so the
 * first click turns the button into "Confirm?" and the second records it: no modal, but a slip
 * of the pointer cannot close a visit. Moving away resets it. It waits for the visit's start,
 * because nobody can fail to come to a visit that has not begun.
 */
export const RowOutcome = ({
  appointment,
  timeZone,
  onVisited,
  now = new Date(),
}: {
  readonly appointment: AppointmentView;
  readonly timeZone: string;
  readonly onVisited: () => void;
  readonly now?: Date | undefined;
}) => {
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const [changeStatus, changing] = useChangeStatusMutation();
  const toast = useToast();
  const who = appointment.patient.fullName ?? 'this patient';
  const started = new Date(appointment.startAt).getTime() <= now.getTime();

  const [failedConfirm, setFailedConfirm] = useState(false);

  const confirm = async (): Promise<void> => {
    setFailedConfirm(false);
    try {
      await changeStatus({ appointmentId: appointment.id, status: 'CONFIRMED' }).unwrap();
      toast.success('Appointment confirmed');
    } catch (error) {
      // Said on the button itself and, with the server's reason, in a toast. The row stays as
      // it was, and a second try is one click.
      setFailedConfirm(true);
      toast.error(errorMessage(error, 'The appointment was not confirmed. Try again.'));
    }
  };

  const notVisited = async (): Promise<void> => {
    if (!confirming) {
      setConfirming(true);
      setFailed(false);
      return;
    }
    try {
      await changeStatus({ appointmentId: appointment.id, status: 'NO_SHOW' }).unwrap();
      toast.success('Appointment marked as not visited');
    } catch (error) {
      // Said on the button itself and, with the server's reason, in a toast.
      setFailed(true);
      toast.error(errorMessage(error, 'The visit was not marked. Try again.'));
    } finally {
      setConfirming(false);
    }
  };

  return (
    /*
     * BUTTONS, NOT CHIPS (2026-11-30): white, squared, bordered and shadowed, with colour only
     * on the icon, joined as one control, so they never read as the coloured status pill beside
     * them. Each takes its colour on hover.
     *
     * On a laptop's table (2026-12-15) Confirm takes a row of its own above the other two, so
     * three buttons do not push the table wider than the screen.
     */
    <span className="inline-flex overflow-hidden rounded-lg border max-md:flex max-md:w-full md:max-2xl:inline-grid md:max-2xl:grid-cols-[auto_auto] border-border-chrome bg-surface shadow-control">
      {/*
       * CONFIRM, while a booking still waits for it (2026-11-30): an AI receptionist's booking,
       * or a desk booking made before D-027 confirmed those as they are made. One click, as it
       * loses nothing: the visit still closes as visited or not visited afterwards.
       */}
      {appointment.status === 'SCHEDULED' && (
        <button
          type="button"
          aria-label={`Confirm ${who}'s appointment`}
          disabled={changing.isLoading}
          onClick={(event) => {
            event.stopPropagation();
            void confirm();
          }}
          className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap max-md:h-10 max-md:flex-1 max-md:justify-center max-md:px-2 md:max-2xl:col-span-2 md:max-2xl:justify-center md:max-2xl:border-r-0 md:max-2xl:border-b border-border-chrome border-r px-3 font-semibold text-default text-xs transition-colors hover:bg-accent-surface hover:text-accent disabled:opacity-50"
        >
          <CalendarCheck size={14} aria-hidden="true" className="text-accent" />
          {failedConfirm ? 'Not saved, retry' : 'Confirm'}
        </button>
      )}
      <button
        type="button"
        aria-label={`Mark ${who} as visited`}
        onClick={(event) => {
          event.stopPropagation();
          onVisited();
        }}
        className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap max-md:h-10 max-md:flex-1 max-md:justify-center max-md:px-2 px-3 font-semibold text-default text-xs transition-colors hover:bg-success-surface hover:text-success"
      >
        <Check size={14} strokeWidth={2.5} aria-hidden="true" className="text-success" />
        Visited
      </button>
      <button
        type="button"
        disabled={!started || changing.isLoading}
        aria-label={confirming ? `Confirm that ${who} did not come` : `Mark ${who} as not visited`}
        title={
          started
            ? undefined
            : `Available from ${formatTime(appointment.startAt, timeZone)}, when the visit starts`
        }
        onClick={(event) => {
          event.stopPropagation();
          void notVisited();
        }}
        onBlur={() => {
          setConfirming(false);
        }}
        className={cn(
          'inline-flex h-8 items-center gap-1.5 whitespace-nowrap max-md:h-10 max-md:flex-1 max-md:justify-center max-md:px-2 border-border-chrome border-l px-3 font-semibold text-xs transition-colors disabled:cursor-not-allowed disabled:text-subtle disabled:hover:bg-surface',
          confirming
            ? 'bg-danger text-inverse'
            : 'text-default hover:bg-danger-surface hover:text-danger',
        )}
      >
        <UserX
          size={14}
          aria-hidden="true"
          className={cn(confirming ? 'text-inverse' : 'text-danger', !started && 'opacity-50')}
        />
        {confirming ? 'Confirm?' : failed ? 'Not saved, retry' : 'Not visited'}
      </button>
    </span>
  );
};
