import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import type { AppointmentView } from '@clinicai/api-client';
import {
  CONFIRMED_MOVE_DAYS,
  confirmedMoveWindow,
  withinConfirmedMoveWindow,
} from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Overlay } from '../../components/ui/Overlay';
import { Loading } from '../../components/ui/Loading';
import { SelectField, TextAreaField } from '../../components/ui/Input';
import { DateInput } from '../../components/ui/Toolbar';
import { cn } from '../../components/ui/cn';
import { errorMessage } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import {
  clinicDay,
  clinicToday,
  formatDateTime,
  formatLongDay,
  formatTime,
} from '../../lib/clinicTime';
import { useClinic } from '../clinic/api';
import { bookableServicesFor } from '../clinic/bookableServices';
import { useAvailabilityQuery, useRescheduleMutation } from './api';

/**
 * Moving an appointment to another time.
 *
 * The prototype reaches this through "Edit or reschedule" in the detail drawer, which
 * reopens the booking wizard with the appointment's values. This is that wizard reduced to
 * the time and the service. The patient and the doctor are the same appointment.
 *
 * THE SERVICE CAN CHANGE (client feedback, 2026-12-11). A phone booking can be on the wrong
 * consultation, for instance a follow-up booked before the earlier visit was marked done, and
 * reception fixes it when they call to confirm. It starts on the booked service, so a
 * receptionist who only means to move the time changes nothing else. The choice is the doctor's
 * own bookable services, the same list booking offers, and the times follow the chosen one.
 *
 * THE OLD TIME IS STILL OFFERED, and that is not a bug. The server excludes the appointment
 * being moved from its own availability check, so 09:00 to 09:15 is a legitimate reschedule;
 * without the exclusion the appointment would block its own new time and the clinic would be
 * told the slot was taken by itself.
 *
 * A CONFIRMED APPOINTMENT MOVES WITHIN A WINDOW (D-036): to a later time, up to the seventh day
 * after the day it was confirmed for. The days outside it offer no times and say why, and the
 * API refuses them whatever this form shows.
 *
 * A RESCHEDULE MAKES A NEW APPOINTMENT and cancels this one, which the API does in one
 * transaction and the wording here reflects: the patient's history keeps both rows.
 */

