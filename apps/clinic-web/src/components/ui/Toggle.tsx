import type { ComponentPropsWithRef } from 'react';
import { cn } from './cn';

/**
 * The one on/off control in the dashboard (2026-12-04): every yes-or-no setting is a toggle in
 * the accent blue, not a checkbox.
 *
 * IT IS STILL A NATIVE CHECKBOX, given `role="switch"` and drawn over. That keeps what a
 * hand-built button would have to re-implement: Space toggles it, a wrapping `<label>` names
 * it and clicking the label flips it, `register()` from React Hook Form binds it through
 * `ref`, and the global `:focus-visible` ring in tokens.css applies with no extra class.
 *
 * Put it inside a `<label>` with the text beside it, so the switch has an accessible name.
 */
export const Toggle = ({ className, ...input }: Omit<ComponentPropsWithRef<'input'>, 'type'>) => (
  <span className={cn('relative inline-flex h-5 w-9 shrink-0', className)}>
    <input
      type="checkbox"
      role="switch"
      className="peer absolute inset-0 m-0 cursor-pointer appearance-none rounded-full bg-border transition-colors checked:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
      {...input}
    />
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-0.5 left-0.5 size-4 rounded-full bg-surface shadow-control transition-transform peer-checked:translate-x-4 motion-reduce:transition-none"
    />
  </span>
);
