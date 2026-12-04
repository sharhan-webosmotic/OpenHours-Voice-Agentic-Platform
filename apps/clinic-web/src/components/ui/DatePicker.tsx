import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, type ClinicDay } from '@clinicai/shared';
import {
  addMonths,
  clampDay,
  daysInMonth,
  formatLongDay,
  formatMonthName,
  formatMonthYear,
  formatShortDay,
  isDay,
  monthGrid,
  monthOf,
  toDay,
  weekdayIndex,
} from '../../lib/clinicTime';
import { cn } from './cn';

/**
 * The one date field (2026-12-03). Every date in the dashboard is chosen through this.
 *
 * The browser's own date input drew the operating system's calendar: square, grey, and in a
 * different type from everything around it. This is a button that shows the day, and a
 * calendar under it in the product's own look, as `Select` did for the dropdown.
 *
 * ─── THE VALUE IS THE NATIVE INPUT'S ───────────────────────────────────────────────────
 *
 * `yyyy-MM-dd` on the clinic's calendar, or "" for none, exactly what `<input type="date">`
 * produced, so no form schema and no request changed when the native input went. `today` is
 * passed in, already on the clinic's calendar, because the browser's today is the laptop's.
 *
 * ─── KEYBOARD, AS THE WAI-ARIA DATE PICKER DIALOG HAS IT ───────────────────────────────
 *
 * The button opens a dialog and focus moves to the chosen day, or today. The arrows move by a
 * day and a week, Page Up and Page Down by a month (with Shift, a year), Home and End to the
 * week's ends, and Enter or Space chooses. Escape closes and puts focus back on the button.
 * Tab cycles inside the calendar, as it does in any dialog. The heading opens a year list and
 * then the months, so a date of birth in 1960 is three choices rather than 800 clicks.
 *
 * ─── THE CALENDAR FLOATS IN THE BODY ───────────────────────────────────────────────────
 *
 * In a portal with fixed coordinates, as `Select`'s list is, because the booking sheet's body
 * scrolls and would clip it. Escape and Tab are taken on the window in capture, before the
 * sheet's own trap on the document sees them: otherwise one Escape would close both, and Tab
 * would be sent back into the sheet, behind the calendar.
 */

export type DatePickerProps = {
  /** `yyyy-MM-dd`, or "" for none. */
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Today on the clinic's calendar: marked in the grid and chosen by "Today". */
  readonly today: ClinicDay;
  /** What the date is, for the calendar's name: "Appointment date". */
  readonly label: string;
  /** The visible label's id. The button is named by it and by the day it shows. */
  readonly labelId?: string | undefined;
  readonly id?: string | undefined;
  readonly min?: ClinicDay | undefined;
  readonly max?: ClinicDay | undefined;
  readonly describedBy?: string | undefined;
  readonly invalid?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  /** False where a day is always needed, such as the agenda's. */
  readonly clearable?: boolean | undefined;
  readonly placeholder?: string | undefined;
  /** The button's look: border, radius, height, text. Layout and the icon are given. */
  readonly className: string;
};

type View = 'days' | 'months' | 'years';

const GAP = 4;
const EDGE = 8;
const YEARS_BACK = 120;
const YEARS_AHEAD = 10;

const WEEKDAYS = [
  ['Mo', 'Monday'],
  ['Tu', 'Tuesday'],
  ['We', 'Wednesday'],
  ['Th', 'Thursday'],
  ['Fr', 'Friday'],
  ['Sa', 'Saturday'],
  ['Su', 'Sunday'],
] as const;

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

/** Where the calendar sits. Measured geometry, not design values, hence an inline style. */
type Place = CSSProperties & { readonly ready: boolean };

const measure = (trigger: HTMLElement, panel: HTMLElement): Place => {
  const anchor = trigger.getBoundingClientRect();
  const height = panel.offsetHeight;
  const width = panel.offsetWidth;
  const below = window.innerHeight - anchor.bottom - GAP - EDGE;
  const above = anchor.top - GAP - EDGE;
  const left = Math.max(EDGE, Math.min(anchor.left, window.innerWidth - width - EDGE));
  const top =
    below >= height || below >= above
      ? Math.max(EDGE, Math.min(anchor.bottom + GAP, window.innerHeight - height - EDGE))
      : Math.max(EDGE, anchor.top - GAP - height);
  return { ready: true, left, top };
};

const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"])';

const headerButton =
  'grid size-9 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-default disabled:cursor-not-allowed disabled:opacity-40 max-md:size-10';

