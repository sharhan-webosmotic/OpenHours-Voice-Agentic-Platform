import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Clock, Minus, Plus } from 'lucide-react';
import { cn } from './cn';

/**
 * A time of day, chosen with taps, in place of the browser's own time input.
 *
 * The clinic dashboard's picker (D-009), with three differences for the console, where every time
 * is part of a weekly schedule:
 *
 * - THE PANEL OPENS OVER THE PAGE. Here two fields share a row that is narrower than the panel.
 *   It stays inside its field in the document, so Tab goes from the field into the panel.
 * - There is no "Now", which means nothing for a schedule.
 * - It can be disabled, and its label can be left to screen readers.
 *
 * `value` is "HH:MM" on a 24-hour clock. The field shows it as "9:00 AM".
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
const formatTwelveHour = ({ hour, minute }: Parts): string =>
  `${String(hour % 12 === 0 ? 12 : hour % 12)}:${pad(minute)} ${hour < 12 ? 'AM' : 'PM'}`;

/** Where the panel starts when there is no time yet: a usual opening time. */
const MORNING: Parts = { hour: 9, minute: 0 };

/** The panel's size: as wide as this where the screen allows, and as tall as its rows come to. */
const PANEL = { width: 320, height: 450 };

/** The least space left between the panel and either side of the screen. */
const EDGE = 8;

const choice = (selected: boolean): string =>
  cn(
    'h-8 touch:h-10 rounded-lg font-semibold text-xs tabular-nums transition-colors',
    selected
      ? 'bg-accent text-inverse shadow-accent'
      : 'bg-surface-muted text-default hover:bg-accent-surface hover:text-accent',
  );

export const TimePicker = ({
  label,
  value,
  disabled = false,
  hideLabel = false,
  className,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly disabled?: boolean | undefined;
  /** For a field whose column or sentence already says what it is. */
  readonly hideLabel?: boolean | undefined;
  /** The field's own width, when it does not fill its place. */
  readonly className?: string | undefined;
  readonly onChange: (next: string) => void;
}) => {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState({ left: 0, width: PANEL.width, upward: false });
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const valueId = useId();
  const panelId = useId();
  const parts = parse(value);

  const set = (next: Parts): void => {
    onChange(format24(next));
  };

  const current = parts ?? MORNING;
  const isPm = current.hour >= 12;

  const toggle = (): void => {
    const anchor = trigger.current?.getBoundingClientRect();
    if (anchor !== undefined) {
      const { clientWidth, clientHeight } = document.documentElement;
      const below = clientHeight - anchor.bottom;
      const width = Math.min(PANEL.width, clientWidth - 2 * EDGE);
      // Slid sideways, and up or down, to where it does not run off the screen. Lining it up with
      // one side of the field was not enough: on a 320px phone it ran off the other side.
      const left = Math.max(EDGE, Math.min(anchor.left, clientWidth - width - EDGE));
      setPlace({
        left: left - anchor.left,
        width,
        upward: below < PANEL.height && anchor.top > PANEL.height,
      });
    }
    setOpen(!open);
  };

  const closeAndReturn = (): void => {
    setOpen(false);
    trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) {
      return;
    }
    // A press or a Tab to anything outside is somebody moving on.
    const onLeave = (event: Event): void => {
      if (event.target instanceof Node && box.current?.contains(event.target) !== true) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onLeave, true);
    document.addEventListener('focusin', onLeave);
    return () => {
      document.removeEventListener('pointerdown', onLeave, true);
      document.removeEventListener('focusin', onLeave);
    };
  }, [open]);

  return (
    <div
      ref={box}
      className={cn('relative flex min-w-0 flex-col gap-1.5', className)}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          closeAndReturn();
        }
      }}
    >
      <span
        id={labelId}
        className={cn('font-semibold text-default text-xs', hideLabel && 'sr-only')}
      >
        {label}
      </span>
      <button
        ref={trigger}
        type="button"
        aria-labelledby={labelId}
        aria-describedby={valueId}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        disabled={disabled}
        onClick={toggle}
        className={cn(
          'flex h-10 w-full min-w-0 items-center gap-2 rounded-control border bg-surface px-3.5 text-left text-sm transition-colors max-sm:gap-1.5 max-sm:px-2',
          'disabled:cursor-not-allowed disabled:bg-surface-muted',
          open
            ? 'border-accent ring-2 ring-accent/20'
            : 'border-border-strong enabled:hover:border-accent',
        )}
      >
        <Clock size={15} aria-hidden="true" className="shrink-0 text-muted max-sm:hidden" />
        <span
          id={valueId}
          className={cn(
            'min-w-0 flex-1 truncate tabular-nums',
            parts === undefined ? 'text-subtle' : 'font-semibold text-default',
          )}
        >
          {parts === undefined ? 'Choose a time' : formatTwelveHour(parts)}
        </span>
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={cn('shrink-0 text-muted transition-transform', open && 'rotate-180')}
        />
      </button>

      {open && (
        <div
          id={panelId}
          role="group"
          aria-label={`${label}: hour, minute and AM or PM`}
          style={{ left: place.left, width: place.width }}
          className={cn(
            'absolute z-30 flex flex-col gap-3.5 rounded-2xl border border-border-chrome bg-surface p-4 shadow-popover',
            // Just above the field, which is `h-10`.
            place.upward ? 'bottom-11' : 'top-full mt-1',
          )}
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
                      'h-7 touch:h-10 rounded-full px-3 font-semibold text-xs transition-colors',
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
                className="grid size-7 touch:size-10 place-items-center rounded-full bg-surface-muted text-default hover:bg-border"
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
                className="grid size-7 touch:size-10 place-items-center rounded-full bg-surface-muted text-default hover:bg-border"
              >
                <Plus size={13} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex justify-end border-border-chrome border-t pt-3">
            <button
              type="button"
              onClick={closeAndReturn}
              className="h-8 touch:h-10 rounded-full bg-ink px-4 font-semibold text-inverse text-xs hover:bg-ink/90"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
