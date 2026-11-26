import { cn } from './cn';

/**
 * A row of mutually exclusive choices as one pill, the selected one filled in ink: the
 * reference's "Front / 3/4 / Profile" and "12w / 6w / 4w". Radio semantics, because that is
 * what it is: one of several, and arrow keys are what a keyboard user expects.
 */
export const Segmented = <T extends string>({
  label,
  value,
  options,
  onChange,
  size = 'md',
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly onChange: (value: T) => void;
  readonly size?: 'sm' | 'md' | undefined;
}) => (
  <div
    role="radiogroup"
    aria-label={label}
    className="inline-flex items-center gap-0.5 rounded-full bg-surface-muted p-1"
  >
    {options.map((option) => {
      const selected = option.value === value;
      return (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={selected}
          tabIndex={selected ? 0 : -1}
          onClick={() => {
            onChange(option.value);
          }}
          onKeyDown={(event) => {
            const at = options.findIndex((candidate) => candidate.value === value);
            const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
            const next = options[(at + step + options.length) % options.length];
            if (step !== 0 && next !== undefined) {
              event.preventDefault();
              onChange(next.value);
            }
          }}
          className={cn(
            'rounded-full font-semibold transition-colors',
            size === 'sm' ? 'h-7 px-3 text-xs' : 'h-8 px-4 text-sm',
            selected
              ? 'bg-ink text-inverse shadow-control'
              : 'text-muted hover:bg-surface hover:text-default',
          )}
        >
          {option.label}
        </button>
      );
    })}
  </div>
);
