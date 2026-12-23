import { useState } from 'react';
import type { AppointmentView } from '@clinicai/api-client';
import {
  APPOINTMENT_NOTES_MAX,
  CORRECTION_REASON_MAX,
  OTHER_REPORTS_MAX,
  holdsSlot,
  isClinicDay,
  zonedTimeToUtc,
  type CorrectAppointmentInput,
} from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { Overlay } from '../../components/ui/Overlay';
import { SelectField, TextAreaField } from '../../components/ui/Input';
import { TimePicker } from '../../components/ui/TimePicker';
import { DateInput } from '../../components/ui/Toolbar';
import { errorMessage } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import { clinicDay, clinicToday } from '../../lib/clinicTime';
import { useClinic } from '../clinic/api';
import { PatientPicker } from '../patients/PatientPicker';
import { usePatientQuery } from '../patients/api';
import { useCorrectMutation } from './api';

type YesNo = '' | 'yes' | 'no';

const YES_NO = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
] as const;

const yesNo = (value: string): YesNo => (value === 'yes' || value === 'no' ? value : '');
const fromAnswer = (value: boolean | null): YesNo => (value === null ? '' : value ? 'yes' : 'no');
const toAnswer = (value: YesNo): boolean | null => (value === '' ? null : value === 'yes');
const textOrNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

