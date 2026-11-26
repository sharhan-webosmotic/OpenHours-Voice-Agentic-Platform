import { useState, type ReactNode } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Mars, Venus } from 'lucide-react';
import { patientSchema, type PatientInput, type PatientSex } from '@clinicai/shared';
import type { PatientDetail } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { TextAreaField } from '../../components/ui/Input';
import { Overlay } from '../../components/ui/Overlay';
import { cn } from '../../components/ui/cn';
import { zodResolver } from '../../lib/zodResolver';
import { applyServerErrors } from '../../lib/problem';
import { useCreatePatientMutation, useUpdatePatientMutation } from './api';

/**
 * Add and edit a patient, as the prototype's modal has it.
 *
 * ONE FORM FOR BOTH, because they are the same four fields and the prototype draws them
 * identically, with only the heading and the button differing. Two components would be two
 * places to forget the phone normalisation.
 *
 * VALIDATED AGAINST THE SHARED SCHEMA, which is the same object the API parses with, so the
 * rules cannot disagree: `+91` is applied by `patientSchema`'s own transform rather than by
 * anything here, and a blank optional field becomes null in the client exactly as it does on
 * the server.
 */

/** A titled group of fields, so a long form reads as three short ones. */
const FormSection = ({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) => (
  <section className="flex flex-col gap-4">
    <h3 className="m-0 font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.8px]">
      {title}
    </h3>
    {children}
  </section>
);

const SEX_OPTIONS: readonly { readonly value: PatientSex | null; readonly label: string }[] = [
  { value: null, label: 'Not recorded' },
  { value: 'FEMALE', label: 'Female' },
  { value: 'MALE', label: 'Male' },
];

export const PatientForm = ({
  patient,
  onClose,
  onSaved,
}: {
  /** Absent for a new patient. */
  readonly patient?: PatientDetail | undefined;
  readonly onClose: () => void;
  readonly onSaved?: ((patientId: string) => void) | undefined;
}) => {
  const [createPatient, creating] = useCreatePatientMutation();
  const [updatePatient, updating] = useUpdatePatientMutation();
  const [formError, setFormError] = useState<string | undefined>(undefined);

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<PatientInput>({
    resolver: zodResolver<PatientInput>(patientSchema),
    defaultValues: {
      fullName: patient?.fullName ?? '',
      phone: patient?.phone ?? '',
      contactPhone: patient?.contactPhone ?? '',
      dateOfBirth: patient?.dateOfBirth ?? '',
      sex: patient?.sex ?? null,
      email: patient?.email ?? '',
      notes: patient?.notes ?? '',
    },
  });

  const submit = handleSubmit(async (values) => {
    setFormError(undefined);

    try {
      if (patient === undefined) {
        const created = await createPatient(values).unwrap();
        onSaved?.(created.patientId);
      } else {
        await updatePatient({ patientId: patient.id, changes: values }).unwrap();
        onSaved?.(patient.id);
      }

      onClose();
    } catch (error) {
      setFormError(applyServerErrors(error, setError, 'The patient was not saved.'));
    }
  });

  const saving = isSubmitting || creating.isLoading || updating.isLoading;

  return (
    <Overlay
      size="wide"
      eyebrow={patient === undefined ? 'NEW PATIENT' : 'EDIT PATIENT'}
      title={patient === undefined ? 'Add patient' : 'Edit patient'}
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="patient-form"
            loading={saving}
            onClick={() => {
              void submit();
            }}
          >
            Save patient
          </Button>
        </>
      }
    >
      <form
        id="patient-form"
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {formError !== undefined && <Alert kind="danger">{formError}</Alert>}

        {/*
         * Who on the left and how to reach them on the right, from md up, so the whole form
         * fits on a laptop screen without scrolling.
         */}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-8">
          <FormSection title="Who">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label="Full name"
                error={errors.fullName?.message}
                {...register('fullName')}
                autoComplete="off"
              />

              <Field
                label="Date of birth"
                hint="Optional. Tells apart two people with the same name."
                type="date"
                error={errors.dateOfBirth?.message}
                {...register('dateOfBirth')}
              />
            </div>

            {/*
             * Pills rather than a select, so "Not recorded" is visibly one of the answers. It
             * is optional, and a select defaulting to it reads as a field left blank.
             */}
            <Controller
              control={control}
              name="sex"
              render={({ field }) => (
                <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
                  <legend className="mb-1.5 p-0 font-semibold text-default text-xs">Sex</legend>
                  <div role="radiogroup" aria-label="Sex" className="flex flex-wrap gap-2">
                    {SEX_OPTIONS.map((option) => {
                      const checked = (field.value ?? null) === option.value;
                      const Glyph =
                        option.value === 'MALE' ? Mars : option.value === 'FEMALE' ? Venus : null;

                      return (
                        <button
                          key={option.label}
                          type="button"
                          role="radio"
                          aria-checked={checked}
                          onClick={() => {
                            field.onChange(option.value);
                          }}
                          className={cn(
                            'inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-4 font-semibold text-sm transition-colors',
                            checked
                              ? 'border-ink bg-ink text-inverse'
                              : 'border-border-chrome bg-surface text-muted hover:border-border-strong hover:text-default',
                          )}
                        >
                          {Glyph !== null && (
                            <Glyph
                              size={14}
                              strokeWidth={2.25}
                              aria-hidden="true"
                              className={cn(
                                !checked && (option.value === 'MALE' ? 'text-male' : 'text-female'),
                              )}
                            />
                          )}
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-muted text-xs">
                    Recorded by staff only: the AI receptionist never asks.
                  </span>
                </fieldset>
              )}
            />
          </FormSection>

          <FormSection title="How to reach them">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label="Phone number"
                hint="A ten-digit Indian mobile, or one with its country code."
                error={errors.phone?.message}
                {...register('phone')}
                inputMode="tel"
                autoComplete="off"
              />

              <Field
                label="Contact number"
                hint="Optional. Calls are matched by the phone number, never this one."
                error={errors.contactPhone?.message}
                {...register('contactPhone')}
                inputMode="tel"
                autoComplete="off"
              />
            </div>

            <Field
              label="Email"
              hint="Optional."
              type="email"
              error={errors.email?.message}
              {...register('email')}
              autoComplete="off"
            />
          </FormSection>
        </div>

        <FormSection title="Anything else">
          <TextAreaField
            label="Notes"
            hint="Optional. Anything the clinic should know before the visit."
            rows={3}
            error={errors.notes?.message}
            {...register('notes')}
          />
        </FormSection>
      </form>
    </Overlay>
  );
};
