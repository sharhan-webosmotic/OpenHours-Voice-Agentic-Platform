import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from './cn';

/**
 * The one overlay: a centred modal in two widths, or a drawer from the right.
 *
 * THE APPOINTMENT DRAWER IS BACK (2026-11-30), at the clinic's request: an appointment opens
 * beside the list it came from, and its actions open their own modals on top. Everything else
 * is a centred modal (the 2026-11-25 redesign). The behaviour a user depends on is the same
 * in both: a backdrop that dismisses, Escape that dismisses, focus moved in on open and
 * returned on close, and the page behind made inert to the keyboard.
 *
 * ─── STACKED OVERLAYS ───────────────────────────────────────────────────────────
 *
 * A modal can open over the drawer ("Mark as visited"). Each overlay renders into the body,
 * so neither is positioned inside the other, and a stack decides which one Escape and Tab
 * belong to: only the topmost answers. Without it one Escape closed both.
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

/** The open overlays, oldest first. Only the last one handles Escape and Tab. */
const stack: symbol[] = [];

export type OverlayProps = {
  /** Shown in the header and used as the dialog's accessible name. */
  readonly title: string;
  /** A short label above the title, as the prototype has it: "NEW APPOINTMENT". */
  readonly eyebrow?: string | undefined;
  /** A line under the title, such as a link to the record it belongs to. */
  readonly subtitle?: ReactNode | undefined;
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
  /** `drawer`: full height at the right edge, for a record opened beside its list. */
  readonly placement?: 'center' | 'drawer' | undefined;
};

export const Overlay = ({
  title,
  eyebrow,
  subtitle,
  onClose,
  children,
  footer,
  size = 'standard',
  scroll = 'body',
  placement = 'center',
}: OverlayProps) => {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const id = useRef(Symbol('overlay'));

  useEffect(() => {
    const own = id.current;
    stack.push(own);
    /**
     * ONE SCROLLBAR (2026-11-30). The page behind stops scrolling while any overlay is open,
     * so the drawer's own scroll is the only one, and it comes back when the last one closes.
     */
    document.documentElement.classList.add('overflow-hidden');
    return () => {
      stack.splice(stack.indexOf(own), 1);
      if (stack.length === 0) {
        document.documentElement.classList.remove('overflow-hidden');
      }
    };
  }, []);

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
      // An overlay with another open above it leaves the keys to that one.
      if (stack.at(-1) !== id.current) {
        return;
      }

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

  const drawer = placement === 'drawer';

  return createPortal(
    <div
      className={cn(
        'fixed inset-0 z-50 flex bg-scrim backdrop-blur-[3px]',
        drawer ? 'items-stretch justify-end' : 'items-center justify-center p-4',
      )}
      onClick={onClose}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          'flex w-full flex-col overflow-hidden bg-surface shadow-modal outline-none',
          drawer
            ? 'h-full max-w-[620px] rounded-l-[24px]'
            : cn(
                'max-h-[min(92vh,900px)] rounded-[20px]',
                size === 'wide' ? 'max-w-[1120px]' : 'max-w-2xl',
                scroll === 'columns' && 'md:h-[min(92vh,900px)]',
              ),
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
            {subtitle}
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
    </div>,
    document.body,
  );
};
