import { Select } from './Select';

/**
 * A filter as a rounded pill whose label is for assistive technology only.
 *
 * Beside `FilterSelect`, which prints an uppercase label above the control and so pushes a
 * row of filters onto a second line. Here the options say what the filter is ("All call
 * types", "All statuses"), and the accessible name stays, which is what the tests and a screen
 * reader use. Used by the call log and the appointment list (2026-11-30).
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
}) => (
  <Select
    ariaLabel={label}
    value={value}
    onChange={onChange}
    options={options}
    className="h-10 max-w-full rounded-full border border-border-chrome bg-surface pr-3.5 pl-4 font-medium text-default text-sm shadow-control hover:border-border-strong"
  />
);
