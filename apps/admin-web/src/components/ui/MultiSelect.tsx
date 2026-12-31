import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from './cn';
import { measure, type Place, type SelectOption } from './Select';

/**
 * A dropdown that holds several choices (2026-12-04), first for a service's doctors.
 *
 * `Select`'s sibling, and drawn the same way: a button that names what is chosen and a list
 * floating in the body, placed by the same `measure`. The differences are the ones a
 * multi-select needs. The list is `aria-multiselectable`, choosing a row flips it and LEAVES
 * THE LIST OPEN so several can be picked in one go, and each row carries a filled blue tick box
 * so what is on reads at a glance.
 *
 * Keyboard, as `Select`: focus stays on the button and `aria-activedescendant` names the row.
 * Closed, Enter, Space and the arrows open it. Open, the arrows, Home and End move, Enter or
 * Space flips the row, and Escape or Tab close it.
 */
export const MultiSelect = ({
  values,
  onChange,
  options,
  placeholder,
  id,
  describedBy,
  disabled = false,
  allLabel,
}: {
  readonly values: readonly string[];
  readonly onChange: (values: readonly string[]) => void;
  readonly options: readonly SelectOption[];
  readonly placeholder: string;
  /** Point a `<label htmlFor>` at this, which names the button. */
  readonly id?: string | undefined;
  readonly describedBy?: string | undefined;
  readonly disabled?: boolean | undefined;
  /**
   * A first row that chooses every option, or clears them all when every one is on, and that
   * names the selection when everything is chosen ("All doctors").
   */
  readonly allLabel?: string | undefined;
}) => {
  const ownId = useId();
  const triggerId = id ?? ownId;
  const listId = `${triggerId}-list`;
  const optionId = (index: number): string => `${triggerId}-option-${String(index)}`;

  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<Place>({ ready: false });

  const chosen = options.filter((option) => values.includes(option.value));
  const everyone = options.length > 0 && chosen.length === options.length;
  // The "all" row is a row like the others, so the keys, ids and hover need no special case.
  const rows: readonly (SelectOption & { readonly all: boolean })[] = [
    ...(allLabel === undefined ? [] : [{ value: '', label: allLabel, all: true }]),
    ...options.map((option) => ({ ...option, all: false })),
  ];
  const last = rows.length - 1;
  const summary =
    chosen.length === 0
      ? placeholder
      : everyone && allLabel !== undefined
        ? allLabel
        : chosen.length <= 2
          ? chosen.map((option) => option.label).join(', ')
          : `${chosen[0]?.label ?? ''} and ${String(chosen.length - 1)} more`;

  const show = (index: number): void => {
    setActive(Math.max(0, Math.min(index, last)));
    setPlace({ ready: false });
    setOpen(true);
  };

  const flip = (index: number): void => {
    const row = rows[index];
    if (row === undefined) {
      return;
    }
    if (row.all) {
      onChange(everyone ? [] : options.map((option) => option.value));
      return;
    }
    onChange(
      values.includes(row.value)
        ? values.filter((value) => value !== row.value)
        : [...values, row.value],
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const moves: Readonly<Record<string, number>> = {
      ArrowDown: open ? active + 1 : active,
      ArrowUp: open ? active - 1 : active,
      Home: 0,
      End: last,
    };
    const move = moves[event.key];

    if (move !== undefined) {
      event.preventDefault();
      if (open) {
        setActive(Math.max(0, Math.min(move, last)));
      } else {
        show(move);
      }
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      // Handled here, not by the click, so Space's key-up click cannot close it again.
      event.preventDefault();
      if (open) {
        flip(active);
      } else {
        show(active);
      }
      return;
    }
    if (open && event.key === 'Tab') {
      setOpen(false);
    }
  };

  useLayoutEffect(() => {
    if (open && !place.ready && trigger.current !== null && list.current !== null) {
      setPlace(measure(trigger.current, list.current));
    }
  }, [open, place.ready]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const close = (): void => {
      setOpen(false);
    };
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
    // On the window in capture, as `Select` does, so Escape closes the list and not the dialog.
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
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? optionId(active) : undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        onClick={() => {
          if (open) {
            setOpen(false);
          } else {
            show(active);
          }
        }}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => {
          if (event.key === ' ') {
            event.preventDefault();
          }
        }}
        className={cn(
          'flex h-10 w-full min-w-0 cursor-pointer items-center gap-2 rounded-control border border-border-chrome bg-surface px-3.5 text-left text-sm shadow-control transition-colors hover:border-border-strong disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60 disabled:shadow-none',
          open && 'border-accent ring-2 ring-accent/20',
        )}
      >
        <span
          className={cn(
            'min-w-0 flex-1 truncate',
            chosen.length === 0 ? 'text-subtle' : 'text-default',
          )}
        >
          {summary}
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
            aria-multiselectable="true"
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
            {rows.map((option, index) => {
              const on = option.all ? everyone : values.includes(option.value);
              return (
                <li
                  key={option.all ? 'all' : option.value}
                  id={optionId(index)}
                  role="option"
                  aria-selected={on}
                  onMouseMove={() => {
                    if (active !== index) {
                      setActive(index);
                    }
                  }}
                  onClick={() => {
                    setActive(index);
                    flip(index);
                  }}
                  className={cn(
                    'flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-default text-sm max-md:min-h-10',
                    option.all && 'font-semibold',
                    index === active && 'bg-surface-muted',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'grid size-4 shrink-0 place-items-center rounded border transition-colors',
                      on
                        ? 'border-accent bg-accent text-inverse'
                        : 'border-border-strong bg-surface',
                    )}
                  >
                    {on && <Check size={12} strokeWidth={3} />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </>
  );
};
