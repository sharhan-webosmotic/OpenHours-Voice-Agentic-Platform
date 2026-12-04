import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { WEEKDAYS, type Weekday } from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { useToast } from '../../components/ui/Toast';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';

/**
 * A week of hours, edited one day at a time, from the availability reference.
 *
 * The day list on the left is the week at a glance, each with a switch that opens or closes
 * it; the panel on the right edits the selected day's hours. The whole week is saved together,
 * because the API replaces a week whole: a day saved on its own would be a request the server
 * does not accept.
 *
 * ─── A DAY IS A LIST OF TIME RANGES (2026-12-01) ────────────────────────────────
 *
 * Clinic timings are flexible: 10 to 12 and 1 to 3, or three sittings in a day. So a day is no
 * longer "hours and a break" but its own ranges, each added with "Add hours" and removed on its
 * own, up to the four the API accepts. They are stored as segments already, so nothing about the
 * data changed: a day saved with a break was always two segments. The ranges are put in order
 * when saved, and two that overlap or touch are refused here, as the API would refuse them.
 */

export type Segment = { readonly opensAtMinute: number; readonly closesAtMinute: number };
export type WeekHours = readonly {
  readonly weekday: Weekday;
  readonly segments: readonly Segment[];
}[];

/** The most ranges in a day, as `dayHoursSchema` allows. */
const MAX_RANGES = 4;

type Range = { readonly key: number; readonly start: string; readonly end: string };

type DayDraft = { readonly open: boolean; readonly ranges: readonly Range[] };

export const DAY_NAMES: Record<Weekday, string> = {
  MONDAY: 'Monday',
  TUESDAY: 'Tuesday',
  WEDNESDAY: 'Wednesday',
  THURSDAY: 'Thursday',
  FRIDAY: 'Friday',
  SATURDAY: 'Saturday',
  SUNDAY: 'Sunday',
};

/** Sunday first, as the clinic's calendar and the reference both order the week. */
const ORDER: readonly Weekday[] = ['SUNDAY', ...WEEKDAYS.filter((day) => day !== 'SUNDAY')];

export const toTime = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const toMinutes = (value: string): number => {
  const [hours, minutes] = value.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
};

