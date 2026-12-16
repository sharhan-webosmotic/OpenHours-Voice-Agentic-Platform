import { Search } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cn } from './cn';
import { DatePicker } from './DatePicker';
import { Select } from './Select';

/**
 * The filter row that sits above every list in the prototype.
 *
 * Appointments, Patients and Call History all have the same arrangement: a search box on
 * the left, filters beside it, and the primary action on the right. One component, so the
 * three cannot drift apart by a few pixels each.
 */
export const Toolbar = ({
  children,
  action,
}: {
  readonly children: ReactNode;
  /** The primary action, pinned right. */
  readonly action?: ReactNode | undefined;
}) => (
  <div className="flex flex-wrap items-end justify-between gap-3">
    <div className="flex flex-wrap items-end gap-3">{children}</div>
    {action !== undefined && <div className="flex items-center gap-3">{action}</div>}
  </div>
);

/**
 * The search box, with its label attached and visually hidden.
 *
 * HIDDEN, NOT ABSENT. The prototype shows a magnifier and a placeholder, and a placeholder
 * is not a label: it disappears as soon as anybody types, and a screen reader may not
 * announce it at all. The label is there and `sr-only`, which keeps the design and the
 * accessible name.
 */
export const SearchInput = ({
  label,
  value,
  onChange,
  placeholder,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder: string;
}) => {
  const id = useId();

  return (
    <div className="flex min-w-0 flex-col gap-1.5 max-sm:w-full">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <div className="relative">
        <Search
          size={14}
          aria-hidden="true"
          className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 text-subtle"
        />
        <input
          id={id}
          type="search"
          value={value}
          placeholder={placeholder}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          className="h-10 w-72 max-w-full rounded-full max-sm:w-full border border-border-chrome bg-surface pr-4 pl-9 text-sm text-default shadow-control placeholder:text-subtle"
        />
      </div>
    </div>
  );
};

/**
 * A filter control: a labelled select whose label is visible, as the prototype has it.
 *
 * Separate from `Field`'s select because a filter is not a form field: it has no error
 * state, no hint and no validation, and reusing the form control would mean carrying three
 * unused props through every filter on every screen.
 */
export const FilterSelect = ({
  label,
  value,
  onChange,
  options,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}) => {
  const id = useId();

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]"
      >
        {label}
      </label>
      <Select
        id={id}
        value={value}
        onChange={onChange}
        options={options}
        className="h-10 rounded-full border border-border-chrome bg-surface pr-3.5 pl-4 text-sm text-default shadow-control"
      />
    </div>
  );
};

/** A labelled date filter, used by the agenda, the call history and the reschedule sheet. */
export const DateInput = ({
  label,
  value,
  onChange,
  today,
  min,
  clearable = true,
  hideLabel = false,
  placeholder = 'Any date',
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Today on the clinic's calendar, which the picker marks. */
  readonly today: string;
  readonly min?: string | undefined;
  readonly clearable?: boolean | undefined;
  readonly hideLabel?: boolean | undefined;
  /** What an empty picker says. "From date" and "To date" tell a range's two ends apart. */
  readonly placeholder?: string | undefined;
}) => {
  const id = useId();
  const labelId = `${id}-label`;

  return (
    <div className="flex flex-col gap-1.5">
      <label
        id={labelId}
        htmlFor={id}
        className={cn(
          hideLabel
            ? 'sr-only'
            : 'font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]',
        )}
      >
        {label}
      </label>
      <DatePicker
        id={id}
        label={label}
        labelId={labelId}
        value={value}
        today={today}
        min={min}
        clearable={clearable}
        placeholder={placeholder}
        onChange={onChange}
        className="h-10 min-w-[160px] rounded-full border border-border-chrome bg-surface px-4 text-sm text-default shadow-control"
      />
    </div>
  );
};

/**
 * The cursor pager the prototype shows under a table.
 *
 * CURSOR, NOT PAGE NUMBERS, because the API is cursor-paginated: a page number would need a
 * total count the API deliberately does not produce, since counting a clinic's whole patient
 * list on every page view is the query that gets slower as the product succeeds.
 */
export const Pager = ({
  page,
  hasNext,
  busy,
  onPrevious,
  onNext,
}: {
  readonly page: number;
  readonly hasNext: boolean;
  readonly busy: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
}) => (
  <div className="mt-4 flex items-center gap-3">
    <button
      type="button"
      disabled={page === 1 || busy}
      onClick={onPrevious}
      className="h-9 rounded-full border border-border-chrome bg-surface px-4 font-semibold text-xs text-default shadow-control hover:border-border-strong disabled:cursor-not-allowed disabled:opacity-50 max-md:h-10"
    >
      Previous
    </button>
    <button
      type="button"
      disabled={!hasNext || busy}
      onClick={onNext}
      className="h-9 rounded-full border border-border-chrome bg-surface px-4 font-semibold text-xs text-default shadow-control hover:border-border-strong disabled:cursor-not-allowed disabled:opacity-50 max-md:h-10"
    >
      Next
    </button>
    <span className="text-xs text-muted" aria-live="polite">
      Page {page}
      {busy && ', loading'}
    </span>
  </div>
);
