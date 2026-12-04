import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from './cn';

/**
 * The one dropdown (2026-12-03). Every select in the dashboard draws through this.
 *
 * The browser's own select drew its list in the operating system's style: a blue highlighted
 * row and square corners, unlike every other surface here. This is the WAI-ARIA "select-only
 * combobox": a button that names the choice, and a listbox under it.
 *
 * ─── KEYBOARD, AS THE NATIVE SELECT HAS IT ─────────────────────────────────────────────
 *
 * Focus never leaves the button. `aria-activedescendant` points a screen reader at the row
 * the arrows are on, so the dialog's Tab trap and focus return keep working unchanged.
 * Closed: Enter, Space and the arrows open it. Open: the arrows, Home, End and Page keys
 * move, Enter or Space chooses, Escape and Tab close without choosing. Typing a letter jumps
 * to the next option that starts with it, open or closed.
 *
 * ─── THE LIST FLOATS IN THE BODY ───────────────────────────────────────────────────────
 *
 * Rendered in a portal with fixed coordinates, because the booking sheet's body scrolls and a
 * list positioned inside it would be clipped at its edge. It opens upward when there is more
 * room above, and closes when anything outside it scrolls, as a native select does, rather
 * than drifting away from the field it belongs to.
 */

export type SelectOption = { readonly value: string; readonly label: string };

export type SelectProps = {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: readonly SelectOption[];
  /** Shown, muted, when the value matches no option. */
  readonly placeholder?: string | undefined;
  readonly id?: string | undefined;
  /** The accessible name, when no `<label htmlFor>` points at `id`. */
  readonly ariaLabel?: string | undefined;
  readonly describedBy?: string | undefined;
  readonly invalid?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  /** The trigger's look: border, radius, height, text. Layout and the chevron are given. */
  readonly className: string;
  /** An icon before the text, such as the plus on "Add a service". */
  readonly icon?: ReactNode | undefined;
};

const GAP = 4;
const EDGE = 8;
const MAX_HEIGHT = 288;
const PAGE = 10;
const TYPEAHEAD_MS = 500;

/** Where the list sits. Measured geometry, not design values, hence an inline style. */
export type Place = CSSProperties & { readonly ready: boolean };

export const measure = (trigger: HTMLElement, list: HTMLElement): Place => {
  const anchor = trigger.getBoundingClientRect();
  const below = window.innerHeight - anchor.bottom - GAP - EDGE;
  const above = anchor.top - GAP - EDGE;
  const upward = below < Math.min(list.scrollHeight, MAX_HEIGHT) && above > below;
  const width = Math.max(anchor.width, list.offsetWidth);
  const left = Math.max(EDGE, Math.min(anchor.left, window.innerWidth - width - EDGE));

  return {
    ready: true,
    left,
    minWidth: anchor.width,
    maxHeight: Math.min(MAX_HEIGHT, Math.max(upward ? above : below, 120)),
    ...(upward ? { bottom: window.innerHeight - anchor.top + GAP } : { top: anchor.bottom + GAP }),
  };
};

