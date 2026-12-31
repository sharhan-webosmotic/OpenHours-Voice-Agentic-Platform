import { Plus, X } from 'lucide-react';
import { WEEKDAYS, type Weekday } from '@clinicai/shared';
import { TimePicker } from '../../../components/ui/TimePicker';
import { cn } from '../../../components/ui/cn';
import { DAY_NAMES } from '../dashboard/WeeklyHoursEditor';
import { MAX_SITTINGS, type Sitting, type WeekRow } from './weekRows';

const NEXT_SITTING: Sitting = { start: '17:00', end: '20:00' };

/** The days that share their hours, and the openings on each of them. */
export const WeekRowEditor = ({
  row,
  name,
  onDay,
  onChange,
  onRemove,
}: {
  readonly row: WeekRow;
  /** Tells two rows apart for somebody who cannot see them. */
  readonly name: string;
  readonly onDay: (day: Weekday) => void;
  readonly onChange: (row: WeekRow) => void;
  /** Left out for the only row. */
  readonly onRemove?: (() => void) | undefined;
}) => {
  const change = (index: number, next: Partial<Sitting>): void => {
    onChange({
      ...row,
      sittings: row.sittings.map((sitting, at) =>
        at === index ? { ...sitting, ...next } : sitting,
      ),
    });
  };

  return (
    <div
      role="group"
      aria-label={name}
      className="flex flex-col gap-4 rounded-xl border border-border-chrome p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((day) => {
            const on = row.days.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                aria-label={DAY_NAMES[day]}
                onClick={() => {
                  onDay(day);
                }}
                className={cn(
                  'h-10 min-w-12 rounded-full px-3 font-semibold text-xs transition-colors',
                  on
                    ? 'bg-accent text-inverse'
                    : 'bg-surface-muted text-muted hover:bg-border hover:text-default',
                )}
              >
                {DAY_NAMES[day].slice(0, 3)}
              </button>
            );
          })}
        </div>
        {onRemove !== undefined && (
          <button
            type="button"
            aria-label={`Remove ${name.toLowerCase()}`}
            onClick={onRemove}
            className="grid size-10 shrink-0 place-items-center rounded-control text-muted hover:bg-danger-surface hover:text-danger"
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        {row.sittings.map((sitting, index) => (
          <div key={index} className="flex min-w-0 items-center gap-2">
            <TimePicker
              hideLabel
              className="w-36 shrink"
              label={`Opens, ${name.toLowerCase()}, opening ${String(index + 1)}`}
              value={sitting.start}
              onChange={(start) => {
                change(index, { start });
              }}
            />
            <span className="text-muted text-sm">to</span>
            <TimePicker
              hideLabel
              className="w-36 shrink"
              label={`Closes, ${name.toLowerCase()}, opening ${String(index + 1)}`}
              value={sitting.end}
              onChange={(end) => {
                change(index, { end });
              }}
            />
            {row.sittings.length > 1 && (
              <button
                type="button"
                aria-label={`Remove opening ${String(index + 1)}, ${name.toLowerCase()}`}
                onClick={() => {
                  onChange({ ...row, sittings: row.sittings.filter((_, at) => at !== index) });
                }}
                className="grid size-10 shrink-0 place-items-center rounded-control text-muted hover:bg-danger-surface hover:text-danger"
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
        {row.sittings.length < MAX_SITTINGS && (
          <button
            type="button"
            onClick={() => {
              onChange({ ...row, sittings: [...row.sittings, NEXT_SITTING] });
            }}
            className="inline-flex h-10 items-center gap-1.5 font-semibold text-accent-strong text-sm hover:underline"
          >
            <Plus size={14} aria-hidden="true" />
            {row.sittings.length === 1 ? 'Closed for a break?' : 'Add another opening'}
          </button>
        )}
      </div>
    </div>
  );
};
