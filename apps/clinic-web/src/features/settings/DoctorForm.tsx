import { useForm } from 'react-hook-form';
import { doctorSchema, type DoctorInput } from '@clinicai/shared';
import type { DoctorView } from '@clinicai/api-client';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { Overlay } from '../../components/ui/Overlay';
import { useToast } from '../../components/ui/Toast';
import { applyServerErrors } from '../../lib/problem';
import { useCreateDoctorMutation, useUpdateDoctorMutation } from '../clinic/api';

export const DoctorForm = ({
  organisationId,
  doctor,
  onClose,
  onSaved,
}: {
  readonly organisationId: string;
  readonly doctor?: DoctorView;
  readonly onClose: () => void;
  readonly onSaved: (doctorId: string) => void;
}) => {
  const [create] = useCreateDoctorMutation();
  const [update] = useUpdateDoctorMutation();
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
    const parsed = doctorSchema.safeParse(values);
    if (!parsed.success) {
      for (const {
        path: [field],
        message,
      } of parsed.error.issues) {
        if (field === 'fullName' || field === 'specialty' || field === 'bufferMinutes') {
          setError(field, { message });
        }
      }
      return;
    }

    try {
      if (doctor === undefined) {
        const created = await create({ organisationId, input: parsed.data }).unwrap();
        toast.success('Doctor added');
        onSaved(created.doctorId);
      } else {
        await update({ organisationId, doctorId: doctor.id, input: parsed.data }).unwrap();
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
        <Field
          label="Gap after each appointment (minutes)"
          type="number"
          min={0}
          max={120}
          error={errors.bufferMinutes?.message}
          {...register('bufferMinutes', { valueAsNumber: true })}
        />
      </form>
    </Overlay>
  );
};