export const Select = ({
  value,
  onChange,
  options,
  placeholder,
  id,
  ariaLabel,
  describedBy,
  invalid,
  disabled = false,
  className,
  icon,
}: SelectProps) => {
  const ownId = useId();
  const triggerId = id ?? ownId;
  const listId = `${triggerId}-list`;
  const optionId = (index: number): string => `${triggerId}-option-${String(index)}`;

  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });

  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [place, setPlace] = useState<Place>({ ready: false });

  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = options[selectedIndex];

  const show = (index: number): void => {
    setActive(Math.max(0, Math.min(index, options.length - 1)));
    setPlace({ ready: false });
    setOpen(true);
  };

  const close = (): void => {
    setOpen(false);
  };

  const choose = (index: number): void => {
    const option = options[index];
    close();
    if (option !== undefined && option.value !== value) {
      onChange(option.value);
    }
  };

  /** The next option whose label starts with what was typed in the last half second. */
  const typeahead = (key: string): number | undefined => {
    const now = Date.now();
    const text = (now - typed.current.at > TYPEAHEAD_MS ? '' : typed.current.text) + key;
    typed.current = { text: text.toLowerCase(), at: now };
    const from = open ? active : selectedIndex;
    // A repeated single letter cycles through the options that start with it.
    const start = text.length === 1 ? from + 1 : Math.max(from, 0);
    const ordered = [...options.slice(start), ...options.slice(0, start)];
    const found = ordered.find((option) =>
      option.label.toLowerCase().startsWith(typed.current.text),
    );
    return found === undefined ? undefined : options.indexOf(found);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const { key } = event;
    const last = options.length - 1;
    const current = open ? active : selectedIndex;

    const moves: Readonly<Record<string, number>> = {
      ArrowDown: open ? current + 1 : Math.max(current, 0),
      ArrowUp: open ? current - 1 : current < 0 ? last : current,
      Home: 0,
      End: last,
      PageDown: current + PAGE,
      PageUp: current - PAGE,
    };

    const move = moves[key];
    if (move !== undefined) {
      event.preventDefault();
      show(move);
      return;
    }

    if (key === 'Enter' || key === ' ') {
      // Handled here, not by the button's click, so Space's click on key-up cannot reopen it.
      event.preventDefault();
      if (open) {
        choose(active);
      } else {
        show(Math.max(selectedIndex, 0));
      }
      return;
    }

    if (open && key === 'Tab') {
      close();
      return;
    }

    if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const found = typeahead(key);
      if (found !== undefined) {
        if (open) {
          setActive(found);
        } else {
          choose(found);
        }
      }
    }
  };

  useLayoutEffect(() => {
    if (open && !place.ready && trigger.current !== null && list.current !== null) {
      setPlace(measure(trigger.current, list.current));
    }
  }, [open, place.ready]);

  // The row the keys are on stays in view as they move through a long list.
  useLayoutEffect(() => {
    const box = list.current;
    const row = box?.children[active];
    if (!open || box === null || !(row instanceof HTMLElement)) {
      return;
    }
    if (row.offsetTop < box.scrollTop) {
      box.scrollTop = row.offsetTop;
    } else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
    }
  }, [open, active, place.ready]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const inside = (target: EventTarget | null): boolean =>
      target instanceof Node &&
      (trigger.current?.contains(target) === true || list.current?.contains(target) === true);

    const onPointerDown = (event: PointerEvent): void => {
      if (!inside(event.target)) {
        close();
      }
    };
    const onScroll = (event: Event): void => {
      if (!inside(event.target)) {
        close();
      }
    };

    /**
     * ESCAPE ON THE WINDOW, IN CAPTURE. The dialog listens on the document in capture, which
     * runs before any React handler, so an Escape meant for the list would close the dialog
     * too. The window's capture runs first of all, so the list closes and the dialog stays.
     */
    const onEscape = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };

    window.addEventListener('keydown', onEscape, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onEscape, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const { ready, ...geometry } = place;

  return (
    <>
      <button
        ref={trigger}
        id={triggerId}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        aria-describedby={describedBy}
        aria-invalid={invalid === true ? true : undefined}
        disabled={disabled}
        onClick={() => {
          if (open) {
            close();
          } else {
            show(Math.max(selectedIndex, 0));
          }
        }}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => {
          if (event.key === ' ') {
            event.preventDefault();
          }
        }}
        className={cn(
          'flex min-w-0 cursor-pointer items-center gap-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60',
          open && 'border-accent ring-2 ring-accent/20',
          className,
        )}
      >
        {icon}
        <span
          className={cn(
            'min-w-0 flex-1 truncate',
            (selected === undefined || selected.value === '') && 'text-subtle',
          )}
        >
          {selected?.label ?? placeholder ?? ''}
        </span>
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={cn('shrink-0 text-muted transition-transform', open && 'rotate-180')}
        />
      </button>

      {open &&
        createPortal(
          <ul
            ref={list}
            id={listId}
            role="listbox"
            aria-labelledby={triggerId}
            tabIndex={-1}
            style={geometry}
            onMouseDown={(event) => {
              // Keeps focus on the button, where the keys and the screen reader expect it.
              event.preventDefault();
            }}
            className={cn(
              'fixed z-60 m-0 flex max-w-[min(360px,calc(100vw-16px))] list-none flex-col gap-0.5 overflow-y-auto rounded-xl border border-border-chrome bg-surface p-1 shadow-popover',
              !ready && 'invisible',
            )}
          >
            {options.map((option, index) => {
              const isSelected = index === selectedIndex;
              return (
                <li
                  key={option.value}
                  id={optionId(index)}
                  role="option"
                  aria-selected={isSelected}
                  onMouseMove={() => {
                    if (active !== index) {
                      setActive(index);
                    }
                  }}
                  onClick={() => {
                    choose(index);
                  }}
                  className={cn(
                    'flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm max-md:min-h-10',
                    index === active && 'bg-surface-muted',
                    isSelected ? 'font-semibold text-accent' : 'text-default',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  <Check
                    size={14}
                    aria-hidden="true"
                    className={cn('shrink-0', !isSelected && 'invisible')}
                  />
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </>
  );
};
