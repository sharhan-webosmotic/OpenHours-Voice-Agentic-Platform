import { useState } from 'react';
import { updateClinicProfileSchema, type UpdateClinicProfileInput } from '@clinicai/shared';
import type { ClinicDetailView } from '@clinicai/api-client';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { Field } from '../../../components/ui/Field';
import { LeaveGuard } from '../../../components/ui/LeaveGuard';
import { useToast } from '../../../components/ui/Toast';
import { useUpdateProfileMutation } from '../../../lib/clinicDashboardApi';
import { useDraft } from '../useDraft';
import { errorMessage } from '../useClinics';
import { SettingsCard } from './SettingsCard';

/**
 * The clinic's name, contact and address, with the fields and words of the clinic's own page.
 *
 * THE MOBILE NUMBER IS BOTH the profile's contact number and the public clinic line, as it is
 * there, so one field saves both.
 */

type Key =
  | 'name'
  | 'contactPhone'
  | 'legalName'
  | 'contactEmail'
  | 'website'
  | 'addressLine1'
  | 'addressLine2'
  | 'city'
  | 'state'
  | 'postalCode';
type Draft = Readonly<Record<Key, string>>;

const GROUPS: readonly {
  readonly title: string;
  readonly fields: readonly {
    readonly key: Key;
    readonly label: string;
    readonly type?: string;
    readonly hint?: string;
  }[];
}[] = [
  {
    title: 'Identity',
    fields: [
      { key: 'name', label: 'Clinic name' },
      {
        key: 'contactPhone',
        label: 'Mobile number',
        type: 'tel',
        hint: 'The clinic number shared with patients.',
      },
      { key: 'legalName', label: 'Legal name' },
    ],
  },
  {
    title: 'Contact',
    fields: [
      { key: 'contactEmail', label: 'Contact email', type: 'email' },
      { key: 'website', label: 'Website' },
    ],
  },
  {
    title: 'Address',
    fields: [
      { key: 'addressLine1', label: 'Address line 1' },
      { key: 'addressLine2', label: 'Address line 2' },
      { key: 'city', label: 'City' },
      { key: 'state', label: 'State' },
      { key: 'postalCode', label: 'Postal code' },
    ],
  },
];

const draftOf = ({ organisation, profile }: ClinicDetailView): Draft => ({
  name: organisation.name,
  contactPhone: organisation.clinicPhone ?? profile?.contactPhone ?? '',
  legalName: profile?.legalName ?? '',
  contactEmail: profile?.contactEmail ?? '',
  website: profile?.website ?? '',
  addressLine1: profile?.addressLine1 ?? '',
  addressLine2: profile?.addressLine2 ?? '',
  city: profile?.city ?? '',
  state: profile?.state ?? '',
  postalCode: profile?.postalCode ?? '',
});

const problemWith = (draft: Draft, hadPhone: boolean): string | undefined => {
  if (hadPhone && draft.contactPhone.trim() === '') {
    return 'Enter a mobile number for the clinic.';
  }
  return draft.name.trim() === '' ? 'Enter a clinic name.' : undefined;
};

export const ProfilePanel = ({
  clinic,
  canWrite,
  missing,
}: {
  readonly clinic: ClinicDetailView;
  readonly canWrite: boolean;
  readonly missing: readonly string[];
}) => {
  const { draft, saved, dirty, setDraft, settle } = useDraft<Draft>(() => draftOf(clinic));
  const [update, updating] = useUpdateProfileMutation();
  const [problem, setProblem] = useState<string>();
  const toast = useToast();

  const save = async (): Promise<void> => {
    const { name, ...rest } = draft;
    const parsed = updateClinicProfileSchema.safeParse({
      // Not on this form, so sent back as it was rather than cleared.
      country: clinic.profile?.country ?? null,
      mapUrl: clinic.profile?.mapUrl ?? null,
      ...rest,
      ...(name.trim() === saved.name ? {} : { name }),
    } satisfies Record<keyof Omit<UpdateClinicProfileInput, 'name'>, unknown>);
    const refusal =
      problemWith(draft, clinic.organisation.clinicPhone !== null) ??
      (parsed.success
        ? undefined
        : parsed.error.issues
            .map(
              ({ path, message }) =>
                `${GROUPS.flatMap(({ fields }) => fields).find(({ key }) => key === path[0])?.label ?? ''} ${message}`,
            )
            .join('. '));

    setProblem(refusal);
    if (refusal !== undefined || !parsed.success) {
      return;
    }

    try {
      await update({ clinicId: clinic.organisation.id, input: parsed.data }).unwrap();
      settle(draft);
      toast.success('Clinic profile saved');
    } catch (caught) {
      toast.error(errorMessage(caught, 'The section was not saved.'));
    }
  };

  return (
    <SettingsCard
      slug="profile"
      description="The clinic's own details. The agent reads the address and the contact number to callers, so what is here is what a patient is told."
      canWrite={canWrite}
      missing={missing}
      footer={
        canWrite ? (
          <Button loading={updating.isLoading} onClick={() => void save()}>
            Save clinic profile
          </Button>
        ) : undefined
      }
    >
      {problem !== undefined && <Alert kind="danger">{problem}</Alert>}
      {GROUPS.map(({ title, fields }) => (
        <fieldset key={title} className="m-0 flex flex-col gap-4 border-0 p-0">
          <legend className="mb-3 p-0 font-semibold text-muted text-xs uppercase tracking-[0.6px]">
            {title}
          </legend>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {fields.map(({ key, label, type, hint }) => (
              <Field
                key={key}
                label={label}
                type={type ?? 'text'}
                hint={hint}
                value={draft[key]}
                disabled={!canWrite || updating.isLoading}
                onChange={(event) => {
                  const { value } = event.target;
                  setDraft((previous) => ({ ...previous, [key]: value }));
                }}
              />
            ))}
          </div>
        </fieldset>
      ))}
      <LeaveGuard
        when={canWrite && dirty}
        title="Leave without saving?"
        body="Your changes to the clinic profile have not been saved, and leaving will lose them."
      />
    </SettingsCard>
  );
};
