import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';
import { Spinner } from './Spinner';

/**
 * The only button in the product.
 *
 * Pills since the 2026-11-25 redesign. Five kinds: a filled accent primary, an outlined
 * secondary, a quiet ghost on the muted surface (the "Reschedule" beside a primary
 * "Confirm"), a filled ink for a strong action that is not the page's primary one, and a
 * filled danger for destructive confirmations.
 *
 * `type` DEFAULTS TO `button`, not to `submit`. HTML's own default is `submit`, which is
 * the wrong default inside a form: a button added for an unrelated purpose silently
 * becomes a second submit control. A button that submits says so.
 */

export type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'ink' | 'danger';

/**
 * `md` is the product chrome size; `lg` is the prototype's 46px form button.
 *
 * Two sizes, not a scale. A third would be a choice every author has to make and nothing
 * in the design needs one.
 */
export type ButtonSize = 'sm' | 'md' | 'lg';

export type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> & {
  readonly kind?: ButtonKind | undefined;
  readonly size?: ButtonSize | undefined;
  /** Shows a spinner, sets `aria-busy` and blocks activation. */
  readonly loading?: boolean | undefined;
  readonly fullWidth?: boolean | undefined;
  readonly children: ReactNode;
};

const BASE =
  'inline-flex items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap ' +
  'transition-colors disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Both heights come off the scale.
 *
 * `lg` was `h-[46px]`, an arbitrary value beside an `md` that already used `h-10`. Snapped
 * to `h-11` (44px), a two-pixel move, which is the same method docs/design-system.md used
 * for every type size it absorbed. Review finding M3.
 */
const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3.5 text-xs touch:h-10',
  md: 'h-10 px-[18px] text-sm',
  lg: 'h-11 px-6 text-base',
};

const KINDS: Record<ButtonKind, string> = {
  primary: 'bg-accent text-inverse shadow-accent hover:bg-accent-strong',
  secondary:
    'bg-surface text-default border border-border-chrome shadow-control hover:border-border-strong hover:bg-surface-muted',
  ghost: 'bg-surface-muted text-default hover:bg-border',
  ink: 'bg-ink text-inverse shadow-control hover:bg-ink-strong',
  danger: 'bg-danger text-inverse hover:brightness-95',
};

/** The same look for a link, so a link that reads as a button is still a link (ButtonLink). */
export const buttonClasses = (
  kind: ButtonKind = 'primary',
  size: ButtonSize = 'md',
  fullWidth = false,
): string => cn(BASE, SIZES[size], KINDS[kind], fullWidth && 'w-full');

export const Button = ({
  kind = 'primary',
  size = 'md',
  loading = false,
  fullWidth = false,
  type = 'button',
  disabled,
  children,
  ...rest
}: ButtonProps) => (
  <button
    {...rest}
    type={type}
    // Disabled while loading, so a double submit cannot happen through the button. The
    // client is single-flight too, because a button is not a control over the network.
    disabled={disabled === true || loading}
    aria-busy={loading || undefined}
    className={buttonClasses(kind, size, fullWidth)}
  >
    {loading && <Spinner />}
    {children}
  </button>
);
