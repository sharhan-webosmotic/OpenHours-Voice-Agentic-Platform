import { useId } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * A filter as a rounded pill whose label is for assistive technology only.
 *
 * LOCAL TO CALLS, on purpose. The shared `FilterSelect` prints an uppercase label above the
 * control, which pushes the call log's filters onto a second line under the search box. The
 * options already say what the filter is ("All call types", "All outcomes"), so the visible
 * label repeated it; the accessible name stays, which is what the tests and a screen reader
 * use.
 */
export const PillSelect = ({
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
    <div className="relative">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="h-10 cursor-pointer appearance-none rounded-full border border-border-chrome bg-surface pr-9 pl-4 font-medium text-default text-sm shadow-control hover:border-border-strong"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={15}
        aria-hidden="true"
        className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3.5 text-muted"
      />
    </div>
  );
};
