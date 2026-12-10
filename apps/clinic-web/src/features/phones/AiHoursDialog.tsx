import { useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  AI_HOURS_ALL_DAYS,
  AI_HOURS_NAME_MAX,
  WEEKDAYS,
  aiHoursFieldsSchema,
} from '@clinicai/shared';
import type { AiHoursView, DeviceSim } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { SelectField } from '../../components/ui/Input';
import { Overlay } from '../../components/ui/Overlay';
import { TimePicker } from '../../components/ui/TimePicker';
import { Toggle } from '../../components/ui/Toggle';
import { cn } from '../../components/ui/cn';
import { useToast } from '../../components/ui/Toast';
import { applyServerErrors, errorMessage, toProblemDetails } from '../../lib/problem';
import { useCreateAiHoursMutation, useUpdateAiHoursMutation } from './api';
import {
  SHORT_DAY,
  WEEKDAYS_MASK,
  describeSim,
  describeWindow,
  fromClock,
  hasDay,
  runsPastMidnight,
  toClock,
  toggleDay,
} from './aiHours';

/** The 409 a write gets when the row changed on the phone since this screen read it. */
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
 * Add or edit one window of AI hours on a SIM (D-034). The phone and this dialog edit the
 * same row: an edit sends the version it was opened on, and when the phone changed the row
 * in the meantime the server refuses, this closes, and the list re-reads what is there now.
 */
export const AiHoursDialog = ({
  deviceId,
  timeZone,
  sims,
  simId,
  aiHours,
  onClose,
}: {
  readonly deviceId: string;
  readonly timeZone: string;
  /** The SIMs still in the phone, which are the ones hours can be moved to. */
  readonly sims: readonly DeviceSim[];
  /** The SIM a new row is added to, or the SIM the edited row is on. */
  readonly simId: string;
  readonly aiHours?: AiHoursView | undefined;
  readonly onClose: () => void;
}) => {
  const [daysMask, setDaysMask] = useState(aiHours?.daysMask ?? WEEKDAYS_MASK);
  const [start, setStart] = useState(aiHours === undefined ? '' : toClock(aiHours.startMinute));
  const [end, setEnd] = useState(aiHours === undefined ? '' : toClock(aiHours.endMinute));
  const [enabled, setEnabled] = useState(aiHours?.enabled ?? true);
  const [chosenSim, setChosenSim] = useState(simId);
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
    const fields = { ...parsed.data, name: parsed.data.name ?? null, enabled };

    try {
      if (aiHours === undefined) {
        await create({ deviceId, input: { ...fields, simId: chosenSim } }).unwrap();
        toast.success('AI hours added');
      } else {
        await update({
          deviceId,
          aiHoursId: aiHours.id,
          input: {
            ...fields,
            version: aiHours.version,
            ...(chosenSim === aiHours.simId ? {} : { simId: chosenSim }),
          },
        }).unwrap();
        toast.success('AI hours updated');
      }
      onClose();
    } catch (error) {
      if (isStale(error)) {
        toast.error(errorMessage(error, 'These AI hours changed on the phone. Try again.'));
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
      subtitle="When the AI receptionist answers this SIM's calls. Times are in the clinic's time zone."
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

        {sims.length > 1 && (
          <SelectField
            label="SIM"
            value={chosenSim}
            onChange={setChosenSim}
            options={sims.map((sim) => ({ value: sim.id, label: describeSim(sim) }))}
          />
        )}

        <label className="flex items-center gap-3 text-default text-sm">
          <Toggle checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          On. Turn off to keep these hours without using them.
        </label>
      </form>
    </Overlay>
  );
};
