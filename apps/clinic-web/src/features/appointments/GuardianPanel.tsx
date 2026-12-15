import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { z } from 'zod';
import { patientSchema } from '@clinicai/shared';
import type { AppointmentView } from '@clinicai/api-client';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { Toggle } from '../../components/ui/Toggle';
import { cn } from '../../components/ui/cn';
import { useToast } from '../../components/ui/Toast';
import { formatDateTime } from '../../lib/clinicTime';
import { applyServerErrors } from '../../lib/problem';
import { useCan } from '../../lib/useCan';
import { zodResolver } from '../../lib/zodResolver';
import { usePatientQuery, useUpdatePatientMutation } from '../patients/api';

/**
 * A minor's parent or guardian, on the appointment (2026-12-15).
 *
 * The agent asks only whether the patient is under 18. Staff call the guardian back, and this
 * panel is where they record who it was and that they agreed. It is saved on the PATIENT, so
 * the next visit does not ask again, and the server will not confirm the booking until it is.
 *
 * THE PATIENT IS READ LIVE. The drawer holds the appointment as it was when its row was
 * clicked, so after a save its `guardian` is stale and the Confirm button would stay locked.
 * The patient query refetches when the save invalidates it, and is only made when a guardian
 * is in question, so an ordinary appointment costs no extra read.
 */

export type GuardianState = {
  /** Whether the panel has anything to show: a minor, or a guardian already recorded. */
  readonly shown: boolean;
  readonly needed: boolean;
  readonly name: string | null;
  readonly relationship: string | null;
  readonly consentAt: string | null;
  readonly recordedBy: string | null;
  /** A needed guardian with no consent: the booking cannot be confirmed yet. */
  readonly missing: boolean;
};

export const useGuardian = (appointment: AppointmentView): GuardianState => {
  const canRead = useCan('patients', 'read');
  const guardian = appointment.guardian;
  const shown = guardian !== null && (guardian.needed || guardian.name !== null);
  const live = usePatientQuery(appointment.patient.id, { skip: !shown || !canRead }).data;

  const needed = guardian?.needed ?? false;
  const current =
    live === undefined
      ? {
          name: guardian?.name ?? null,
          relationship: guardian?.relationship ?? null,
          consentAt: guardian?.consentAt ?? null,
          recordedBy: null,
        }
      : {
          name: live.guardianName,
          relationship: live.guardianRelationship,
          consentAt: live.guardianConsentAt,
          recordedBy: live.guardianConsentRecordedBy,
        };

  return { shown, needed, ...current, missing: needed && current.consentAt === null };
};

const guardianFormSchema = patientSchema
  .pick({ guardianName: true, guardianRelationship: true, guardianConsent: true })
  .superRefine((value, context) => {
    if (value.guardianConsent !== true) {
      return;
    }
    // The server refuses a consent from nobody, so the form says so before it is sent.
    if (value.guardianName === null || value.guardianName === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['guardianName'],
        message: 'Enter the guardian’s name',
      });
    }
    if (value.guardianRelationship === null || value.guardianRelationship === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['guardianRelationship'],
        message: 'Enter how they are related',
      });
    }
  });

type GuardianForm = z.infer<typeof guardianFormSchema>;

export const GuardianPanel = ({
  appointment,
  guardian,
  timeZone,
}: {
  readonly appointment: AppointmentView;
  readonly guardian: GuardianState;
  readonly timeZone: string;
}) => {
  const canEdit = useCan('patients', 'write');
  const [editing, setEditing] = useState(guardian.consentAt === null);
  const [update, updating] = useUpdatePatientMutation();
  const toast = useToast();
  const [formError, setFormError] = useState<string>();

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<GuardianForm>({
    resolver: zodResolver<GuardianForm>(guardianFormSchema),
    defaultValues: {
      guardianName: guardian.name ?? '',
      guardianRelationship: guardian.relationship ?? '',
      guardianConsent: guardian.consentAt !== null,
    },
  });

  const save = handleSubmit(async (values) => {
    setFormError(undefined);
    try {
      await update({ patientId: appointment.patient.id, changes: values }).unwrap();
      toast.success(
        values.guardianConsent === true ? 'Guardian consent recorded' : 'Guardian saved',
      );
      setEditing(false);
    } catch (error) {
      setFormError(
        applyServerErrors(error, setError, 'The guardian could not be saved. Try again.'),
      );
    }
  });

  const Icon = guardian.missing ? ShieldAlert : ShieldCheck;
  const reason =
    appointment.minorStated === true && guardian.needed
      ? 'The caller said the patient is under 18.'
      : 'The patient is under 18.';

  return (
    <section
      aria-labelledby="guardian-heading"
      className={cn(
        'flex flex-col gap-3 rounded-2xl border p-4',
        guardian.missing ? 'border-warning/25 bg-warning-surface' : 'border-border-chrome',
      )}
    >
      <div className="flex items-start gap-2.5">
        <Icon
          size={16}
          aria-hidden="true"
          className={cn('mt-0.5 shrink-0', guardian.missing ? 'text-warning' : 'text-success')}
        />
        <div className="flex flex-col gap-1">
          <h3 id="guardian-heading" className="m-0 font-semibold text-default text-sm">
            {guardian.missing ? 'Minor: guardian details needed' : 'Parent or guardian'}
          </h3>
          <span className="text-muted text-xs">
            {guardian.missing
              ? `${reason} Call back, then record the parent or guardian and their consent before confirming.`
              : guardian.consentAt === null
                ? 'No consent recorded.'
                : `Consent recorded ${formatDateTime(guardian.consentAt, timeZone)}${
                    guardian.recordedBy === null ? '' : ` by ${guardian.recordedBy}`
                  }.`}
          </span>
        </div>
      </div>

      {!editing || !canEdit ? (
        <>
          {guardian.name !== null && (
            <p className="m-0 font-semibold text-default text-sm">
              {guardian.name}
              {guardian.relationship === null ? '' : ` (${guardian.relationship})`}
            </p>
          )}
          {canEdit && (
            <Button
              kind="secondary"
              onClick={() => {
                setEditing(true);
              }}
            >
              Edit guardian
            </Button>
          )}
        </>
      ) : (
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            void save(event);
          }}
        >
          <Field
            label="Guardian’s name"
            autoComplete="off"
            error={errors.guardianName?.message}
            {...register('guardianName')}
          />
          <Field
            label="Relationship to the patient"
            hint="For example Mother, Father or Uncle"
            autoComplete="off"
            error={errors.guardianRelationship?.message}
            {...register('guardianRelationship')}
          />
          <Controller
            control={control}
            name="guardianConsent"
            render={({ field }) => (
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
                    Turn on only after speaking with them. Your name and the time are saved with it.
                  </span>
                </span>
              </label>
            )}
          />
          {formError !== undefined && (
            <p role="alert" className="m-0 text-danger text-xs">
              {formError}
            </p>
          )}
          <Button type="submit" kind="primary" loading={updating.isLoading}>
            Save guardian
          </Button>
        </form>
      )}
    </section>
  );
};
