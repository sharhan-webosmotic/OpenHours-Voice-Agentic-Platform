import {
  bookingPolicySchema,
  telephonySchema,
  type BookingPolicyInput,
  type RecordingConsentMode,
  type TelephonyInput,
} from '@clinicai/shared';
import type { ClinicDetailView, ClinicUserView } from '@clinicai/api-client';
import { SelectField } from '../../../components/ui/Input';
import { useUpdateBookingPolicyMutation } from '../../../lib/clinicDashboardApi';
import { clinicsApi } from '../../../lib/clinicsApi';
import { NOT_SET } from '../dashboard/bookingRules';
import { useDraft } from '../useDraft';
import { useSaveSection } from '../useClinics';
import { RecordingChoice, type RecordingDraft } from './RecordingChoice';
import { StepCard, type StepProps } from './StepCard';
import { useStepSave } from './useStepSave';

type RuleKey = 'slotGranularityMinutes' | 'minimumNoticeMinutes' | 'maximumAdvanceDays';

const RULES: readonly {
  readonly key: RuleKey;
  readonly label: string;
  readonly usual: number;
  readonly options: readonly (readonly [value: number, text: string])[];
}[] = [
  {
    key: 'slotGranularityMinutes',
    label: 'Appointments start every',
    usual: 15,
    options: [
      [10, '10 minutes'],
      [15, '15 minutes'],
      [20, '20 minutes'],
      [30, '30 minutes'],
      [60, '1 hour'],
    ],
  },
  {
    key: 'minimumNoticeMinutes',
    label: 'Patients can book until',
    usual: 60,
    options: [
      [0, 'the last minute'],
      [30, '30 minutes before'],
      [60, '1 hour before'],
      [180, '3 hours before'],
      [1440, '1 day before'],
    ],
  },
  {
    key: 'maximumAdvanceDays',
    label: 'And as far ahead as',
    usual: 30,
    options: [
      [7, '1 week'],
      [14, '2 weeks'],
      [30, '30 days'],
      [60, '60 days'],
      [90, '90 days'],
    ],
  },
];

const recordingOf = (
  telephony: ClinicDetailView['telephony'],
  owner: ClinicUserView | undefined,
): RecordingDraft => ({
  mode: (telephony?.recordingConsentMode ?? null) as RecordingConsentMode | null,
  notice: telephony?.consentAnnouncement ?? 'This call is recorded to improve our service.',
  agreed: telephony?.consentConfirmed ?? false,
  agreedBy: telephony?.consentConfirmedByName ?? owner?.fullName ?? '',
});

/** How appointments are offered, with the usual answers chosen, and whether calls are recorded. */
export const RulesStep = ({
  clinic,
  flow,
  owner,
}: StepProps & { readonly owner: ClinicUserView | undefined }) => {
  const clinicId = clinic.organisation.id;
  const policy = clinic.bookingPolicy ?? NOT_SET;
  const rules = useDraft<BookingPolicyInput>(() => ({
    ...policy,
    ...Object.fromEntries(RULES.map(({ key, usual }) => [key, policy[key] ?? usual])),
  }));
  const recording = useDraft(() => recordingOf(clinic.telephony, owner));
  const [saveRules] = useUpdateBookingPolicyMutation();
  const saveRecording = useSaveSection<TelephonyInput>(clinicId, clinicsApi.saveTelephony);
  const { saving, error, save } = useStepSave(flow);
  const { mode, notice, agreed, agreedBy } = recording.draft;
  const rulesOpen = RULES.some(({ key }) => policy[key] === null);

  const onSave = (): Promise<void> =>
    save(async () => {
      if (agreed && agreedBy.trim() === '') {
        return 'Enter the name of the person at the clinic who agreed.';
      }
      if (mode !== null && mode !== 'NOT_RECORDED' && notice.trim() === '') {
        return 'Write the notice callers hear before the recording starts.';
      }
      if (rules.dirty || rulesOpen) {
        const input = bookingPolicySchema.parse({
          ...rules.draft,
          // Asked on no page, so cleared here as the booking preferences page does.
          defaultBufferMinutes: null,
          noShowPolicy: null,
        });
        await saveRules({ clinicId, input }).unwrap();
      }
      if (recording.dirty) {
        const input = telephonySchema.parse({
          recordingConsentMode: mode,
          consentAnnouncement: mode === 'NOT_RECORDED' ? null : notice,
          consentConfirmed: agreed,
          consentConfirmedByName: agreed ? agreedBy : null,
        });
        await saveRecording.mutateAsync(input);
      }
      return undefined;
    });

  return (
    <StepCard
      title="How are visits booked, and are calls recorded?"
      help="The usual booking answers are chosen. Recording has none, because the clinic has to decide it."
      flow={flow}
      unsaved={rules.dirty || recording.dirty || rulesOpen}
      guard={rules.dirty || recording.dirty}
      saving={saving}
      error={error}
      onSave={onSave}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        {RULES.map(({ key, label, options }) => {
          const value = rules.draft[key];
          // A value set on the full page can be one that is not on this short list.
          const listed = options.some(([option]) => option === value);
          return (
            <SelectField
              key={key}
              label={label}
              value={String(value)}
              options={[
                ...options.map(([option, text]) => ({ value: String(option), label: text })),
                ...(listed
                  ? []
                  : [
                      {
                        value: String(value),
                        label: `${String(value)} ${key === 'maximumAdvanceDays' ? 'days' : 'minutes'}`,
                      },
                    ]),
              ]}
              onChange={(next) => {
                const chosen = Number(next);
                rules.setDraft((previous) => ({ ...previous, [key]: chosen }));
              }}
            />
          );
        })}
      </div>
      <RecordingChoice
        draft={recording.draft}
        onChange={(next) => {
          recording.setDraft((previous) => ({ ...previous, ...next }));
        }}
      />
    </StepCard>
  );
};
