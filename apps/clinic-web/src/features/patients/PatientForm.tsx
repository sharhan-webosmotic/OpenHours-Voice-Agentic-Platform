import { useState, type ReactNode } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Mars, Venus } from 'lucide-react';
import {
  isClinicDay,
  isMinorOn,
  patientSchema,
  type PatientInput,
  type PatientSex,
} from '@clinicai/shared';
import type { PatientDetail } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { DateField } from '../../components/ui/DatePicker';
import { Field } from '../../components/ui/Field';
import { TextAreaField } from '../../components/ui/Input';
import { Toggle } from '../../components/ui/Toggle';
import { Overlay } from '../../components/ui/Overlay';
import { cn } from '../../components/ui/cn';
import { clinicToday } from '../../lib/clinicTime';
import { zodResolver } from '../../lib/zodResolver';
import { applyServerErrors } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import { useCan } from '../../lib/useCan';
import { useClinicTimeZone } from '../clinic/api';
import { useCreatePatientMutation, useUpdatePatientMutation } from './api';
import { ReportFilesPicker } from './ReportFilesPicker';
import { useReportUploads } from './reportFiles';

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
 *
 * ─── WHAT ONLY A NEW PATIENT GETS (2026-11-30) ──────────────────────────────────
 *
 * The contact number is not asked for when adding a patient; it stays on the edit form and in
 * the API exactly as it was. Previous medical reports may be attached instead (D-028).
 *
 * The reports go AFTER the patient is saved, one request per file, because a report belongs
 * to a patient that must exist first. If one fails, the form stays open with the patient
 * saved: "Retry upload" sends only the files that failed, to the patient already created, so
 * a retry can never register the same person twice.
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
  const toast = useToast();
  const isNew = patient === undefined;
  const mayUploadReports = useCan('prescriptions', 'write');
  const canAttachReports = isNew && mayUploadReports;
  const { uploadAll, progress } = useReportUploads();
  const [reportFiles, setReportFiles] = useState<readonly File[]>([]);
  const [reportProblem, setReportProblem] = useState<string | undefined>(undefined);
  /** Set once a new patient is saved, so a retry uploads to them instead of creating again. */
  const [savedPatientId, setSavedPatientId] = useState<string | undefined>(undefined);
  const today = clinicToday(useClinicTimeZone());
  const [uploadProblem, setUploadProblem] = useState<string | undefined>(undefined);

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
      area: patient?.area ?? '',
      city: patient?.city ?? '',
      guardianName: patient?.guardianName ?? '',
      guardianRelationship: patient?.guardianRelationship ?? '',
      guardianConsent:
        patient?.guardianConsentAt !== null && patient?.guardianConsentAt !== undefined,
    },
  });

  /**
   * A minor's parent or guardian (2026-12-15): asked for once the date of birth is under 18 on
   * the clinic's today, and kept in view for a patient who already has one recorded. The server
   * makes the same check and refuses a minor saved without them.
   */
  const dateOfBirth = useWatch({ control, name: 'dateOfBirth' });
  const minor =
    typeof dateOfBirth === 'string' && isClinicDay(dateOfBirth) && isMinorOn(dateOfBirth, today);
  const showsGuardian = minor || (patient?.guardianName ?? null) !== null;

  const finish = (patientId: string): void => {
    toast.success(patient === undefined ? 'Patient added' : 'Patient updated');
    onSaved?.(patientId);
    onClose();
  };

  const submit = handleSubmit(async (values) => {
    setUploadProblem(undefined);

    let patientId: string;
    try {
      if (patient !== undefined) {
        await updatePatient({ patientId: patient.id, changes: values }).unwrap();
        finish(patient.id);
        return;
      }

      patientId = savedPatientId ?? (await createPatient(values).unwrap()).patientId;
      setSavedPatientId(patientId);
    } catch (error) {
      // Field errors land on their fields. What is left, the detail or an error for no field,
      // is the toast.
      const unmapped = applyServerErrors(error, setError, 'The patient was not saved.');
      if (unmapped !== undefined) {
        toast.error(unmapped);
      }
      return;
    }

    if (reportFiles.length > 0) {
      const outcome = await uploadAll(patientId, reportFiles);

      if (outcome.failed.length > 0) {
        setReportFiles(outcome.failed);
        toast.error('The patient was saved, but some reports were not uploaded.');
        setUploadProblem(
          `The patient was saved, but ${String(outcome.failed.length)} of ${String(reportFiles.length)} reports could not be uploaded. ${outcome.problem ?? ''} Retry, or close and add them from the patient’s profile.`,
        );
        return;
      }
    }

    finish(patientId);
  });

  const saving = isSubmitting || creating.isLoading || updating.isLoading || progress !== undefined;

  /** Once a new patient exists, closing still reports them saved, whatever the uploads did. */
  const close = (): void => {
    if (savedPatientId === undefined) {
      onClose();
    } else {
      finish(savedPatientId);
    }
  };

  return (
    <Overlay
      size="wide"
      eyebrow={patient === undefined ? 'NEW PATIENT' : 'EDIT PATIENT'}
      title={patient === undefined ? 'Add patient' : 'Edit patient'}
      onClose={close}
      footer={
        <>
          <Button kind="secondary" onClick={close} disabled={saving}>
            {savedPatientId === undefined ? 'Cancel' : 'Close'}
          </Button>
          {/*
           * Submits the form by its `form` attribute and nothing else. It also called
           * `submit()` on click, so one click ran the handler twice and created the patient
           * twice (found 2026-11-30, when the report uploads counted the requests).
           */}
          <Button type="submit" form="patient-form" loading={saving}>
            {savedPatientId === undefined ? 'Save patient' : 'Retry upload'}
          </Button>
        </>
      }
    >
      {/*
       * `noValidate`: the shared schema validates, with its own messages beside each field. The
       * browser's checks (an email field's, say) would block the submit before it runs.
       */}
      <form
        id="patient-form"
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {uploadProblem !== undefined && <Alert kind="warning">{uploadProblem}</Alert>}

        {/*
         * Who on the left and how to reach them on the right, from md up, so the whole form
         * fits on a laptop screen without scrolling. Locked once a new patient is saved: a
         * change here would not be sent by a retry, which only uploads the failed reports.
         */}
        <fieldset
          disabled={savedPatientId !== undefined}
          className="m-0 grid min-w-0 grid-cols-1 gap-6 border-0 p-0 md:grid-cols-2 md:gap-8"
        >
          <FormSection title="Who">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label="Full name"
                error={errors.fullName?.message}
                {...register('fullName')}
                autoComplete="off"
              />

              <Controller
                control={control}
                name="dateOfBirth"
                render={({ field }) => (
                  <DateField
                    label="Date of birth"
                    hint="Optional. Tells apart two people with the same name."
                    today={today}
                    // Nobody is born after today, so no later day is offered.
                    max={today}
                    value={field.value ?? ''}
                    error={errors.dateOfBirth?.message}
                    onChange={field.onChange}
                  />
                )}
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
                  <legend className="mb-1.5 p-0 font-semibold text-default text-xs">Gender</legend>
                  <div role="radiogroup" aria-label="Gender" className="flex flex-wrap gap-2">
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
            <div className={cn('grid grid-cols-1 gap-4', !isNew && 'sm:grid-cols-2')}>
              <Field
                label="Phone number"
                hint="A ten-digit Indian mobile, or one with its country code."
                error={errors.phone?.message}
                {...register('phone')}
                inputMode="tel"
                autoComplete="off"
              />

              {/* Edit only (2026-11-30): a new patient is not asked for a second number. */}
              {!isNew && (
                <Field
                  label="Contact number"
                  hint="Optional. Calls are matched by the phone number, never this one."
                  error={errors.contactPhone?.message}
                  {...register('contactPhone')}
                  inputMode="tel"
                  autoComplete="off"
                />
              )}
            </div>

            <Field
              label="Email"
              hint="Optional."
              type="email"
              error={errors.email?.message}
              {...register('email')}
              autoComplete="off"
            />

            {/* Where they live, as they said it: an area and a city, never an address. */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label="Area"
                hint="Optional. The locality, not the full address."
                error={errors.area?.message}
                {...register('area')}
                autoComplete="off"
              />
              <Field
                label="City"
                hint="Optional."
                error={errors.city?.message}
                {...register('city')}
                autoComplete="off"
              />
            </div>
          </FormSection>
        </fieldset>

        {showsGuardian && (
          <fieldset disabled={savedPatientId !== undefined} className="m-0 min-w-0 border-0 p-0">
            <FormSection title="Parent or guardian">
              {minor && (
                <Alert kind="warning">
                  This patient is under 18. Record the parent or guardian who agreed to their care.
                </Alert>
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  label="Guardian’s name"
                  error={errors.guardianName?.message}
                  {...register('guardianName')}
                  autoComplete="off"
                />
                <Field
                  label="Relationship to the patient"
                  hint="For example Mother, Father or Uncle."
                  error={errors.guardianRelationship?.message}
                  {...register('guardianRelationship')}
                  autoComplete="off"
                />
              </div>
              <Controller
                control={control}
                name="guardianConsent"
                render={({ field }) => (
                  <div className="flex flex-col gap-1">
                    <label className="flex items-start gap-3 text-default text-sm">
                      <Toggle
                        checked={field.value === true}
                        onChange={(event) => {
                          field.onChange(event.target.checked);
                        }}
                        onBlur={field.onBlur}
                        className="mt-0.5"
                      />
                      <span className="flex flex-col gap-0.5">
                        Guardian has given consent
                        <span className="text-muted text-xs">
                          Turn on only after speaking with them. Your name and the time are saved
                          with it.
                        </span>
                      </span>
                    </label>
                    {errors.guardianConsent?.message !== undefined && (
                      <span role="alert" className="text-danger text-xs">
                        Consent {errors.guardianConsent.message}
                      </span>
                    )}
                  </div>
                )}
              />
            </FormSection>
          </fieldset>
        )}

        <FormSection title="Anything else">
          <TextAreaField
            label="Notes"
            hint="Optional. Anything the clinic should know before the visit."
            rows={3}
            disabled={savedPatientId !== undefined}
            error={errors.notes?.message}
            {...register('notes')}
          />

          {canAttachReports && (
            <ReportFilesPicker
              files={reportFiles}
              disabled={saving}
              error={reportProblem}
              onChange={setReportFiles}
              onProblem={setReportProblem}
            />
          )}

          {progress !== undefined && (
            <p role="status" className="m-0 text-muted text-xs">
              Uploading report {progress.done + 1} of {progress.total}…
            </p>
          )}
        </FormSection>
      </form>
    </Overlay>
  );
};
