import { useState } from 'react';
import {
  MAX_PER_SLOT_SUPPORTED,
  bookingPolicySchema,
  type BookingPolicyInput,
} from '@clinicai/shared';
import type { ClinicDetailView } from '@clinicai/api-client';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { Field } from '../../../components/ui/Field';
import { LeaveGuard } from '../../../components/ui/LeaveGuard';
import { useToast } from '../../../components/ui/Toast';
import { useUpdateBookingPolicyMutation } from '../../../lib/clinicDashboardApi';
import { useDraft } from '../useDraft';
import { errorMessage } from '../useClinics';
import { NOT_SET } from './bookingRules';
import { SettingsCard } from './SettingsCard';

/** How and when patients can book, with the fields and words of the clinic's own page. */

const FIELDS = [
  {
    key: 'slotGranularityMinutes',
    label: 'Slot grid, in minutes',
    hint: 'The gap between appointment times. For example, 15 gives 9:00, 9:15, 9:30.',
    min: 5,
    max: 240,
    step: 5,
  },
  {
    key: 'minimumNoticeMinutes',
    label: 'Minimum notice, in minutes',
    hint: 'How soon before a time a patient can still book it. For example, 60 means at least 1 hour before.',
    min: 0,
  },
  {
    key: 'maximumAdvanceDays',
    label: 'Maximum advance, in days',
    hint: 'How many days ahead patients can book.',
    min: 1,
    max: 365,
  },
  {
    key: 'maxPerSlot',
    label: 'Patients per slot',
    hint: 'How many patients the AI receptionist can book at the same time (up to 10). Your staff can still add more.',
    min: 1,
    max: MAX_PER_SLOT_SUPPORTED,
  },
  {
    key: 'cancellationWindowHours',
    label: 'Cancellation window, in hours',
    hint: 'Patients can cancel up to this many hours before their visit without it counting as a late cancellation.',
    min: 0,
  },
] as const satisfies readonly {
  readonly key: keyof BookingPolicyInput;
  readonly label: string;
  readonly hint: string;
  readonly min: number;
  readonly max?: number;
  readonly step?: number;
}[];

export const BookingPanel = ({
  clinic,
  canWrite,
  missing,
}: {
  readonly clinic: ClinicDetailView;
  readonly canWrite: boolean;
  readonly missing: readonly string[];
}) => {
  const { draft, dirty, setDraft, settle } = useDraft<BookingPolicyInput>(
    () => clinic.bookingPolicy ?? NOT_SET,
  );
  const [update, updating] = useUpdateBookingPolicyMutation();
  const [problem, setProblem] = useState<string>();
  const toast = useToast();

  const save = async (): Promise<void> => {
    // The gap and the no-show policy are asked on neither page, so a hidden value is cleared.
    const parsed = bookingPolicySchema.safeParse({
      ...draft,
      defaultBufferMinutes: null,
      noShowPolicy: null,
    });
    if (!parsed.success) {
      setProblem(
        parsed.error.issues
          .map(
            ({ path, message }) =>
              `${FIELDS.find(({ key }) => key === path[0])?.label ?? ''} ${message}`,
          )
          .join('. '),
      );
      return;
    }
    setProblem(undefined);

    try {
      await update({ clinicId: clinic.organisation.id, input: parsed.data }).unwrap();
      settle(draft);
      toast.success('Booking preferences saved');
    } catch (caught) {
      toast.error(errorMessage(caught, 'The section was not saved.'));
    }
  };

  return (
    <SettingsCard
      slug="booking"
      description="Choose how and when patients can book appointments at the clinic."
      canWrite={canWrite}
      missing={missing}
      footer={
        canWrite ? (
          <Button loading={updating.isLoading} onClick={() => void save()}>
            Save booking preferences
          </Button>
        ) : undefined
      }
    >
      {problem !== undefined && <Alert kind="danger">{problem}</Alert>}
      <div className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 xl:grid-cols-3">
        {FIELDS.map(({ key, ...field }) => (
          <Field
            key={key}
            {...field}
            type="number"
            value={draft[key] ?? ''}
            disabled={!canWrite || updating.isLoading}
            onChange={(event) => {
              const { value } = event.target;
              setDraft((previous) => ({ ...previous, [key]: value === '' ? null : Number(value) }));
            }}
          />
        ))}
      </div>
      <LeaveGuard
        when={canWrite && dirty}
        title="Leave without saving?"
        body="Your changes to the booking preferences have not been saved, and leaving will lose them."
      />
    </SettingsCard>
  );
};