/** "10 am", "1:30 pm": short, for the day list, on the 12-hour clock the clinic reads. */
const shortTime = (value: string): string => {
  const minutes = toMinutes(value);
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${String(twelve)}${minute === 0 ? '' : `:${String(minute).padStart(2, '0')}`} ${hour < 12 ? 'am' : 'pm'}`;
};

const DEFAULT_RANGE = { start: '09:00', end: '17:00' };

const toDraft = (segments: readonly Segment[]): DayDraft =>
  segments.length === 0
    ? { open: false, ranges: [{ key: 0, ...DEFAULT_RANGE }] }
    : {
        open: true,
        ranges: segments.map((segment, key) => ({
          key,
          start: toTime(segment.opensAtMinute),
          end: toTime(segment.closesAtMinute),
        })),
      };

const toSegments = (draft: DayDraft): readonly Segment[] =>
  draft.open
    ? draft.ranges
        .map((range) => ({
          opensAtMinute: toMinutes(range.start),
          closesAtMinute: toMinutes(range.end),
        }))
        .sort((a, b) => a.opensAtMinute - b.opensAtMinute)
    : [];

/** What is wrong with a day's ranges, in a sentence, or undefined. */
const rangeProblem = (draft: DayDraft, name: string): string | undefined => {
  if (!draft.open) {
    return undefined;
  }
  if (draft.ranges.some((range) => range.start === '' || range.end === '')) {
    return `${name}: give every range a start and an end.`;
  }
  const segments = toSegments(draft);
  if (segments.some((segment) => segment.closesAtMinute <= segment.opensAtMinute)) {
    return `${name}: each range must end after it starts.`;
  }
  for (const [index, segment] of segments.entries()) {
    const next = segments[index + 1];
    if (next !== undefined && next.opensAtMinute <= segment.closesAtMinute) {
      return `${name}: two ranges overlap or meet. Leave a gap between them, or join them into one.`;
    }
  }
  return undefined;
};

/** `10 am to 12 pm, 1 pm to 3 pm`, or `Day off`. */
const daySummary = (draft: DayDraft): string =>
  draft.open
    ? [...draft.ranges]
        .sort((a, b) => toMinutes(a.start) - toMinutes(b.start))
        .map((range) => `${shortTime(range.start)} to ${shortTime(range.end)}`)
        .join(', ')
    : 'Day off';

const draftsFrom = (week: WeekHours): Record<Weekday, DayDraft> =>
  Object.fromEntries(
    WEEKDAYS.map((weekday) => [
      weekday,
      toDraft(week.find((day) => day.weekday === weekday)?.segments ?? []),
    ]),
  ) as Record<Weekday, DayDraft>;

const Switch = ({
  checked,
  label,
  disabled,
  onChange,
}: {
  readonly checked: boolean;
  readonly label: string;
  readonly disabled: boolean;
  readonly onChange: (next: boolean) => void;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={(event) => {
      // The row behind the switch selects the day; the switch only opens or closes it.
      event.stopPropagation();
      onChange(!checked);
    }}
    className={cn(
      'relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50',
      checked ? 'bg-success' : 'bg-border',
    )}
  >
    <span
      aria-hidden="true"
      className={cn(
        'absolute top-0.5 size-4 rounded-full bg-surface shadow-control transition-[left]',
        checked ? 'left-[18px]' : 'left-0.5',
      )}
    />
  </button>
);

const TimeField = ({
  label,
  value,
  disabled,
  hideLabel = false,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly disabled: boolean;
  /** For a second or later range: the first row's "From" and "To" head the column. */
  readonly hideLabel?: boolean;
  readonly onChange: (value: string) => void;
}) => (
  <label className="flex flex-col gap-1.5">
    <span className={cn('font-semibold text-default text-xs', hideLabel && 'sr-only')}>
      {label}
    </span>
    <input
      type="time"
      value={value}
      disabled={disabled}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      className="h-10 rounded-control border border-border-chrome bg-surface px-3.5 text-default text-sm tabular-nums shadow-control disabled:bg-surface-muted disabled:shadow-none"
    />
  </label>
);

export const WeeklyHoursEditor = ({
  week,
  canWrite,
  saving,
  noun,
  savedMessage,
  onSave,
}: {
  readonly week: WeekHours;
  readonly canWrite: boolean;
  readonly saving: boolean;
  /** Whose hours, for the sentences: "the clinic", "Dr Priya Sharma". */
  readonly noun: string;
  /** The success toast, naming whose week without naming a person: "Opening hours saved". */
  readonly savedMessage: string;
  /** Resolves with the reason it was not saved, shown as an error toast, or undefined when saved. */
  readonly onSave: (days: WeekHours) => Promise<string | undefined>;
}) => {
  const [drafts, setDrafts] = useState(() => draftsFrom(week));
  const [selected, setSelected] = useState<Weekday>('MONDAY');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const toast = useToast();

  // A different week arriving (another doctor chosen, or a save refetched) replaces the draft.
  useEffect(() => {
    setDrafts(draftsFrom(week));
    setProblem(undefined);
  }, [week]);

  const original = (weekday: Weekday) =>
    week.find((day) => day.weekday === weekday)?.segments ?? [];
  const toWeek = (): WeekHours =>
    WEEKDAYS.map((weekday) => ({ weekday, segments: toSegments(drafts[weekday]) }));
  // Compared through the same conversion, so a week that round-trips unchanged is not dirty.
  const baseline = WEEKDAYS.map((weekday) => ({
    weekday,
    segments: toSegments(toDraft(original(weekday))),
  }));
  const dirty = JSON.stringify(toWeek()) !== JSON.stringify(baseline);

  const update = (weekday: Weekday, change: Partial<DayDraft>): void => {
    setProblem(undefined);
    setDrafts((current) => ({ ...current, [weekday]: { ...current[weekday], ...change } }));
  };

  const setRange = (key: number, change: Partial<Range>): void => {
    update(selected, {
      ranges: drafts[selected].ranges.map((range) =>
        range.key === key ? { ...range, ...change } : range,
      ),
    });
  };

  const day = drafts[selected];
  const name = DAY_NAMES[selected];
  const editable = canWrite;

  /**
   * A new range starts an hour after the day's last one ends, for an hour, so it rarely needs
   * more than one change; at the end of the day it starts from the morning.
   */
  const addRange = (): void => {
    const lastEnd = Math.max(0, ...day.ranges.map((range) => toMinutes(range.end)));
    const opens = lastEnd + 60 <= 23 * 60 ? lastEnd + 60 : 9 * 60;
    update(selected, {
      ranges: [
        ...day.ranges,
        {
          key: Math.max(-1, ...day.ranges.map((range) => range.key)) + 1,
          start: toTime(opens),
          end: toTime(Math.min(opens + 60, 23 * 60 + 59)),
        },
      ],
    });
  };

  return (
    // A container query, not a viewport one: on Doctor availability this editor sits in the
    // middle of three columns, so the window's width says nothing about the room it has.
    <div className="@container flex flex-1 flex-col gap-4">
      {/* Fixed 17rem days at middling widths. In a wide container the days take a third, so
          the list does not look thin beside an editor stretched across the rest. */}
      <div className="grid flex-1 grid-cols-1 gap-4 @3xl:grid-cols-[17rem_minmax(0,1fr)] @6xl:grid-cols-[minmax(17rem,1fr)_minmax(0,2fr)]">
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="Days of the week">
          {ORDER.map((weekday) => {
            const draft = drafts[weekday];
            const isSelected = weekday === selected;

            return (
              <li key={weekday}>
                <div
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelected(weekday);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelected(weekday);
                    }
                  }}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2 transition-colors',
                    isSelected
                      ? 'border-border-strong bg-surface shadow-card'
                      : 'border-transparent bg-surface-muted hover:border-border-chrome hover:bg-surface',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-2 shrink-0 rounded-full',
                      draft.open ? 'bg-success' : 'bg-subtle',
                    )}
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-semibold text-default text-sm">{DAY_NAMES[weekday]}</span>
                    <span className="text-muted text-xs tabular-nums">{daySummary(draft)}</span>
                  </span>
                  <Switch
                    checked={draft.open}
                    label={`${DAY_NAMES[weekday]} open`}
                    disabled={!canWrite}
                    onChange={(open) => {
                      update(weekday, { open });
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ul>

        <section
          aria-label={`${name} availability`}
          className="flex flex-col gap-5 rounded-2xl border border-border-chrome p-6"
        >
          <div className="flex items-start justify-between gap-3 border-border-chrome border-b pb-4">
            <div className="flex flex-col gap-0.5">
              <h3 className="m-0 font-bold text-default text-md">{name} availability</h3>
              <p className="m-0 text-muted text-xs">
                {day.open
                  ? 'Patients can book during these hours.'
                  : 'Turn this day on to accept appointments.'}
              </p>
            </div>
            <Badge kind={day.open ? 'success' : 'neutral'}>
              {day.open ? 'Available' : 'Day off'}
            </Badge>
          </div>

          {day.open ? (
            <div className="flex flex-col gap-3">
              <span className="font-semibold text-default text-sm">Hours</span>
              <ol className="m-0 flex list-none flex-col gap-2.5 p-0" aria-label={`${name} hours`}>
                {day.ranges.map((range, index) => (
                  <li key={range.key} className="flex items-end gap-3">
                    {/* Capped: a time is five characters, and a 700px field for it reads as
                        broken rather than generous. */}
                    <div className="grid max-w-xl flex-1 grid-cols-2 gap-3">
                      <TimeField
                        label={index === 0 ? 'From' : `From (${String(index + 1)})`}
                        value={range.start}
                        disabled={!editable}
                        hideLabel={index > 0}
                        onChange={(start) => {
                          setRange(range.key, { start });
                        }}
                      />
                      <TimeField
                        label={index === 0 ? 'To' : `To (${String(index + 1)})`}
                        value={range.end}
                        disabled={!editable}
                        hideLabel={index > 0}
                        onChange={(end) => {
                          setRange(range.key, { end });
                        }}
                      />
                    </div>
                    {editable && day.ranges.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove hours ${String(index + 1)} on ${name}`}
                        onClick={() => {
                          update(selected, {
                            ranges: day.ranges.filter((candidate) => candidate.key !== range.key),
                          });
                        }}
                        className="grid size-10 shrink-0 place-items-center rounded-control text-muted hover:bg-danger-surface hover:text-danger"
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    )}
                  </li>
                ))}
              </ol>
              {editable && day.ranges.length < MAX_RANGES && (
                <button
                  type="button"
                  onClick={addRange}
                  className="inline-flex h-9 w-fit items-center gap-1.5 rounded-full border border-accent/30 border-dashed bg-accent-surface/40 px-3.5 font-semibold text-accent text-xs hover:bg-accent-surface"
                >
                  <Plus size={14} aria-hidden="true" />
                  Add hours
                </button>
              )}
              <p className="m-0 text-muted text-xs">
                Add a range for each sitting, such as 10 am to 12 pm and 1 pm to 3 pm. Up to{' '}
                {MAX_RANGES} a day.
              </p>
            </div>
          ) : (
            <p className="m-0 rounded-lg border border-border border-dashed bg-surface-sunken px-4 py-5 text-muted text-sm">
              {`${noun} is not available on ${name}. No appointment slots will be offered.`}
            </p>
          )}
        </section>
      </div>

      {problem !== undefined && <Alert kind="danger">{problem}</Alert>}

      {canWrite && (
        <div className="flex items-center justify-end gap-3 border-border-chrome border-t pt-4">
          <Button
            kind="secondary"
            disabled={!dirty || saving}
            onClick={() => {
              setDrafts(draftsFrom(week));
              setProblem(undefined);
            }}
          >
            Discard changes
          </Button>
          <Button
            loading={saving}
            disabled={!dirty}
            onClick={() => {
              const invalid = ORDER.map((weekday) =>
                rangeProblem(drafts[weekday], DAY_NAMES[weekday]),
              ).find((message) => message !== undefined);
              setProblem(invalid);
              if (invalid !== undefined) {
                return;
              }
              // A range refused here stays beside the days above. What the save says is a toast.
              void onSave(toWeek()).then((message) => {
                if (message === undefined) {
                  toast.success(savedMessage);
                } else {
                  toast.error(message);
                }
              });
            }}
          >
            Save weekly schedule
          </Button>
        </div>
      )}
    </div>
  );
};
