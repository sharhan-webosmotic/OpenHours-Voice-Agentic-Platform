import { useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { doctorSchema, type DoctorInput } from '@clinicai/shared';
import type { ClinicDetailView, DoctorView, ServiceView } from '@clinicai/api-client';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { Field } from '../../../components/ui/Field';
import { MultiSelect } from '../../../components/ui/MultiSelect';
import { Overlay } from '../../../components/ui/Overlay';
import { useToast } from '../../../components/ui/Toast';
import { applyServerErrors } from '../useClinics';
import { useClinicHoursFor } from '../useClinicHoursFor';
import { useCreateDoctorMutation, useUpdateDoctorMutation } from '../../../lib/clinicDashboardApi';

/**
 * Add or edit a doctor.
 *
 * NO GAP FIELD (2026-12-04). The gap after each appointment is not asked: a new doctor has
 * none, and an edit keeps the doctor's own, so an existing gap is never reset from here.
 *
 * SERVICES ON ADD ONLY (2026-12-04). A new doctor's services are chosen here, every bookable
 * service to start with, and saved with the doctor in one request. Choosing every service
 * sends nothing, which is "every service", so services added later reach the doctor too. An
 * existing doctor's services are changed in the Bookable services panel beside their week.
 *
 * A NEW DOCTOR STARTS WITH THE CLINIC'S HOURS (2026-12-31), as in the guided setup. When they
 * cannot be given, the message says so, because the doctor cannot be booked until they are set.
 */
export const DoctorForm = ({
  clinicId,
  doctor,
  services,
  clinicHours,
  onClose,
  onSaved,
}: {
  readonly clinicId: string;
  readonly doctor?: DoctorView;
  readonly services: readonly ServiceView[];
  readonly clinicHours: ClinicDetailView['hours'];
  readonly onClose: () => void;
  readonly onSaved: (doctorId: string) => void;
}) => {
  const bookable = services.filter((service) => service.active && service.bookable);
  const [serviceIds, setServiceIds] = useState<readonly string[]>(() =>
    bookable.map((service) => service.id),
  );
  const [formError, setFormError] = useState<string>();
  const servicesId = useId();
  const choosesServices = doctor === undefined && bookable.length > 0;
  const [create] = useCreateDoctorMutation();
  const [update] = useUpdateDoctorMutation();
  const hours = useClinicHoursFor(clinicId, clinicHours);
  const toast = useToast();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<DoctorInput>({
    defaultValues: {
      fullName: doctor?.fullName ?? '',
      specialty: doctor?.specialty ?? '',
      bufferMinutes: doctor?.bufferMinutes ?? 0,
      // Not asked here (2026-12-04): Deactivate and Activate beside Edit doctor change it.
      active: doctor?.active ?? true,
    },
  });

  const submit = handleSubmit(async (values) => {
    setFormError(undefined);
    if (choosesServices && serviceIds.length === 0) {
      setFormError('Choose at least one service the doctor can be booked for.');
      return;
    }
    const everyService = serviceIds.length === bookable.length;
    const parsed = doctorSchema.safeParse({
      ...values,
      ...(choosesServices && !everyService ? { serviceIds: [...serviceIds] } : {}),
    });
    if (!parsed.success) {
      for (const {
        path: [field],
        message,
      } of parsed.error.issues) {
        if (field === 'fullName' || field === 'specialty') {
          setError(field, { message });
        }
      }
      return;
    }

    try {
      if (doctor === undefined) {
        const created = await create({ clinicId, input: parsed.data }).unwrap();
        const given =
          hours.known &&
          (await hours.give(created.doctorId).then(
            () => true,
            () => false,
          ));
        if (given) {
          toast.success("Doctor added, with the clinic's opening hours");
        } else {
          toast.error(
            'Doctor added without working hours. Set them, or nobody can book this doctor.',
          );
        }
        onSaved(created.doctorId);
      } else {
        await update({ clinicId, doctorId: doctor.id, input: parsed.data }).unwrap();
        toast.success('Doctor updated');
        onSaved(doctor.id);
      }
    } catch (error) {
      const message = applyServerErrors(error, setError, 'The doctor could not be saved.');
      if (message !== undefined) toast.error(message);
    }
  });

  return (
    <Overlay
      title={doctor === undefined ? 'Add doctor' : 'Edit doctor'}
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button loading={isSubmitting} onClick={() => void submit()}>
            Save doctor
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {formError !== undefined && <Alert kind="danger">{formError}</Alert>}
        <Field
          label="Doctor name"
          maxLength={200}
          error={errors.fullName?.message}
          {...register('fullName', { required: 'Enter the doctor’s name.' })}
        />
        <Field
          label="Specialty"
          maxLength={200}
          error={errors.specialty?.message}
          {...register('specialty')}
        />
        {choosesServices && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={servicesId} className="font-semibold text-default text-xs">
              Services
            </label>
            <MultiSelect
              id={servicesId}
              describedBy={`${servicesId}-hint`}
              values={serviceIds}
              onChange={setServiceIds}
              allLabel="All services"
              placeholder="No service chosen"
              options={bookable.map((service) => ({ value: service.id, label: service.name }))}
            />
            <small id={`${servicesId}-hint`} className="text-muted text-xs">
              What the doctor can be booked for. All services includes ones added later.
            </small>
          </div>
        )}
      </form>
    </Overlay>
  );
};
