import { useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  AI_HOURS_ALL_DAYS,
  AI_HOURS_NAME_MAX,
  WEEKDAYS,
  aiHoursFieldsSchema,
} from '@clinicai/shared';
import type { AiHoursView } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { Overlay } from '../../components/ui/Overlay';
import { TimePicker } from '../../components/ui/TimePicker';
import { Toggle } from '../../components/ui/Toggle';
import { cn } from '../../components/ui/cn';
import { useToast } from '../../components/ui/Toast';
import { applyServerErrors, errorMessage, toProblemDetails } from '../../lib/problem';
import { PhoneChoice } from './PhoneChoice';
import { useCreateAiHoursMutation, useUpdateAiHoursMutation } from './api';
import {
  SHORT_DAY,
  WEEKDAYS_MASK,
  describeWindow,
  fromClock,
  hasDay,
  runsPastMidnight,
  toClock,
  toggleDay,
} from './aiHours';

/** The 409 a write gets when someone else changed the hours since this screen read them. */
const isStale = (error: unknown): boolean =>
  toProblemDetails(error)?.type.endsWith('/stale-version') === true;

const DAY_NAME: Record<(typeof WEEKDAYS)[number], string> = {
  MONDAY: 'Monday',
  TUESDAY: 'Tuesday',
  WEDNESDAY: 'Wednesday',
  THURSDAY: 'Thursday',
  FRIDAY: 'Friday',
  SATURDAY: 'Saturday',
  SUNDAY: 'Sunday',
};

const dayChoice = (selected: boolean): string =>
  cn(
    'h-9 min-w-12 rounded-full border px-3 font-semibold text-xs transition-colors',
    selected
      ? 'border-accent bg-accent text-inverse'
      : 'border-border bg-surface text-default hover:border-accent hover:text-accent',
  );

/**
 * Add or edit one window of the clinic's AI hours (D-042): its days and times, and which
 * phones follow it, every phone or the ones chosen. An edit sends the version it was opened on, and when someone else changed
 * the hours in the meantime the server refuses, this closes, and the list re-reads what is
 * there now.
 */
export const AiHoursDialog = ({
  timeZone,
  aiHours,
  onClose,
}: {
  readonly timeZone: string;
  readonly aiHours?: AiHoursView | undefined;
  readonly onClose: () => void;
}) => {
  const [daysMask, setDaysMask] = useState(aiHours?.daysMask ?? WEEKDAYS_MASK);
  const [start, setStart] = useState(aiHours === undefined ? '' : toClock(aiHours.startMinute));
  const [end, setEnd] = useState(aiHours === undefined ? '' : toClock(aiHours.endMinute));
  const [enabled, setEnabled] = useState(aiHours?.enabled ?? true);
  const [allPhones, setAllPhones] = useState(aiHours?.allPhones ?? true);
  const [phoneIds, setPhoneIds] = useState<readonly string[]>(
    aiHours?.phones.map((phone) => phone.id) ?? [],
  );
  const [formError, setFormError] = useState<string>();
  const daysId = useId();
  const [create] = useCreateAiHoursMutation();
  const [update] = useUpdateAiHoursMutation();
  const toast = useToast();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<{ name: string }>({ defaultValues: { name: aiHours?.name ?? '' } });

  const startMinute = fromClock(start);
  const endMinute = fromClock(end);

  const submit = handleSubmit(async ({ name }) => {
    setFormError(undefined);
    if (startMinute === undefined || endMinute === undefined) {
      setFormError('Choose when the AI starts and stops answering.');
      return;
    }
    if (startMinute === endMinute) {
      setFormError('The start and end are the same time. Choose a different end.');
      return;
    }
    if (daysMask === 0) {
      setFormError('Choose at least one day.');
      return;
    }
    if (!allPhones && phoneIds.length === 0) {
      setFormError('Choose at least one phone, or choose all phones.');
      return;
    }

    const parsed = aiHoursFieldsSchema.safeParse({
      name,
      daysMask,
      startMinute,
      endMinute,
      enabled,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Check the hours and try again.');
      return;
    }
    const fields = {
      ...parsed.data,
      name: parsed.data.name ?? null,
      enabled,
      allPhones,
      phoneIds: allPhones ? [] : phoneIds,
    };

    try {
      if (aiHours === undefined) {
        await create(fields).unwrap();
        toast.success('AI hours added');
      } else {
        await update({
          aiHoursId: aiHours.id,
          input: { ...fields, version: aiHours.version },
        }).unwrap();
        toast.success('AI hours updated');
      }
      onClose();
    } catch (error) {
      if (isStale(error)) {
        toast.error(errorMessage(error, 'These AI hours were changed by someone else. Try again.'));
        onClose();
        return;
      }
      const message = applyServerErrors(error, setError, 'The AI hours could not be saved.');
      if (message !== undefined) setFormError(message);
    }
  });

  return (
    <Overlay
      title={aiHours === undefined ? 'Add AI hours' : 'Edit AI hours'}
      subtitle="When the AI receptionist answers, and on which phones. Times are in the clinic's time zone."
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button loading={isSubmitting} onClick={() => void submit()}>
            Save AI hours
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {formError !== undefined && <Alert kind="danger">{formError}</Alert>}

        <Field
          label="Name (optional)"
          placeholder="Lunch break"
          maxLength={AI_HOURS_NAME_MAX}
          error={errors.name?.message}
          {...register('name')}
        />

        <div className="flex flex-col gap-2">
          <span id={daysId} className="font-semibold text-default text-xs">
            Days
          </span>
          <div role="group" aria-labelledby={daysId} className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((day) => (
              <button
                key={day}
                type="button"
                aria-pressed={hasDay(daysMask, day)}
                aria-label={DAY_NAME[day]}
                className={dayChoice(hasDay(daysMask, day))}
                onClick={() => setDaysMask(toggleDay(daysMask, day))}
              >
                {SHORT_DAY[day]}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <Button kind="ghost" size="sm" onClick={() => setDaysMask(WEEKDAYS_MASK)}>
              Weekdays
            </Button>
            <Button kind="ghost" size="sm" onClick={() => setDaysMask(AI_HOURS_ALL_DAYS)}>
              Every day
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap gap-4">
          <TimePicker
            label="AI starts answering"
            value={start}
            timeZone={timeZone}
            onChange={setStart}
          />
          <TimePicker
            label="AI stops answering"
            value={end}
            timeZone={timeZone}
            onChange={setEnd}
          />
        </div>
        {startMinute !== undefined && endMinute !== undefined && startMinute !== endMinute && (
          <p className="m-0 text-muted text-sm">
            {describeWindow(startMinute, endMinute)}
            {runsPastMidnight(startMinute, endMinute) &&
              '. The hours start on the days chosen and run past midnight.'}
          </p>
        )}

        <PhoneChoice
          allPhones={allPhones}
          phoneIds={phoneIds}
          onChange={(nextAll, nextIds) => {
            setAllPhones(nextAll);
            setPhoneIds(nextIds);
          }}
        />

        <label className="flex items-center gap-3 text-default text-sm">
          <Toggle checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          On. Turn off to keep these hours without using them.
        </label>
      </form>
    </Overlay>
  );
};
