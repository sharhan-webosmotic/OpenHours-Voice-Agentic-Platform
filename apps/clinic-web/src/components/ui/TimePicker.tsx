import { useId, useState } from 'react';
import { ChevronDown, Clock, Minus, Plus } from 'lucide-react';
import { cn } from './cn';

/**
 * A time of day, chosen with taps (2026-11-30).
 *
 * The browser's own time input drew a scrolling column per part, unlike every other field here
 * and slow to use on a busy desk. This is a field that shows the time, and a panel of hours,
 * five-minute steps, a one-minute nudge for an exact time such as 1:16, and AM or PM.
 *
 * THE PANEL OPENS IN THE FLOW, not floating, because it sits inside a modal whose body scrolls:
 * a floating panel near the foot of the sheet would be clipped by it.
 *
 * `value` is "HH:MM" on a 24-hour clock, or "" for none, which is what the booking sheet turns
 * into an instant in the clinic's time zone. Opening an empty picker starts it on the clinic's
 * current time, the usual answer for a walk-in or a patient just seen.
 */

type Parts = { readonly hour: number; readonly minute: number };

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55] as const;

const parse = (value: string): Parts | undefined => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match === null ? undefined : { hour: Number(match[1]), minute: Number(match[2]) };
};

const pad = (value: number): string => String(value).padStart(2, '0');

const format24 = ({ hour, minute }: Parts): string => `${pad(hour)}:${pad(minute)}`;

/** "1:16 PM", as the rest of the sheet writes a time. */
export const formatTwelveHour = ({ hour, minute }: Parts): string =>
  `${String(hour % 12 === 0 ? 12 : hour % 12)}:${pad(minute)} ${hour < 12 ? 'AM' : 'PM'}`;

/** The clinic's clock now, to the minute. */
const nowIn = (timeZone: string): Parts => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const read = (type: 'hour' | 'minute'): number =>
    Number(parts.find((part) => part.type === type)?.value ?? '0');
  return { hour: read('hour'), minute: read('minute') };
};

const choice = (selected: boolean): string =>
  cn(
    'h-8 rounded-lg font-semibold text-xs tabular-nums transition-colors',
    selected
      ? 'bg-accent text-inverse shadow-accent'
      : 'bg-surface-muted text-default hover:bg-accent-surface hover:text-accent',
  );

export const TimePicker = ({
  label,
  value,
  timeZone,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  /** The clinic's zone, for "Now" and for where an empty picker starts. */
  readonly timeZone: string;
  readonly onChange: (next: string) => void;
}) => {
  const [open, setOpen] = useState(false);
  const labelId = useId();
  const panelId = useId();
  const parts = parse(value);

  const set = (next: Parts): void => {
    onChange(format24(next));
  };

  const current = parts ?? nowIn(timeZone);
  const isPm = current.hour >= 12;

  return (
    <div className="flex flex-col gap-1.5">
      <span id={labelId} className="font-semibold text-default text-xs">
        {label}
      </span>
      <button
        type="button"
        aria-labelledby={labelId}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          if (!open && parts === undefined) {
            set(nowIn(timeZone));
          }
          setOpen(!open);
        }}
        className={cn(
          'flex h-10 w-[200px] items-center gap-2 rounded-control border bg-surface px-3.5 text-left text-sm transition-colors',
          open ? 'border-accent ring-2 ring-accent/20' : 'border-border hover:border-accent',
        )}
      >
        <Clock size={15} aria-hidden="true" className="text-muted" />
        <span
          className={cn(
            'flex-1 tabular-nums',
            parts === undefined ? 'text-subtle' : 'font-semibold text-default',
          )}
        >
          {parts === undefined ? 'Choose a time' : formatTwelveHour(parts)}
        </span>
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={cn('text-muted transition-transform', open && 'rotate-180')}
        />
      </button>

      {open && (
        <div
          id={panelId}
          role="group"
          aria-label={`${label}: hour, minute and AM or PM`}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setOpen(false);
            }
          }}
          className="flex w-[320px] flex-col gap-3.5 rounded-2xl border border-border-chrome bg-surface p-4 shadow-popover"
        >
          <div className="flex items-center justify-between">
            <span className="font-bold text-[1.375rem] text-default tabular-nums tracking-[-0.5px]">
              {formatTwelveHour(current)}
            </span>
            <div
              role="group"
              aria-label="AM or PM"
              className="flex gap-1 rounded-full bg-surface-muted p-1"
            >
              {(['AM', 'PM'] as const).map((period) => {
                const selected = (period === 'PM') === isPm;
                return (
                  <button
                    key={period}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      if (!selected) {
                        set({ ...current, hour: (current.hour + 12) % 24 });
                      }
                    }}
                    className={cn(
                      'h-7 rounded-full px-3 font-semibold text-xs transition-colors',
                      selected ? 'bg-surface text-default shadow-card' : 'text-muted',
                    )}
                  >
                    {period}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]">
              Hour
            </span>
            <div className="grid grid-cols-6 gap-1.5">
              {HOURS.map((hour) => {
                const hour24 = (hour % 12) + (isPm ? 12 : 0);
                return (
                  <button
                    key={hour}
                    type="button"
                    aria-label={`${String(hour)} o'clock`}
                    aria-pressed={current.hour === hour24}
                    onClick={() => {
                      set({ ...current, hour: hour24 });
                    }}
                    className={choice(current.hour === hour24)}
                  >
                    {hour}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]">
              Minute
            </span>
            <div className="grid grid-cols-6 gap-1.5">
              {MINUTES.map((minute) => (
                <button
                  key={minute}
                  type="button"
                  aria-label={`${pad(minute)} minutes`}
                  aria-pressed={current.minute === minute}
                  onClick={() => {
                    set({ ...current, minute });
                  }}
                  className={choice(current.minute === minute)}
                >
                  {pad(minute)}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 pt-0.5">
              <span className="text-muted text-xs">Exact minute</span>
              <button
                type="button"
                aria-label="One minute earlier"
                onClick={() => {
                  set({ ...current, minute: (current.minute + 59) % 60 });
                }}
                className="grid size-7 place-items-center rounded-full bg-surface-muted text-default hover:bg-border"
              >
                <Minus size={13} aria-hidden="true" />
              </button>
              <span className="w-7 text-center font-semibold text-default text-xs tabular-nums">
                {pad(current.minute)}
              </span>
              <button
                type="button"
                aria-label="One minute later"
                onClick={() => {
                  set({ ...current, minute: (current.minute + 1) % 60 });
                }}
                className="grid size-7 place-items-center rounded-full bg-surface-muted text-default hover:bg-border"
              >
                <Plus size={13} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between border-border-chrome border-t pt-3">
            <button
              type="button"
              onClick={() => {
                set(nowIn(timeZone));
              }}
              className="font-semibold text-accent text-xs hover:underline"
            >
              Now
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
              }}
              className="h-8 rounded-full bg-ink px-4 font-semibold text-inverse text-xs hover:bg-ink/90"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
