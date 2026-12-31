import type { ReactNode } from 'react';
import { cn } from '../../../components/ui/cn';

/** A ready answer to press: a usual week, a common service, a language. */
export const Chip = ({
  pressed,
  onClick,
  children,
}: {
  /** Given for a choice that stays on. Left out for one that only fills something in. */
  readonly pressed?: boolean | undefined;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) => (
  <button
    type="button"
    aria-pressed={pressed}
    onClick={onClick}
    className={cn(
      'min-h-10 rounded-full border px-4 font-semibold text-xs transition-colors',
      pressed === true
        ? 'border-accent bg-accent-surface text-accent-strong'
        : 'border-border-strong bg-surface text-default hover:border-accent hover:text-accent-strong',
    )}
  >
    {children}
  </button>
);
