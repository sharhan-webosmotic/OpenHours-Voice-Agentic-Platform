import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import type { AppointmentView } from '@clinicai/api-client';
import {
  APPOINTMENT_NOTES_MAX,
  CONFIRMED_MOVE_DAYS,
  OTHER_REPORTS_MAX,
  confirmedMoveWindow,
  withinConfirmedMoveWindow,
  type EditAppointmentInput,
} from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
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
import { useAvailabilityQuery, useEditMutation } from './api';

type YesNo = '' | 'yes' | 'no';

const YES_NO = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
] as const;

const yesNo = (value: string): YesNo => (value === 'yes' || value === 'no' ? value : '');
const fromAnswer = (value: boolean | null): YesNo => (value === null ? '' : value ? 'yes' : 'no');
const toAnswer = (value: YesNo): boolean | null => (value === '' ? null : value === 'yes');
/** Blank text is "not recorded", as everywhere on the platform (D-013). */
const textOrNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

/**
 * Editing an upcoming appointment (D-046), reached through "Edit or reschedule" in the detail
 * drawer.
 *
 * EVERYTHING STARTS AS BOOKED, and only what the receptionist changes is sent. Saving with
 * nothing changed says so rather than writing a no-op, and a plain edit of the note never
 * touches the time.
 *
 * THE TIME IS OPTIONAL. Left alone, the appointment keeps its time. A new doctor or service
 * needs a time chosen from that doctor's and service's free times, because the current time may
 * not exist for them. Any move goes through the reschedule rules on the server, so the old time
 * is still offered (the appointment does not block itself), and a CONFIRMED appointment moves
 * only within its window (D-036): the days outside it offer no times and say why.
 *
 * A MOVE MAKES A NEW APPOINTMENT and cancels this one, in one transaction, so the patient's
 * history keeps both rows. The edited note and answers go to the new one.
 *
 * THE SERVICE CAN CHANGE (client feedback, 2026-12-11), for a phone booking on the wrong
 * consultation. The choice is the chosen doctor's own bookable services, the same list booking
 * offers, and the booked service stays choosable even if it is no longer offered.
 */