export const RescheduleForm = ({
  appointment,
  timeZone,
  onClose,
  onMoved,
}: {
  readonly appointment: AppointmentView;
  readonly timeZone: string;
  readonly onClose: () => void;
  readonly onMoved?: ((appointmentId: string) => void) | undefined;
}) => {
  const [reschedule, moving] = useRescheduleMutation();
  const { data: clinic } = useClinic();

  const bookedServiceId = appointment.service?.id ?? '';
  const [serviceId, setServiceId] = useState(bookedServiceId);
  const doctor = clinic?.doctors.find((candidate) => candidate.id === appointment.doctor.id);
  const offered = bookableServicesFor(clinic?.services ?? [], doctor);
  // The booked service stays choosable even if it is no longer offered, so nothing changes by itself.
  const serviceOptions = [
    ...(appointment.service === null || offered.some(({ id }) => id === bookedServiceId)
      ? []
      : [{ value: appointment.service.id, label: appointment.service.name }]),
    ...offered.map((service) => ({ value: service.id, label: service.name })),
  ];

  const [date, setDate] = useState(() => clinicDay(appointment.startAt, timeZone));
  const moveWindow =
    appointment.status === 'CONFIRMED'
      ? confirmedMoveWindow(new Date(appointment.confirmedStartAt ?? appointment.startAt), timeZone)
      : undefined;
  const windowStartDay =
    moveWindow === undefined ? undefined : clinicDay(moveWindow.from.toISOString(), timeZone);
  const outsideWindow =
    moveWindow !== undefined &&
    windowStartDay !== undefined &&
    (date < windowStartDay || date > moveWindow.lastDay);
  const [startAt, setStartAt] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const toast = useToast();

  useEffect(() => {
    // A new day, or a service of another length, means the chosen time may no longer exist.
    setStartAt('');
  }, [date, serviceId]);

  const availability = useAvailabilityQuery(
    { doctorId: appointment.doctor.id, serviceId, date },
    { skip: serviceId === '' || date === '' || outsideWindow },
  );

  /** The day's free times, without any earlier than a confirmed appointment may move to. */
  const slots = (availability.data?.slots ?? []).filter(
    (slot) =>
      moveWindow === undefined ||
      withinConfirmedMoveWindow(moveWindow, new Date(slot.startAt), timeZone),
  );

  /** Re-reads the slot list, but only if it was ever read. `refetch` throws otherwise. */
  const refreshTimes = (): void => {
    if (!availability.isUninitialized) {
      void availability.refetch();
    }
  };

  const submit = async (): Promise<void> => {
    if (startAt === '') {
      setProblem('Choose a new time.');
      return;
    }

    setProblem(undefined);

    try {
      const result = await reschedule({
        appointmentId: appointment.id,
        input: {
          startAt,
          reason: reason.trim() === '' ? null : reason.trim(),
          // Sent only when changed, so a plain move keeps the service exactly as booked.
          ...(serviceId === bookedServiceId ? {} : { serviceId }),
        },
      }).unwrap();

      toast.success('Appointment rescheduled');
      onMoved?.(result.appointmentId);
      onClose();
    } catch (error) {
      toast.error(errorMessage(error, 'The appointment was not moved.'));
      refreshTimes();
    }
  };

  return (
    <Overlay
      eyebrow="EDIT APPOINTMENT"
      title="Reschedule appointment"
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" onClick={onClose} disabled={moving.isLoading}>
            Cancel
          </Button>
          <Button
            loading={moving.isLoading}
            onClick={() => {
              void submit();
            }}
          >
            Move appointment
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3 rounded-2xl bg-surface-muted p-4">
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface text-accent shadow-control"
          >
            <CalendarClock size={17} />
          </span>
          <p className="m-0 text-muted text-sm">
            Currently{' '}
            <strong className="font-semibold text-default">
              {formatDateTime(appointment.startAt, timeZone)}
            </strong>{' '}
            with {appointment.doctor.fullName}.
          </p>
        </div>

        {serviceOptions.length > 0 && (
          <SelectField
            label="Service"
            value={serviceId}
            placeholder={serviceId === '' ? 'Choose a service' : undefined}
            onChange={setServiceId}
            options={serviceOptions}
          />
        )}

        {serviceId === '' ? (
          <Alert kind="warning">
            {serviceOptions.length === 0
              ? 'This appointment has no service recorded, so no times can be offered for it.'
              : 'Choose a service to see the free times.'}
          </Alert>
        ) : (
          <>
            <DateInput
              label="New date"
              value={date}
              today={clinicToday(timeZone)}
              min={
                windowStartDay !== undefined && windowStartDay > clinicToday(timeZone)
                  ? windowStartDay
                  : clinicToday(timeZone)
              }
              clearable={false}
              onChange={setDate}
            />

            {moveWindow !== undefined && (
              <p className="m-0 text-muted text-sm">
                This appointment is confirmed, so it can move to a later time, up to{' '}
                <strong className="font-semibold text-default">
                  {formatLongDay(moveWindow.lastDay)}
                </strong>
                , {String(CONFIRMED_MOVE_DAYS)} days after its confirmed date.
              </p>
            )}

            <div className="flex flex-col gap-2">
              <span className="font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]">
                Available times
              </span>

              {availability.isFetching && <Loading label="Loading the free times" />}

              {outsideWindow && moveWindow !== undefined && (
                <Alert kind="warning">
                  Choose a day up to {formatLongDay(moveWindow.lastDay)}. A confirmed appointment
                  cannot move earlier or further out.
                </Alert>
              )}

              {!outsideWindow && availability.data !== undefined && slots.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {slots.map((slot) => (
                    <button
                      key={slot.startAt}
                      type="button"
                      aria-pressed={startAt === slot.startAt}
                      onClick={() => {
                        setStartAt(slot.startAt);
                      }}
                      className={cn(
                        'h-9 min-w-[74px] rounded-full border px-3.5 font-semibold text-[0.8125rem] tabular-nums transition-colors',
                        startAt === slot.startAt
                          ? 'border-accent bg-accent text-inverse shadow-accent'
                          : 'border-border-chrome bg-surface text-default hover:border-accent hover:text-accent',
                      )}
                    >
                      {formatTime(slot.startAt, timeZone)}
                    </button>
                  ))}
                </div>
              )}

              {!outsideWindow && availability.data !== undefined && slots.length === 0 && (
                <Alert kind="warning">No times are available that day.</Alert>
              )}
            </div>

            <TextAreaField
              label="Reason"
              hint="Optional, and kept on the cancelled row so the history explains itself."
              rows={2}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
          </>
        )}

        {problem !== undefined && <Alert kind="danger">{problem}</Alert>}
      </div>
    </Overlay>
  );
};
