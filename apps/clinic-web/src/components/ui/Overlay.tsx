import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from './cn';

/**
 * The one overlay: a centred modal, in two widths.
 *
 * THE DRAWERS ARE GONE (the 2026-11-25 redesign). The appointment and call details were
 * right-hand drawers, a 500px column that squeezed a record with several sections into a
 * scroll. They are wide modals now, which hold those sections side by side. The behaviour a
 * user depends on is unchanged: a backdrop that dismisses, Escape that dismisses, focus moved
 * in on open and returned on close, and the page behind made inert to the keyboard.
 *
 * ─── THE ACCESSIBILITY CONTRACT, WHICH IS THE WHOLE REASON THIS IS A PRIMITIVE ──
 *
 *  - `role="dialog"` and `aria-modal`, labelled by its own heading, so a screen reader
 *    announces what opened rather than reading the page behind it.
 *  - FOCUS MOVES TO THE PANEL on open and RETURNS to the element that opened it on close.
 *    Without the return, dismissing a dialog drops focus to the top of the document and a
 *    keyboard user has to tab back through the sidebar to where they were.
 *  - Tab is TRAPPED inside the panel. A dialog a keyboard user can tab out of, into a page
 *    they cannot see, is a dialog they cannot use.
 *  - Escape closes. So does a click on the backdrop, but not a click inside the panel: the
 *    prototype stops propagation for exactly that reason.
 *  - `inert` on the rest of the page would be the modern way to do the trapping, and it is
 *    not used because the shell is not structured for it yet. The trap below is explicit
 *    instead, which is more code and the same behaviour.
 */

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export type OverlayProps = {
  /** Shown in the header and used as the dialog's accessible name. */
  readonly title: string;
  /** A short label above the title, as the prototype has it: "NEW APPOINTMENT". */
  readonly eyebrow?: string | undefined;
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** The row of buttons pinned to the bottom of the panel. */
  readonly footer?: ReactNode | undefined;
  /**
   * `wide` (1120px) for a record with sections, the booking sheet and the patient form;
   * `standard` (672px) for a short form. A size rather than a class name, so the two widths
   * stay the only two.
   *
   * WIDER, SO LESS SCROLLS (2026-11-26). At 880px and 576px the booking sheet and the patient
   * form scrolled on a laptop screen. The forms now lay their sections side by side at this
   * width, so they need less height.
   */
  readonly size?: 'standard' | 'wide' | undefined;
  /**
   * `columns`: the body does not scroll and the content's own columns do, so a record's
   * facts stay put while a long transcript beside them scrolls (from md up; a narrow screen
   * stacks the columns and scrolls the body as `body` does). The modal then takes its full
   * height, so the columns have a height to scroll within.
   */
  readonly scroll?: 'body' | 'columns' | undefined;
};

export const Overlay = ({
  title,
  eyebrow,
  onClose,
  children,
  footer,
  size = 'standard',
  scroll = 'body',
}: OverlayProps) => {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    opener.current = document.activeElement;

    const first = panel.current?.querySelector<HTMLElement>(FOCUSABLE);
    // The panel itself when it holds nothing focusable, so focus never stays behind it.
    (first ?? panel.current)?.focus();

    return () => {
      /**
       * Focus returns to whatever opened the dialog.
       *
       * The check is not defensive noise: the opener can legitimately be gone by now, for
       * instance when the row that held the button was removed by the save that closed the
       * dialog.
       */
      const previous = opener.current;
      if (previous instanceof HTMLElement && document.contains(previous)) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key !== 'Tab' || panel.current === null) {
        return;
      }

      const focusable = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = focusable[0];
      const last = focusable.at(-1);

      if (first === undefined || last === undefined) {
        return;
      }

      // Wraps at both ends, which is what makes it a trap rather than a nuisance.
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          'flex max-h-[min(92vh,900px)] w-full flex-col overflow-hidden rounded-[20px] bg-surface shadow-modal outline-none',
          size === 'wide' ? 'max-w-[1120px]' : 'max-w-2xl',
          scroll === 'columns' && 'md:h-[min(92vh,900px)]',
        )}
        // A click inside the panel must not reach the backdrop's dismiss handler.
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        {/*
         * The reference's header: a 12px accent eyebrow with wide tracking, a 22px bold
         * title, and a 34px close button on the chrome border.
         */}
        <div className="flex items-start justify-between gap-4 border-border-chrome border-b px-7 pt-6 pb-5">
          <div className="flex flex-col gap-1.5">
            {eyebrow !== undefined && (
              <span className="font-bold text-accent text-xs uppercase tracking-[1px]">
                {eyebrow}
              </span>
            )}
            <h2 className="m-0 font-bold text-xl text-default tracking-[-0.4px]">{title}</h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-muted text-muted hover:bg-border hover:text-default"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div
          className={cn(
            'min-h-0 flex-1 overflow-y-auto px-7',
            scroll === 'columns' ? 'py-6 md:overflow-hidden md:py-0' : 'py-6',
          )}
        >
          {children}
        </div>

        {footer !== undefined && (
          <div className="flex items-center justify-end gap-2.5 border-border-chrome border-t px-7 py-4">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
