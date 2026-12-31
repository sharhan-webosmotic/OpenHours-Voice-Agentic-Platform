import { useState } from 'react';
import {
  ORGANISATION_STATUSES,
  updateOrganisationSchema,
  type OrganisationStatus,
} from '@clinicai/shared';
import type { ClinicDetailView } from '@clinicai/api-client';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';
import { Field } from '../../../components/ui/Field';
import { SelectField } from '../../../components/ui/Input';
import { useToast } from '../../../components/ui/Toast';
import { clinicsApi } from '../../../lib/clinicsApi';
import { useRights } from '../../../lib/useCan';
import { SectionCard } from '../SectionCard';
import { useDraft } from '../useDraft';
import { applyServerErrors, useSaveSection } from '../useClinics';

/**
 * The clinic's status and time zone, which only the ClinicAI team changes.
 *
 * BOTH ASK BEFORE THEY ARE SAVED. Every appointment is stored in UTC and shown
 * using this time zone, so changing it moves every booking the clinic has. And a suspended or
 * deactivated clinic's staff cannot sign in and its agent stops. Both are possible because a
 * mistake has to be correctable, and neither should happen from one slip in a form.
 */

const STATUS_LABELS: Record<OrganisationStatus, string> = {
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended, staff cannot sign in',
  DEACTIVATED: 'Deactivated',
};

type Identity = {
  readonly timezone: string;
  readonly status: OrganisationStatus;
};

/** What saving would do that deserves a question, in the order it matters. */
const consequencesOf = (saved: Identity, next: Identity): readonly string[] => [
  ...(next.status !== saved.status && next.status === 'SUSPENDED'
    ? [
        "Suspending stops this clinic's staff signing in and takes its AI receptionist out of service.",
      ]
    : []),
  ...(next.status !== saved.status && next.status === 'DEACTIVATED'
    ? ['Deactivating takes the clinic out of service entirely. Its records are kept.']
    : []),
  ...(next.timezone.trim() !== saved.timezone
    ? [
        `Changing the time zone from ${saved.timezone} to ${next.timezone.trim()} changes the time shown for every appointment this clinic already has.`,
      ]
    : []),
];

const confirmLabelOf = (saved: Identity, next: Identity): string => {
  if (next.status !== saved.status && next.status !== 'ACTIVE') {
    return next.status === 'SUSPENDED' ? 'Suspend clinic' : 'Deactivate clinic';
  }
  return 'Change the time zone';
};

export const StatusSection = ({
  clinic,
  missing,
}: {
  readonly clinic: ClinicDetailView;
  readonly missing: readonly string[];
}) => {
  const { organisation } = clinic;
  const can = useRights('clinics');
  const canWrite = can.change || can.remove;
  const { draft, saved, dirty, setDraft, discard, settle } = useDraft<Identity>(() => ({
    timezone: organisation.timezone,
    status: organisation.status,
  }));
  const [error, setError] = useState<string | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  const toast = useToast();

  /**
   * The patch type carries `| undefined` on every member, because `exactOptionalPropertyTypes`
   * distinguishes "absent" from "present and undefined" and the schema's output is the
   * second. The API treats an absent field as "leave it alone" either way.
   */
  const save = useSaveSection<{
    readonly timezone?: string | undefined;
    readonly status?: OrganisationStatus | undefined;
  }>(organisation.id, clinicsApi.update);

  const consequences = consequencesOf(saved, draft);

  const submit = (confirmed: boolean): void => {
    setError(undefined);
    if (!dirty) {
      toast.success('Nothing to save.');
      return;
    }

    // Only what changed: a person may be allowed to change the time zone and not to close the clinic.
    const parsed = updateOrganisationSchema.safeParse({
      ...(draft.timezone === saved.timezone ? {} : { timezone: draft.timezone }),
      ...(draft.status === saved.status ? {} : { status: draft.status }),
    });

    if (!parsed.success) {
      setError(parsed.error.issues.map((issue) => issue.message).join(' '));
      return;
    }

    if (consequences.length > 0 && !confirmed) {
      setConfirming(true);
      return;
    }

    save
      .mutateAsync(parsed.data)
      .then(() => {
        settle({
          timezone: parsed.data.timezone ?? draft.timezone,
          status: parsed.data.status ?? draft.status,
        });
        toast.success('Status and time zone saved.');
      })
      .catch((caught: unknown) => {
        setError(applyServerErrors(caught, () => undefined) ?? 'The clinic was not updated.');
      })
      .finally(() => {
        setConfirming(false);
      });
  };

  return (
    <SectionCard
      title="Status and time zone"
      source="records"
      description="Whether the clinic is running, and the time zone every appointment is shown in. The clinic cannot change these itself."
      missing={missing}
      canWrite={canWrite}
      form={{
        dirty,
        saving: save.isPending,
        error,
        submit: () => {
          submit(false);
        },
        discard: () => {
          discard();
          setError(undefined);
        },
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Status"
          disabled={!can.remove}
          hint={canWrite && !can.remove ? 'Your access does not include changing this.' : undefined}
          value={draft.status}
          options={ORGANISATION_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] }))}
          onChange={(value) => {
            const status = value as OrganisationStatus;
            setDraft((previous) => ({ ...previous, status }));
          }}
        />
        <Field
          label="Time zone"
          hint="An IANA name, such as Asia/Kolkata."
          disabled={!can.change}
          value={draft.timezone}
          onChange={(event) => {
            const timezone = event.target.value;
            setDraft((previous) => ({ ...previous, timezone }));
          }}
        />
      </div>

      {confirming && (
        <ConfirmDialog
          title={`Save this change to ${organisation.name}?`}
          confirmLabel={confirmLabelOf(saved, draft)}
          busy={save.isPending}
          onConfirm={() => {
            submit(true);
          }}
          onCancel={() => {
            setConfirming(false);
          }}
        >
          {consequences.map((consequence) => (
            <p key={consequence} className="m-0">
              {consequence}
            </p>
          ))}
        </ConfirmDialog>
      )}
    </SectionCard>
  );
};
