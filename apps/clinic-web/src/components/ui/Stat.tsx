import type { ReactNode } from 'react';
import { cn } from './cn';

/**
 * A figure with its label, the reference's "Current 78 / Baseline 52 / Change +50%".
 * `tone` colours the value only when the value itself is the status (a fall in no-shows).
 */
export const Stat = ({
  label,
  value,
  hint,
  tone = 'default',
  size = 'md',
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly hint?: ReactNode | undefined;
  readonly tone?: 'default' | 'muted' | 'success' | 'danger' | undefined;
  readonly size?: 'md' | 'lg' | undefined;
}) => (
  <div className="flex min-w-0 flex-col gap-1">
    <span className="text-muted text-xs">{label}</span>
    <span
      className={cn(
        'font-bold tabular-nums tracking-[-0.6px]',
        size === 'lg' ? 'text-2xl' : 'text-xl',
        tone === 'muted' && 'text-subtle',
        tone === 'success' && 'text-success',
        tone === 'danger' && 'text-danger',
        tone === 'default' && 'text-default',
      )}
    >
      {value}
    </span>
    {hint !== undefined && <span className="text-muted text-xs">{hint}</span>}
  </div>
);

/** A label on the left and a value on the right, divided by a hairline: "Hydration 58". */
export const MetricRow = ({
  label,
  value,
  aside,
}: {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly aside?: ReactNode | undefined;
}) => (
  <div className="flex items-center justify-between gap-3 border-border-chrome border-b py-3 last:border-b-0">
    <span className="min-w-0 text-muted text-sm">{label}</span>
    <span className="flex shrink-0 items-center gap-2.5">
      <span className="font-semibold text-default text-sm tabular-nums">{value}</span>
      {aside}
    </span>
  </div>
);