const choiceButton = (current: boolean): string =>
  cn(
    'h-9 rounded-lg font-semibold text-xs tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-40 max-md:h-10',
    current
      ? 'bg-accent text-inverse shadow-accent'
      : 'bg-surface-muted text-default hover:bg-accent-surface hover:text-accent',
  );

const dayButton = (state: {
  readonly selected: boolean;
  readonly today: boolean;
  readonly inMonth: boolean;
  readonly out: boolean;
}): string =>
  cn(
    'mx-auto grid size-9 place-items-center rounded-lg text-xs tabular-nums transition-colors max-md:size-10',
    state.selected && 'bg-accent font-semibold text-inverse shadow-accent',
    !state.selected && state.out && 'cursor-not-allowed text-subtle opacity-40',
    !state.selected && !state.out && state.inMonth && 'text-default hover:bg-accent-surface',
    !state.selected && !state.out && !state.inMonth && 'text-subtle hover:bg-surface-muted',
    !state.selected && state.today && 'font-bold text-accent ring-1 ring-accent/40 ring-inset',
  );

export const DatePicker = ({
  value,
  onChange,
  today,
  label,
  labelId,
  id,
  min,
  max,
  describedBy,
  invalid,
  disabled = false,
  clearable = true,
  placeholder = 'Choose a date',
  className,
}: DatePickerProps) => {
  const ownId = useId();
  const triggerId = id ?? ownId;
  const valueId = `${triggerId}-value`;
  const dialogId = `${triggerId}-calendar`;
  const titleId = `${triggerId}-title`;

  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const years = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);
  /** Bumped by every move, so focus returns to the day even when a bound keeps it put. */
  const [moves, setMoves] = useState(0);

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>('days');
  const [focused, setFocused] = useState<ClinicDay>(today);
  const [pickedYear, setPickedYear] = useState(() => monthOf(today).year);
  const [place, setPlace] = useState<Place>({ ready: false });

  const selected = isDay(value) ? value : undefined;
  const shown = monthOf(focused);
  const isOut = (day: ClinicDay): boolean =>
    (min !== undefined && day < min) || (max !== undefined && day > max);

  const go = (day: ClinicDay, nextView: View = 'days'): void => {
    moveFocus.current = true;
    setMoves((count) => count + 1);
    setFocused(clampDay(day, min, max));
    setView(nextView);
  };

  const show = (): void => {
    go(selected ?? today);
    setPlace({ ready: false });
    setOpen(true);
  };

  const close = (returnFocus: boolean): void => {
    setOpen(false);
    if (returnFocus) {
      trigger.current?.focus();
    }
  };

  const choose = (day: ClinicDay): void => {
    if (isOut(day)) {
      return;
    }
    close(true);
    if (day !== value) {
      onChange(day);
    }
  };

  const onGridKeyDown = (event: KeyboardEvent<HTMLTableElement>): void => {
    const weekday = weekdayIndex(focused);
    const step = event.shiftKey ? 12 : 1;
    const moves: Readonly<Record<string, ClinicDay>> = {
      ArrowLeft: addDays(focused, -1),
      ArrowRight: addDays(focused, 1),
      ArrowUp: addDays(focused, -7),
      ArrowDown: addDays(focused, 7),
      Home: addDays(focused, -weekday),
      End: addDays(focused, 6 - weekday),
      PageUp: addMonths(focused, -step),
      PageDown: addMonths(focused, step),
    };
    const next = moves[event.key];
    if (next !== undefined) {
      event.preventDefault();
      go(next);
    }
  };

  // Placed again when the view changes, because the year list is taller than the month.
  useLayoutEffect(() => {
    if (open && trigger.current !== null && panel.current !== null) {
      setPlace(measure(trigger.current, panel.current));
    }
  }, [open, view]);

  // Focus follows the keys, and lands on the day, year or month a view opens on.
  useLayoutEffect(() => {
    if (!open || !place.ready || !moveFocus.current || panel.current === null) {
      return;
    }
    moveFocus.current = false;
    const target = panel.current.querySelector<HTMLElement>(
      view === 'days' ? `[data-day="${focused}"]` : '[data-current="true"]',
    );
    target?.focus({ preventScroll: true });
    const list = years.current;
    if (view === 'years' && list !== null && target !== null) {
      list.scrollTop = target.offsetTop - list.clientHeight / 2;
    }
  }, [open, place.ready, view, focused, moves]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const inside = (target: EventTarget | null): boolean =>
      target instanceof Node &&
      (trigger.current?.contains(target) === true || panel.current?.contains(target) === true);

    const onPointerDown = (event: PointerEvent): void => {
      if (!inside(event.target)) {
        close(false);
      }
    };
    const onScroll = (event: Event): void => {
      if (!inside(event.target)) {
        close(false);
      }
    };
    const onResize = (): void => {
      close(false);
    };

    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      }
      const box = panel.current;
      if (event.key !== 'Tab' || box === null) {
        return;
      }
      if (!box.contains(document.activeElement)) {
        close(false);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const focusable = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const at = focusable.indexOf(document.activeElement as HTMLElement);
      const next = (at + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
      focusable[next]?.focus();
    };

    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const text = selected === undefined ? placeholder : formatShortDay(selected);
  const todayYear = monthOf(today).year;
  const firstYear =
    min === undefined ? Math.min(todayYear - YEARS_BACK, shown.year) : monthOf(min).year;
  const lastYear =
    max === undefined ? Math.max(todayYear + YEARS_AHEAD, shown.year) : monthOf(max).year;
  const previousMonth = monthOf(addMonths(focused, -1));
  const nextMonth = monthOf(addMonths(focused, 1));
  const { ready, ...geometry } = place;

  const monthOut = (year: number, month: number): boolean =>
    (min !== undefined && toDay(year, month, daysInMonth(year, month)) < min) ||
    (max !== undefined && toDay(year, month, 1) > max);

  return (
    <>
      <button
        ref={trigger}
        id={triggerId}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        aria-labelledby={labelId === undefined ? undefined : `${labelId} ${valueId}`}
        aria-label={labelId === undefined ? `${label}, ${text}` : undefined}
        aria-describedby={describedBy}
        aria-invalid={invalid === true ? true : undefined}
        disabled={disabled}
        onClick={() => {
          if (open) {
            close(false);
          } else {
            show();
          }
        }}
        className={cn(
          'flex min-w-0 cursor-pointer items-center gap-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60',
          open && 'border-accent ring-2 ring-accent/20',
          className,
        )}
      >
        <CalendarDays size={15} aria-hidden="true" className="shrink-0 text-muted" />
        <span
          id={valueId}
          className={cn(
            'min-w-0 flex-1 truncate tabular-nums',
            selected === undefined && 'text-subtle',
          )}
        >
          {text}
        </span>
      </button>

      {open &&
        createPortal(
          <div
            ref={panel}
            id={dialogId}
            role="dialog"
            aria-modal="true"
            aria-label={`${label}: choose a date`}
            style={geometry}
            className={cn(
              'fixed z-60 flex w-[304px] max-w-[calc(100vw-16px)] flex-col gap-2 rounded-2xl border border-border-chrome bg-surface p-3 shadow-popover',
              !ready && 'invisible',
            )}
          >
            <div className="flex items-center justify-between gap-1">
              {view === 'days' ? (
                <button
                  type="button"
                  aria-label="Previous month"
                  disabled={monthOut(previousMonth.year, previousMonth.month)}
                  onClick={() => {
                    setFocused(clampDay(addMonths(focused, -1), min, max));
                  }}
                  className={headerButton}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                </button>
              ) : (
                <span className="size-9 max-md:size-10" />
              )}
              <button
                type="button"
                id={titleId}
                aria-live="polite"
                aria-label={
                  view === 'days'
                    ? `${formatMonthYear(shown)}, choose month and year`
                    : view === 'months'
                      ? `${String(pickedYear)}, choose another year`
                      : 'Back to the days'
                }
                onClick={() => {
                  if (view === 'days') {
                    setPickedYear(shown.year);
                    go(focused, 'years');
                  } else if (view === 'months') {
                    go(focused, 'years');
                  } else {
                    go(focused);
                  }
                }}
                className="flex h-9 items-center gap-1 rounded-lg px-2.5 font-semibold text-default text-sm transition-colors hover:bg-surface-muted max-md:h-10"
              >
                {view === 'months' ? pickedYear : formatMonthYear(shown)}
                <ChevronDown
                  size={14}
                  aria-hidden="true"
                  className={cn('text-muted transition-transform', view !== 'days' && 'rotate-180')}
                />
              </button>
              {view === 'days' ? (
                <button
                  type="button"
                  aria-label="Next month"
                  disabled={monthOut(nextMonth.year, nextMonth.month)}
                  onClick={() => {
                    setFocused(clampDay(addMonths(focused, 1), min, max));
                  }}
                  className={headerButton}
                >
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              ) : (
                <span className="size-9 max-md:size-10" />
              )}
            </div>

            {view === 'days' && (
              <table
                role="grid"
                aria-labelledby={titleId}
                onKeyDown={onGridKeyDown}
                className="w-full table-fixed border-collapse"
              >
                <thead>
                  <tr>
                    {WEEKDAYS.map(([short, long]) => (
                      <th
                        key={short}
                        scope="col"
                        abbr={long}
                        className="pb-1 font-semibold text-[0.6875rem] text-subtle"
                      >
                        {short}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[0, 1, 2, 3, 4, 5].map((week) => (
                    <tr key={week}>
                      {monthGrid(shown)
                        .slice(week * 7, week * 7 + 7)
                        .map((day) => {
                          const isSelected = day === selected;
                          const out = isOut(day);
                          return (
                            <td
                              key={day}
                              role="gridcell"
                              aria-selected={isSelected}
                              className="p-0 py-px"
                            >
                              <button
                                type="button"
                                data-day={day}
                                tabIndex={day === focused ? 0 : -1}
                                aria-label={formatLongDay(day)}
                                aria-current={day === today ? 'date' : undefined}
                                aria-disabled={out ? true : undefined}
                                onClick={() => {
                                  choose(day);
                                }}
                                className={dayButton({
                                  selected: isSelected,
                                  today: day === today,
                                  inMonth: monthOf(day).month === shown.month,
                                  out,
                                })}
                              >
                                {Number(day.slice(8, 10))}
                              </button>
                            </td>
                          );
                        })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {view === 'years' && (
              <div
                ref={years}
                role="group"
                aria-label="Years"
                className="grid max-h-[264px] grid-cols-4 gap-1.5 overflow-y-auto p-0.5"
              >
                {Array.from({ length: lastYear - firstYear + 1 }, (_, index) => {
                  const year = lastYear - index;
                  return (
                    <button
                      key={year}
                      type="button"
                      data-current={year === shown.year}
                      aria-pressed={year === shown.year}
                      onClick={() => {
                        setPickedYear(year);
                        go(focused, 'months');
                      }}
                      className={choiceButton(year === shown.year)}
                    >
                      {year}
                    </button>
                  );
                })}
              </div>
            )}

            {view === 'months' && (
              <div
                role="group"
                aria-label={`Months of ${String(pickedYear)}`}
                className="grid grid-cols-3 gap-1.5 p-0.5"
              >
                {MONTHS.map((month) => {
                  const current = pickedYear === shown.year && month === shown.month;
                  const name = formatMonthName(month);
                  return (
                    <button
                      key={month}
                      type="button"
                      data-current={current || (pickedYear !== shown.year && month === 1)}
                      aria-label={`${name} ${String(pickedYear)}`}
                      aria-pressed={current}
                      disabled={monthOut(pickedYear, month)}
                      onClick={() => {
                        const day = Number(focused.slice(8, 10));
                        go(toDay(pickedYear, month, Math.min(day, daysInMonth(pickedYear, month))));
                      }}
                      className={choiceButton(current)}
                    >
                      {name.slice(0, 3)}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-between border-border-chrome border-t pt-2">
              {clearable ? (
                <button
                  type="button"
                  onClick={() => {
                    close(true);
                    if (value !== '') {
                      onChange('');
                    }
                  }}
                  className="h-9 rounded-lg px-2.5 font-semibold text-muted text-xs transition-colors hover:bg-surface-muted hover:text-default max-md:h-10"
                >
                  Clear
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                disabled={isOut(today)}
                onClick={() => {
                  choose(today);
                }}
                className="h-9 rounded-lg px-2.5 font-semibold text-accent text-xs transition-colors hover:bg-accent-surface disabled:cursor-not-allowed disabled:opacity-40 max-md:h-10"
              >
                Today
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};

const FIELD_LOOK = 'h-10 w-full rounded-md border bg-surface px-3 text-xs text-default';

/**
 * A labelled date picker with a hint and an error, wired as `Field` wires a text input: the
 * hint and then the error describe the button, and the error is announced as an alert.
 */
export const DateField = ({
  label,
  hint,
  error,
  ...picker
}: Omit<DatePickerProps, 'labelId' | 'id' | 'describedBy' | 'invalid' | 'className'> & {
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
}) => {
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const described = cn(hint !== undefined && hintId, error !== undefined && errorId);

  return (
    <div className="flex flex-col gap-1.5">
      <label id={labelId} htmlFor={id} className="font-semibold text-default text-xs">
        {label}
      </label>
      <DatePicker
        {...picker}
        id={id}
        label={label}
        labelId={labelId}
        describedBy={described.length > 0 ? described : undefined}
        invalid={error !== undefined}
        className={cn(FIELD_LOOK, error === undefined ? 'border-border' : 'border-danger')}
      />
      {hint !== undefined && (
        <small id={hintId} className="text-muted text-xs">
          {hint}
        </small>
      )}
      {error !== undefined && (
        <small id={errorId} role="alert" className="text-danger text-xs">
          {error}
        </small>
      )}
    </div>
  );
};
