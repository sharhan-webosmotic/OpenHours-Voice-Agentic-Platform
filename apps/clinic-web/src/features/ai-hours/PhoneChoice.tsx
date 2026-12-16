import { useId } from 'react';
import { Smartphone } from 'lucide-react';
import type { DeviceSummary } from '@clinicai/api-client';
import { ListSkeleton } from '../../components/ui/Skeleton';
import { Badge } from '../../components/ui/Table';
import { Toggle } from '../../components/ui/Toggle';
import { cn } from '../../components/ui/cn';
import { phoneTitle } from '../phones/SimCard';
import { phoneModel } from '../phones/phoneDetails';
import { useDevicesQuery } from '../phones/api';

/** One of the two answers to "which phones", drawn as a card around a native radio. */
const Option = ({
  name,
  checked,
  title,
  body,
  onChoose,
}: {
  readonly name: string;
  readonly checked: boolean;
  readonly title: string;
  readonly body: string;
  readonly onChoose: () => void;
}) => (
  <label
    className={cn(
      'flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors',
      checked ? 'border-accent bg-accent-surface' : 'border-border bg-surface hover:border-accent',
    )}
  >
    <input
      type="radio"
      name={name}
      checked={checked}
      onChange={onChoose}
      className="mt-0.5 size-4 shrink-0 accent-accent"
    />
    <span className="flex min-w-0 flex-col gap-0.5">
      <strong className="text-default text-sm">{title}</strong>
      <span className="text-muted text-xs">{body}</span>
    </span>
  </label>
);

/**
 * Which phones a window of AI hours is for (D-041): every phone, which a phone signed in later
 * also follows, or the phones chosen here, each with a toggle. Signed-out phones are listed
 * too, marked, and follow the hours once signed in again.
 */
export const PhoneChoice = ({
  allPhones,
  phoneIds,
  onChange,
}: {
  readonly allPhones: boolean;
  readonly phoneIds: readonly string[];
  readonly onChange: (allPhones: boolean, phoneIds: readonly string[]) => void;
}) => {
  const groupName = useId();
  const labelId = useId();
  const { data, isLoading, isError } = useDevicesQuery({});
  // Signed in first, as the Clinic phones tab lists them.
  const phones: readonly DeviceSummary[] = [...(data?.items ?? [])].sort(
    (a, b) => Number(b.signedIn) - Number(a.signedIn),
  );

  const toggle = (id: string) =>
    onChange(
      false,
      phoneIds.includes(id) ? phoneIds.filter((chosen) => chosen !== id) : [...phoneIds, id],
    );

  const list = () => {
    if (isError) {
      return <p className="m-0 text-danger text-sm">The phones could not be loaded.</p>;
    }
    if (isLoading || data === undefined) {
      return <ListSkeleton label="Loading the phones" rows={2} />;
    }
    if (phones.length === 0) {
      return (
        <p className="m-0 text-muted text-sm">
          No phone has signed in yet. Choose every phone, and each one follows these hours once it
          signs in.
        </p>
      );
    }
    return (
      <ul
        aria-label="Phones for these hours"
        className="m-0 flex max-h-56 list-none flex-col gap-1.5 overflow-y-auto p-0"
      >
        {phones.map((phone) => (
          <li key={phone.id}>
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 hover:border-accent">
              <span className="flex min-w-0 items-center gap-2.5">
                <Smartphone size={15} aria-hidden="true" className="shrink-0 text-muted" />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-semibold text-default text-sm">
                    {phoneTitle(phone)}
                  </span>
                  <span className="truncate text-muted text-xs">
                    {phoneModel(phone) ?? 'Model not reported'}
                  </span>
                </span>
                {!phone.signedIn && <Badge kind="neutral">Signed out</Badge>}
              </span>
              <Toggle
                checked={phoneIds.includes(phone.id)}
                onChange={() => toggle(phone.id)}
                aria-label={`Use these hours on ${phoneTitle(phone)}`}
              />
            </label>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="flex flex-col gap-2">
      <span id={labelId} className="flex items-center gap-1.5 font-semibold text-default text-xs">
        <Smartphone size={13} aria-hidden="true" />
        Which phones
      </span>
      <div role="radiogroup" aria-labelledby={labelId} className="flex flex-col gap-2 sm:flex-row">
        <Option
          name={groupName}
          checked={allPhones}
          title="All phones"
          body="Every clinic phone, including phones signed in later."
          onChoose={() => onChange(true, [])}
        />
        <Option
          name={groupName}
          checked={!allPhones}
          title="Chosen phones"
          body="Only the phones you pick below."
          onChoose={() => onChange(false, phoneIds)}
        />
      </div>
      {!allPhones && list()}
    </div>
  );
};