export const EditAppointmentForm = ({
  appointment,
  timeZone,
  onClose,
  onMoved,
}: {
  readonly appointment: AppointmentView;
  readonly timeZone: string;
  readonly onClose: () => void;
  /** Called with the new appointment's id when the edit moved it. */
  readonly onMoved?: ((appointmentId: string) => void) | undefined;
}) => {
  const [edit, saving] = useEditMutation();
  const { data: clinic } = useClinic();
  const toast = useToast();

  const bookedDoctorId = appointment.doctor.id;
  const bookedServiceId = appointment.service?.id ?? '';
  const [doctorId, setDoctorId] = useState(bookedDoctorId);
  const [serviceId, setServiceId] = useState(bookedServiceId);

  const doctors = clinic?.doctors ?? [];
  const doctorOptions = [
    // The booked doctor stays choosable even if no longer active, so nothing changes by itself.
    ...(doctors.some(({ id, active }) => id === bookedDoctorId && active)
      ? []
      : [{ value: bookedDoctorId, label: appointment.doctor.fullName }]),
    ...doctors
      .filter((doctor) => doctor.active)
      .map((doctor) => ({ value: doctor.id, label: doctor.fullName })),
  ];
  const doctor = doctors.find((candidate) => candidate.id === doctorId);
  const offered = bookableServicesFor(clinic?.services ?? [], doctor);
  const serviceOptions = [
    ...(appointment.service === null ||
    doctorId !== bookedDoctorId ||
    offered.some(({ id }) => id === bookedServiceId)
      ? []
      : [{ value: appointment.service.id, label: appointment.service.name }]),
    ...offered.map((service) => ({ value: service.id, label: service.name })),
  ];

  const [date, setDate] = useState(() => clinicDay(appointment.startAt, timeZone));
  const moveWindow =
    appointment.status === 'CONFIRMED'
      ? confirmedMoveWindow(
          new Date(appointment.confirmedStartAt ?? appointment.startAt),
          timeZone,
          new Date(),
        )
      : undefined;
  const outsideWindow =
    moveWindow !== undefined && (date < moveWindow.firstDay || date > moveWindow.lastDay);
  const [startAt, setStartAt] = useState('');
  const [reason, setReason] = useState('');

  const [bloodReport, setBloodReport] = useState(() => fromAnswer(appointment.bloodReport));
  const [angiography, setAngiography] = useState(() => fromAnswer(appointment.angiography));
  const [otherReports, setOtherReports] = useState(appointment.otherReports ?? '');
  const [notes, setNotes] = useState(appointment.notes ?? '');
  const [problem, setProblem] = useState<string | undefined>(undefined);

  const changesDoctorOrService = doctorId !== bookedDoctorId || serviceId !== bookedServiceId;

  useEffect(() => {
    // A new day, doctor or service of another length means the chosen time may no longer exist.
    setStartAt('');
  }, [date, doctorId, serviceId]);

  const availability = useAvailabilityQuery(
    { doctorId, serviceId, date },
    { skip: serviceId === '' || date === '' || outsideWindow },
  );

  /** The day's free times, without any outside the days a confirmed appointment may move to. */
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

  /** What differs from the appointment as booked. Nothing else is sent. */
  const changes = (): EditAppointmentInput | undefined => {
    const moves = startAt !== '' || changesDoctorOrService;
    const input = {
      ...(startAt === '' ? {} : { startAt }),
      ...(doctorId === bookedDoctorId ? {} : { doctorId }),
      ...(serviceId === bookedServiceId ? {} : { serviceId }),
      ...(textOrNull(notes) === appointment.notes ? {} : { notes: textOrNull(notes) }),
      ...(textOrNull(otherReports) === appointment.otherReports
        ? {}
        : { otherReports: textOrNull(otherReports) }),
      ...(toAnswer(bloodReport) === appointment.bloodReport
        ? {}
        : { bloodReport: toAnswer(bloodReport) }),
      ...(toAnswer(angiography) === appointment.angiography
        ? {}
        : { angiography: toAnswer(angiography) }),
    };

    if (Object.keys(input).length === 0) {
      return undefined;
    }

    return moves ? { ...input, reason: textOrNull(reason) } : input;
  };

  const submit = async (): Promise<void> => {
    if (changesDoctorOrService && startAt === '') {
      setProblem('Choose a time for the new doctor or service.');
      return;
    }

    const input = changes();

    if (input === undefined) {
      setProblem('Nothing has been changed.');
      return;
    }

    setProblem(undefined);

    try {
      const result = await edit({ appointmentId: appointment.id, input }).unwrap();

      toast.success(result.moved ? 'Appointment rescheduled' : 'Appointment updated');
      if (result.moved) {
        onMoved?.(result.appointmentId);
      }
      onClose();
    } catch (error) {
      toast.error(errorMessage(error, 'The appointment was not changed.'));
      refreshTimes();
    }
  };

  return (
    <Overlay
      eyebrow="APPOINTMENT"
      title="Edit appointment"
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" onClick={onClose} disabled={saving.isLoading}>
            Cancel
          </Button>
          <Button
            loading={saving.isLoading}
            onClick={() => {
              void submit();
            }}
          >
            Save changes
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

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {doctorOptions.length > 1 && (
            <SelectField
              label="Doctor"
              value={doctorId}
              onChange={(value) => {
                setDoctorId(value);
                const next = doctors.find((candidate) => candidate.id === value);
                // Keep the service when the new doctor offers it too; otherwise ask again.
                if (
                  !bookableServicesFor(clinic?.services ?? [], next).some(
                    ({ id }) => id === serviceId,
                  )
                ) {
                  setServiceId(value === bookedDoctorId ? bookedServiceId : '');
                }
              }}
              options={doctorOptions}
            />
          )}

          {serviceOptions.length > 0 && (
            <SelectField
              label="Service"
              value={serviceId}
              placeholder={serviceId === '' ? 'Choose a service' : undefined}
              onChange={setServiceId}
              options={serviceOptions}
            />
          )}
        </div>

        {serviceId === '' ? (
          <Alert kind="warning">
            {serviceOptions.length === 0
              ? 'This doctor has no service to book, so no times can be offered.'
              : 'Choose a service to see the free times.'}
          </Alert>
        ) : (
          <>
            <DateInput
              label="New date"
              value={date}
              today={clinicToday(timeZone)}
              min={clinicToday(timeZone)}
              clearable={false}
              onChange={setDate}
            />

            {moveWindow !== undefined && (
              <p className="m-0 text-muted text-sm">
                This appointment is confirmed, so it can move to any day up to{' '}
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
              <p className="m-0 text-muted text-xs">
                {changesDoctorOrService
                  ? 'Choose a time for the new doctor or service.'
                  : 'Optional. Leave it to keep the current time.'}
              </p>

              {availability.isFetching && <Loading label="Loading the free times" />}

              {outsideWindow && moveWindow !== undefined && (
                <Alert kind="warning">
                  Choose a day up to {formatLongDay(moveWindow.lastDay)}. A confirmed appointment
                  cannot move further out.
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
                        setStartAt(startAt === slot.startAt ? '' : slot.startAt);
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

            {(startAt !== '' || changesDoctorOrService) && (
              <TextAreaField
                label="Reason for the move"
                hint="Optional, and kept on the cancelled row so the history explains itself."
                rows={2}
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                }}
              />
            )}
          </>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField
            label="Bringing a blood report"
            placeholder="Not asked"
            options={YES_NO}
            value={bloodReport}
            onChange={(value) => {
              setBloodReport(yesNo(value));
            }}
          />
          <SelectField
            label="Had an angiography"
            placeholder="Not asked"
            options={YES_NO}
            value={angiography}
            onChange={(value) => {
              setAngiography(yesNo(value));
            }}
          />
        </div>
        <Field
          label="Other reports (optional)"
          hint="Their names, such as an ECG or an echo report."
          maxLength={OTHER_REPORTS_MAX}
          value={otherReports}
          onChange={(event) => {
            setOtherReports(event.target.value);
          }}
        />
        <TextAreaField
          label="Notes (optional)"
          rows={2}
          maxLength={APPOINTMENT_NOTES_MAX}
          value={notes}
          onChange={(event) => {
            setNotes(event.target.value);
          }}
        />

        {problem !== undefined && <Alert kind="danger">{problem}</Alert>}
      </div>
    </Overlay>
  );
};
