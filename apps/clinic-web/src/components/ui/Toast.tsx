import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { cn } from './cn';

/**
 * The confirmation after something the user did: "Appointment rescheduled", or the server's
 * sentence when it refused.
 *
 * WHY A TOAST AND NOT THE INLINE ALERT. Most actions here close the dialog they started in, and
 * an Alert inside that dialog closes with it, so a successful save used to say nothing at all.
 * A toast lives above the screens, in the provider, and outlasts the dialog. Field errors stay
 * beside their fields: a toast says what happened, the form says which field to fix.
 *
 * NEVER PATIENT DATA. The text is shown on a reception screen that a waiting patient can read,
 * so callers write "Patient updated", never the patient's name, phone or notes.
 *
 * HOW IT IS ANNOUNCED. Two live regions stay mounted from the start, because a region inserted
 * together with its text is announced unreliably. Successes go to a polite region, which waits
 * for a pause. Errors go to an assertive one, because a refused save is what the user is waiting
 * to hear. The regions carry `aria-live` and not `role="status"` / `role="alert"`: two empty
 * roles on every screen would make each screen's own `getByRole('alert')` ambiguous, and the
 * announcement is the same. Tests find a toast inside the "Notifications" landmark instead.
 * Each toast also carries a text label, so status is never colour alone.
 *
 * HOW LONG IT STAYS. A success closes itself after five seconds, and the clock stops while the
 * pointer or keyboard focus is on it. An error stays until dismissed: a failure that vanished
 * while the receptionist was on the phone is a failure nobody saw.
 *
 * Kept in React state, not in the Redux store: a toast is a few seconds of one screen's
 * feedback, which is not the shared client state `uiSlice` is reserved for.
 */

export type ToastKind = 'success' | 'error';

type ToastItem = {
  readonly id: number;
  readonly kind: ToastKind;
  readonly message: string;
};

export type Toasts = {
  readonly success: (message: string) => void;
  readonly error: (message: string) => void;
};

/** How long a success stays, in milliseconds. */
export const SUCCESS_TOAST_MS = 5000;

/** More than this and the oldest goes: a stack taller than three hides the screen it reports on. */
export const MAX_TOASTS = 3;

const ToastContext = createContext<Toasts | undefined>(undefined);

const KINDS: Record<
  ToastKind,
  { readonly box: string; readonly label: string; readonly Icon: typeof CircleCheck }
> = {
  success: { box: 'border-success-surface text-success', label: 'Done', Icon: CircleCheck },
  error: { box: 'border-danger-surface text-danger', label: 'Error', Icon: CircleAlert },
};

const ToastCard = ({
  toast,
  onDismiss,
}: {
  readonly toast: ToastItem;
  readonly onDismiss: (id: number) => void;
}) => {
  const [paused, setPaused] = useState(false);
  const style = KINDS[toast.kind];

  useEffect(() => {
    if (toast.kind !== 'success' || paused) {
      return undefined;
    }

    // Restarted in full after a pause, so a toast someone looked at is not gone the moment
    // they look away.
    const timer = setTimeout(() => {
      onDismiss(toast.id);
    }, SUCCESS_TOAST_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [toast.id, toast.kind, paused, onDismiss]);

  return (
    <div
      className={cn(
        'pointer-events-auto flex items-start gap-3 rounded-xl border bg-surface px-4 py-3 shadow-popover',
        style.box,
      )}
      onMouseEnter={() => {
        setPaused(true);
      }}
      onMouseLeave={() => {
        setPaused(false);
      }}
      onFocus={() => {
        setPaused(true);
      }}
      onBlur={() => {
        setPaused(false);
      }}
    >
      <style.Icon aria-hidden="true" size={18} className="mt-0.5 shrink-0" />
      <p className="m-0 min-w-0 flex-1 text-default text-sm">
        <strong className="font-semibold">{style.label}: </strong>
        {toast.message}
      </p>
      <button
        type="button"
        aria-label="Dismiss notification"
        className="-my-1 -mr-2 grid size-10 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-muted md:size-8"
        onClick={() => {
          onDismiss(toast.id);
        }}
      >
        <X aria-hidden="true" size={16} />
      </button>
    </div>
  );
};

const Region = ({
  kind,
  toasts,
  onDismiss,
}: {
  readonly kind: ToastKind;
  readonly toasts: readonly ToastItem[];
  readonly onDismiss: (id: number) => void;
}) => (
  <div aria-live={kind === 'error' ? 'assertive' : 'polite'} className="flex flex-col gap-2">
    {toasts
      .filter((toast) => toast.kind === kind)
      .map((toast) => (
        <ToastCard key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
  </div>
);

export const ToastProvider = ({ children }: { readonly children: ReactNode }) => {
  const [toasts, setToasts] = useState<readonly ToastItem[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const show = useCallback((kind: ToastKind, message: string) => {
    nextId.current += 1;
    const id = nextId.current;

    setToasts((current) => {
      // The same sentence twice (a double save) is one toast, shown afresh, not two.
      const others = current.filter((toast) => toast.kind !== kind || toast.message !== message);
      return [{ id, kind, message }, ...others].slice(0, MAX_TOASTS);
    });
  }, []);

  const value = useMemo<Toasts>(
    () => ({
      success: (message) => {
        show('success', message);
      },
      error: (message) => {
        show('error', message);
      },
    }),
    [show],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <section
        aria-label="Notifications"
        className="pointer-events-none fixed inset-x-3 bottom-3 z-70 flex flex-col gap-2 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-96"
      >
        <Region kind="error" toasts={toasts} onDismiss={dismiss} />
        <Region kind="success" toasts={toasts} onDismiss={dismiss} />
      </section>
    </ToastContext.Provider>
  );
};

/** `toast.success('Service added')`, `toast.error(errorMessage(caught, 'Not saved.'))`. */
export const useToast = (): Toasts => {
  const toasts = useContext(ToastContext);

  if (toasts === undefined) {
    throw new Error('useToast is used outside ToastProvider, which the app mounts');
  }

  return toasts;
};
