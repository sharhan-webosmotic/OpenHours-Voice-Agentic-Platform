import { useState } from 'react';
import type { ClinicDetailView, DoctorView } from '@clinicai/api-client';
import { Button } from '../../../components/ui/Button';
import { Field } from '../../../components/ui/Field';
import { useDoctorHoursQuery } from '../../../lib/clinicDashboardApi';
import { DoctorForm } from '../dashboard/DoctorForm';
import { SavedLine } from './SavedLine';
import { useClinicHoursFor } from '../useClinicHoursFor';
import type { useDoctorLine } from './useDoctorLine';
import { hoursText } from './weekRows';

/** When a doctor works, or that they cannot be booked because nobody has said. */
const WorkingHours = ({
  clinic,
  doctorId,
}: {
  readonly clinic: ClinicDetailView;
  readonly doctorId: string;
}) => {
  const { data } = useDoctorHoursQuery({ clinicId: clinic.organisation.id, doctorId });
  const hours = useClinicHoursFor(clinic.organisation.id, clinic.hours);

  if (data === undefined) {
    return null;
  }
  const text = hoursText(data.days);
  if (text !== '') {
    return <span className="text-muted text-xs">{text}</span>;
  }
  return (
    <span className="flex flex-wrap items-center gap-x-3 font-semibold text-warning text-xs">
      No working hours, so callers are not offered this doctor.
      {hours.known && (
        <button
          type="button"
          disabled={hours.busy}
          onClick={() => void hours.give(doctorId).catch(() => undefined)}
          className="min-h-8 touch:min-h-10 font-semibold text-accent-strong underline"
        >
          Use the clinic&apos;s hours
        </button>
      )}
    </span>
  );
};

export const DoctorLines = ({
  clinic,
  line,
}: {
  readonly clinic: ClinicDetailView;
  readonly line: ReturnType<typeof useDoctorLine>;
}) => {
  const [editing, setEditing] = useState<DoctorView>();
  const doctors = clinic.doctors.filter(({ active }) => active);
  const close = (): void => {
    setEditing(undefined);
  };

  return (
    <section aria-label="Doctors" className="flex flex-col gap-3">
      <h3 className="m-0 font-semibold text-default text-sm">Doctors</h3>
      {doctors.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {doctors.map((doctor) => (
            <SavedLine
              key={doctor.id}
              name={doctor.fullName}
              detail={doctor.specialty ?? 'No specialty'}
              onEdit={() => {
                setEditing(doctor);
              }}
            >
              <WorkingHours clinic={clinic} doctorId={doctor.id} />
            </SavedLine>
          ))}
        </ul>
      )}
      <form
        noValidate
        className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        onSubmit={(event) => {
          event.preventDefault();
          void line.add();
        }}
      >
        <Field
          label="Doctor's name"
          maxLength={200}
          value={line.draft.fullName}
          onChange={(event) => {
            line.change({ fullName: event.target.value });
          }}
        />
        <Field
          label="Specialty"
          maxLength={200}
          value={line.draft.specialty}
          onChange={(event) => {
            line.change({ specialty: event.target.value });
          }}
        />
        <Button type="submit" kind="secondary" loading={line.busy}>
          Add doctor
        </Button>
      </form>
      {line.problem !== undefined && (
        <p role="alert" className="m-0 text-danger text-xs">
          {line.problem}
        </p>
      )}
      {editing !== undefined && (
        <DoctorForm
          clinicId={clinic.organisation.id}
          doctor={editing}
          services={clinic.services}
          clinicHours={clinic.hours}
          onClose={close}
          onSaved={close}
        />
      )}
    </section>
  );
};