/** `09:30`, the clinic's 24-hour time of an instant, as the time picker holds it. */
const clinicTime24 = (instant: string, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(new Date(instant));

/**
 * The owner correcting an appointment after the fact (D-046, amended 2026-12-23).
 *
 * A COMPLETED OR NOT-VISITED VISIT is corrected in place: when it really was, with which doctor,
 * for which service, its answers and note, and its patient. Any date and time may be entered,
 * because a visit that happened has no free time to find, and the bill is not touched.
 *
 * AN UPCOMING APPOINTMENT only has its patient (and details) corrected here: its time, doctor and
 * service move through Edit, which keeps the slot rules.
 *
 * A NEW PATIENT IS CONFIRMED BY NAME before saving, because it moves the visit's prescription and
 * follow-ups too, from one person's record to another's.
 *
 * The reason is required, kept on the appointment, and is not the place for patient details.
 */
export const CorrectionForm = ({
  appointment,
  timeZone,
  onClose,
}: {
  readonly appointment: AppointmentView;
  readonly timeZone: string;
  readonly onClose: () => void;
}) => {
  const [correct, saving] = useCorrectMutation();
  const { data: clinic } = useClinic();
  const toast = useToast();

  const upcoming = holdsSlot(appointment.status);
  const bookedServiceId = appointment.service?.id ?? '';

  const [patientId, setPatientId] = useState(appointment.patient.id);
  const { data: chosenPatient } = usePatientQuery(patientId, {
    skip: patientId === appointment.patient.id,
  });
  const [doctorId, setDoctorId] = useState(appointment.doctor.id);
  const [serviceId, setServiceId] = useState(bookedServiceId);
  const [date, setDate] = useState(() => clinicDay(appointment.startAt, timeZone));
  const [time, setTime] = useState(() => clinicTime24(appointment.startAt, timeZone));
  const [bloodReport, setBloodReport] = useState(() => fromAnswer(appointment.bloodReport));
  const [angiography, setAngiography] = useState(() => fromAnswer(appointment.angiography));
  const [otherReports, setOtherReports] = useState(appointment.otherReports ?? '');
  const [notes, setNotes] = useState(appointment.notes ?? '');
  const [reason, setReason] = useState('');
  const [confirmedMove, setConfirmedMove] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  // A past visit may name a doctor who has since left: every doctor of the clinic is offered.
  const doctorOptions = (clinic?.doctors ?? []).map((doctor) => ({
    value: doctor.id,
    label: doctor.active ? doctor.fullName : `${doctor.fullName} (inactive)`,
  }));
  const serviceOptions = (clinic?.services ?? []).map((service) => ({
    value: service.id,
    label: service.name,
  }));

  const newPatient = patientId !== appointment.patient.id;

  /** When the visit was, from the date and time fields, or undefined if either is not set. */
  const chosenStart = (): string | undefined => {
    const match = /^(\d{2}):(\d{2})$/.exec(time);
    return match === null || !isClinicDay(date)
      ? undefined
      : zonedTimeToUtc(date, Number(match[1]) * 60 + Number(match[2]), timeZone).toISOString();
  };

  /** What differs from the appointment as it is. Nothing else is sent. */
  const changes = (): Omit<CorrectAppointmentInput, 'reason'> => {
    const startAt = upcoming ? undefined : chosenStart();
    return {
      ...(newPatient ? { patientId } : {}),
      ...(startAt === undefined || startAt === appointment.startAt ? {} : { startAt }),
      ...(upcoming || doctorId === appointment.doctor.id ? {} : { doctorId }),
      ...(upcoming || serviceId === bookedServiceId || serviceId === '' ? {} : { serviceId }),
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
  };

  const submit = async (): Promise<void> => {
    const input = changes();

    if (Object.keys(input).length === 0) {
      setProblem('Nothing has been changed.');
      return;
    }
    if (reason.trim().length < 3) {
      setProblem('Give a short reason for the correction.');
      return;
    }
    if (newPatient && !confirmedMove) {
      setProblem('Confirm that this visit and its records move to the other patient.');
      return;
    }

    setProblem(undefined);

    try {
      await correct({
        appointmentId: appointment.id,
        input: { ...input, reason: reason.trim() },
      }).unwrap();
      toast.success('Appointment corrected');
      onClose();
    } catch (error) {
      toast.error(errorMessage(error, 'The appointment was not corrected.'));
    }
  };

  return (
    <Overlay
      eyebrow="OWNER CORRECTION"
      title={upcoming ? 'Correct appointment' : 'Correct this visit'}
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
            Save correction
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="m-0 text-muted text-sm">
          {upcoming
            ? 'Correct who this appointment is for and its details. To move it to another time, doctor or service, use Edit.'
            : 'Correct the record of this visit. Its bill is not changed here.'}{' '}
          The old values are kept in the Activity log.
        </p>

        <div className="flex flex-col gap-1.5">
          <span className="font-semibold text-default text-sm">Patient</span>
          <PatientPicker
            selected={
              newPatient
                ? chosenPatient
                : {
                    id: appointment.patient.id,
                    fullName: appointment.patient.fullName ?? 'Name hidden',
                    phone: appointment.patient.phone ?? '',
                  }
            }
            onChange={(next) => {
              setPatientId(next);
              setConfirmedMove(false);
            }}
          />
        </div>

        {newPatient && (
          <Alert kind="warning">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={confirmedMove}
                onChange={(event) => {
                  setConfirmedMove(event.target.checked);
                }}
              />
              <span>
                Move this appointment, its prescription and follow-ups from{' '}
                <strong>{appointment.patient.fullName ?? 'this patient'}</strong> to{' '}
                <strong>{chosenPatient?.fullName ?? 'the chosen patient'}</strong>.
              </span>
            </label>
          </Alert>
        )}

        {!upcoming && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {doctorOptions.length > 0 && (
                <SelectField
                  label="Doctor"
                  value={doctorId}
                  onChange={setDoctorId}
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
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <DateInput
                label="Visit date"
                value={date}
                today={clinicToday(timeZone)}
                clearable={false}
                onChange={setDate}
              />
              <TimePicker label="Visit time" value={time} timeZone={timeZone} onChange={setTime} />
            </div>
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
        <TextAreaField
          label="Reason for the correction"
          hint="Required. Say what was wrong, without patient details, for example: booked under the wrong name."
          rows={2}
          maxLength={CORRECTION_REASON_MAX}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />

        {problem !== undefined && <Alert kind="danger">{problem}</Alert>}
      </div>
    </Overlay>
  );
};
