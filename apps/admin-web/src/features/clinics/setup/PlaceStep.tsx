import { useState } from 'react';
import { Plus } from 'lucide-react';
import {
  WEEKDAYS,
  clinicHoursSchema,
  updateClinicProfileSchema,
  type ClinicProfileInput,
  type Weekday,
} from '@clinicai/shared';
import { Field } from '../../../components/ui/Field';
import { useReplaceHoursMutation, useUpdateProfileMutation } from '../../../lib/clinicDashboardApi';
import { useDraft } from '../useDraft';
import { CallPreview } from './CallPreview';
import { Chip } from './Chip';
import { answersOf } from './sampleCall';
import { StepCard, type StepProps } from './StepCard';
import { useStepSave } from './useStepSave';
import { WeekRowEditor } from './WeekRowEditor';
import { WithPreview } from './WithPreview';
import { PRESETS, hoursText, problemIn, rowsFrom, weekFrom, type WeekRow } from './weekRows';

const EMPTY_PROFILE: ClinicProfileInput = {
  legalName: null,
  contactEmail: null,
  contactPhone: null,
  website: null,
  addressLine1: null,
  addressLine2: null,
  city: null,
  state: null,
  postalCode: null,
  country: null,
  mapUrl: null,
};

/** Where the clinic is and when it is open: what callers ask first. */
export const PlaceStep = ({ clinic, flow }: StepProps) => {
  const { organisation, profile } = clinic;
  const clinicId = organisation.id;
  const address = useDraft(() => ({
    addressLine1: profile?.addressLine1 ?? '',
    city: profile?.city ?? '',
    postalCode: profile?.postalCode ?? '',
  }));
  const week = useDraft<readonly WeekRow[]>(() => rowsFrom(clinic.hours));
  const [saveProfile] = useUpdateProfileMutation();
  const [saveHours] = useReplaceHoursMutation();
  const { saving, error, save } = useStepSave(flow);
  const [nextKey, setNextKey] = useState(100);
  const rows = week.draft;
  const free = WEEKDAYS.filter((day) => !rows.some(({ days }) => days.includes(day)));
  const typedWeek = problemIn(rows) === undefined ? weekFrom(rows) : [];

  /** A day has one set of hours, so choosing it here takes it from wherever it was. */
  const onDay = (key: number, day: Weekday): void => {
    week.setDraft((previous) =>
      previous.map((row) => {
        const without = row.days.filter((other) => other !== day);
        return row.key === key && !row.days.includes(day)
          ? { ...row, days: [...without, day] }
          : { ...row, days: without };
      }),
    );
  };

  const onSave = (): Promise<void> =>
    save(async () => {
      const problem = problemIn(rows);
      if (problem !== undefined) {
        return problem;
      }
      if (address.dirty) {
        const input = updateClinicProfileSchema.safeParse({
          ...(profile ?? EMPTY_PROFILE),
          contactPhone: organisation.clinicPhone ?? profile?.contactPhone ?? null,
          ...address.draft,
        });
        if (!input.success) {
          return 'The address is too long. Shorten it and try again.';
        }
        await saveProfile({ clinicId, input: input.data }).unwrap();
      }
      if (week.dirty) {
        const input = clinicHoursSchema.parse({ days: weekFrom(rows) });
        await saveHours({ clinicId, input }).unwrap();
      }
      return undefined;
    });

  const field = (key: keyof typeof address.draft) => ({
    value: address.draft[key],
    onChange: (event: { readonly target: { readonly value: string } }) => {
      const { value } = event.target;
      address.setDraft((previous) => ({ ...previous, [key]: value }));
    },
  });

  return (
    <WithPreview
      preview={
        <CallPreview
          answers={{
            ...answersOf(clinic),
            address: address.draft.addressLine1,
            city: address.draft.city,
            week: typedWeek,
          }}
        />
      }
    >
      <StepCard
        title="Where is it, and when is it open?"
        help="The two things callers ask most. The agent answers both from what is here."
        flow={flow}
        unsaved={address.dirty || week.dirty}
        saving={saving}
        error={error}
        onSave={onSave}
      >
        <div className="grid gap-4 sm:grid-cols-6">
          <div className="sm:col-span-6">
            <Field label="Street address" maxLength={200} {...field('addressLine1')} />
          </div>
          <div className="sm:col-span-4">
            <Field label="City" maxLength={100} {...field('city')} />
          </div>
          <div className="sm:col-span-2">
            <Field label="PIN code" maxLength={20} {...field('postalCode')} />
          </div>
        </div>

        <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
          <legend className="mb-3 p-0 font-semibold text-default text-sm">Opening hours</legend>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((preset) => (
              <Chip
                key={preset.label}
                onClick={() => {
                  week.setDraft(() => preset.rows);
                }}
              >
                {preset.label}
              </Chip>
            ))}
          </div>
          {rows.length === 0 && (
            <p className="m-0 text-muted text-sm">
              Pick the closest one, then change what is different.
            </p>
          )}
          {rows.map((row, index) => (
            <WeekRowEditor
              key={row.key}
              row={row}
              name={`Hours ${String(index + 1)}`}
              onDay={(day) => {
                onDay(row.key, day);
              }}
              onChange={(next) => {
                week.setDraft((previous) =>
                  previous.map((other) => (other.key === next.key ? next : other)),
                );
              }}
              onRemove={
                rows.length === 1
                  ? undefined
                  : () => {
                      week.setDraft((previous) => previous.filter(({ key }) => key !== row.key));
                    }
              }
            />
          ))}
          {rows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p aria-live="polite" className="m-0 text-muted text-sm">
                {hoursText(typedWeek)}{' '}
                {free.length > 0 && free.length < WEEKDAYS.length && 'Closed on the other days.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  week.setDraft((previous) => [
                    ...previous,
                    { key: nextKey, days: [], sittings: [{ start: '09:00', end: '13:00' }] },
                  ]);
                  setNextKey(nextKey + 1);
                }}
                className="inline-flex h-10 items-center gap-1.5 font-semibold text-accent-strong text-sm hover:underline"
              >
                <Plus size={14} aria-hidden="true" />
                Different hours on some days
              </button>
            </div>
          )}
        </fieldset>
      </StepCard>
    </WithPreview>
  );
};
