import { cn } from './cn';

/**
 * An indeterminate activity indicator: a faint ring with a rounded arc turning on it.
 *
 * `aria-hidden`, always, with no exception. A spinner conveys "something is happening",
 * which the thing that owns the wait must already be announcing: a button says
 * `aria-busy`, a region says `aria-live`. Letting the spinner speak too produces two
 * announcements for one event. For a wait with no owner, use `Loading`, which announces.
 *
 * In the current colour, so it takes the colour of what holds it: white on a primary button,
 * the accent in `Loading`. 16px unless the class says otherwise.
 *
 * CSS, NOT SVG ANIMATION (2026-12-04). It turns with `animate-spin`, and stands still under a
 * reduced-motion preference: the global rule in tokens.css shortens every animation to almost
 * nothing, which on an endless turn is a flicker, not a stillness. Whoever owns the wait still
 * says so in words.
 */
export const Spinner = ({ className }: { readonly className?: string | undefined }) => (
  <svg
    aria-hidden="true"
    className={cn('size-4 shrink-0 animate-spin motion-reduce:animate-none', className)}
    viewBox="0 0 24 24"
    fill="none"
  >
    <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeOpacity="0.18" strokeWidth="2.5" />
    <path
      d="M21.5 12A9.5 9.5 0 0 0 12 2.5"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
    />
  </svg>
);
