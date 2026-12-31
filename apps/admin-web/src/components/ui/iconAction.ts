import { cn } from './cn';

/** The look of an icon that opens or removes a row. It always carries an `aria-label`. */
export const iconAction = (kind: 'default' | 'danger' = 'default'): string =>
  cn(
    'inline-grid size-9 touch:size-10 place-items-center rounded-full transition-colors',
    kind === 'danger'
      ? 'text-danger hover:bg-danger-surface'
      : 'text-accent-strong hover:bg-accent-surface',
  );
