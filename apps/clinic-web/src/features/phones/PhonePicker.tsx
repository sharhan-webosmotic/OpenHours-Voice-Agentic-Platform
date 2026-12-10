import { useState } from 'react';
import { CircleAlert, CircleCheck, CircleX, Smartphone, type LucideIcon } from 'lucide-react';
import type { DeviceSim, DeviceSummary } from '@clinicai/api-client';
import { Card, Chip } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Table';
import { SearchInput } from '../../components/ui/Toolbar';
import { cn } from '../../components/ui/cn';
import { FORWARDING, phoneModel } from './aiHours';
import { ListPager, usePage } from './ListPager';
import { phoneTitle } from './SimCard';

/** Phones per page. Past this many the list pages, and a search box earns its place. */
const PAGE_SIZE = 5;

/** Each forwarding state as an icon as well as a colour, so it reads without the colour. */
const SIM_STATE: Record<
  DeviceSim['forwardingStatus'],
  { readonly Icon: LucideIcon; readonly tone: string }
> = {
  VERIFIED: { Icon: CircleCheck, tone: 'bg-success-surface text-success' },
  SET_NOT_TESTED: { Icon: CircleAlert, tone: 'bg-warning-surface text-warning' },
  NOT_SET: { Icon: CircleX, tone: 'bg-danger-surface text-danger' },
};

const SimPill = ({ sim }: { readonly sim: DeviceSim }) => {
  const { Icon, tone } = SIM_STATE[sim.forwardingStatus];
  return (
    <span
      className={cn(
        'inline-flex h-5 max-w-full items-center gap-1 rounded-full px-1.5 font-semibold text-[0.625rem]',
        tone,
      )}
    >
      <Icon size={11} aria-hidden="true" className="shrink-0" />
      <span className="truncate">
        SIM {sim.slot}
        {sim.carrierName !== null && ` ${sim.carrierName}`}
      </span>
      <span className="sr-only">: {FORWARDING[sim.forwardingStatus].label}</span>
    </span>
  );
};

const matches = (phone: DeviceSummary, query: string): boolean => {
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return true;
  }
  return [
    phone.label,
    phoneModel(phone),
    ...phone.sims.flatMap((sim) => [sim.carrierName, sim.simName, sim.phoneNumber]),
  ].some((value) => value?.toLowerCase().includes(needle) === true);
};

const PhoneRow = ({
  phone,
  selected,
  onSelect,
}: {
  readonly phone: DeviceSummary;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) => {
  const sims = phone.sims.filter((sim) => !sim.removed);
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
        selected ? 'bg-accent-surface ring-1 ring-accent' : 'hover:bg-surface-muted',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'relative mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg',
          selected ? 'bg-accent text-inverse' : 'bg-surface-muted text-muted',
        )}
      >
        <Smartphone size={16} />
        <span
          className={cn(
            '-right-0.5 -bottom-0.5 absolute size-2.5 rounded-full ring-2 ring-surface',
            phone.signedIn ? 'bg-success' : 'bg-border-strong',
          )}
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center justify-between gap-2">
          <strong className="truncate font-semibold text-default text-sm">
            {phoneTitle(phone)}
          </strong>
          {!phone.signedIn && <Badge kind="neutral">Signed out</Badge>}
        </span>
        <span className="truncate text-muted text-xs">
          {[phoneModel(phone), `${String(phone.aiHoursCount)} AI hours`]
            .filter((part) => part !== null)
            .join(' · ')}
        </span>
        {sims.length > 0 && (
          <span className="flex flex-wrap gap-1">
            {sims.map((sim) => (
              <SimPill key={sim.id} sim={sim} />
            ))}
          </span>
        )}
      </span>
    </button>
  );
};

/**
 * Every phone signed in to CallFlow, as a list beside the chosen phone (D-034).
 *
 * A PAGED COLUMN, NOT A GRID OF TILES. Tiles pushed the chosen phone further down the page
 * with every phone added. Five to a page keeps the list, the phone and its hours on screen
 * together however many phones there are, with no scrolling inside the list. The page opens
 * on the chosen phone. Working phones come first, and each row carries what the
 * owner looks for first: is it signed in, and does each SIM's forwarding work.
 *
 * SEARCHED IN THE BROWSER. The list is the first page of up to 100 phones, which is already
 * on screen, so filtering it needs no request. Beyond 100 the note below the list says so.
 */
export const PhonePicker = ({
  phones,
  selectedId,
  onSelect,
  truncated,
}: {
  readonly phones: readonly DeviceSummary[];
  readonly selectedId: string | undefined;
  readonly onSelect: (id: string) => void;
  readonly truncated: boolean;
}) => {
  const [query, setQuery] = useState('');
  const found = phones.filter((phone) => matches(phone, query));
  // Working phones first, so the ones that matter are on the first page.
  const ordered = [
    ...found.filter((phone) => phone.signedIn),
    ...found.filter((phone) => !phone.signedIn),
  ];
  const { page, pageCount, setPage, first, shown } = usePage(
    ordered,
    PAGE_SIZE,
    ordered.findIndex((phone) => phone.id === selectedId),
  );
  const signedIn = phones.filter((phone) => phone.signedIn).length;
  const groupSize = (inGroup: boolean) =>
    found.filter((phone) => phone.signedIn === inGroup).length;

  return (
    <Card padded={false} className="flex min-w-0 flex-col overflow-hidden lg:sticky lg:top-4">
      <div className="flex flex-col gap-3 border-border border-b p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="m-0 font-semibold text-[0.9375rem] text-default">Phones</h3>
          <Chip>
            {String(signedIn)} of {String(phones.length)} signed in
          </Chip>
        </div>
        {phones.length > PAGE_SIZE && (
          <SearchInput
            label="Search phones"
            placeholder="Name, model, network or number"
            value={query}
            onChange={(value) => {
              setQuery(value);
              setPage(0);
            }}
          />
        )}
      </div>
      <div className="p-2">
        {shown.length === 0 ? (
          <p className="m-0 px-3 py-6 text-center text-muted text-sm">
            No phone matches “{query.trim()}”.
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Phones">
            {shown.flatMap((phone, index) => {
              const startsGroup = index === 0 || shown[index - 1]?.signedIn !== phone.signedIn;
              const row = (
                <li key={phone.id}>
                  <PhoneRow
                    phone={phone}
                    selected={phone.id === selectedId}
                    onSelect={() => onSelect(phone.id)}
                  />
                </li>
              );
              return startsGroup
                ? [
                    <li
                      key={phone.signedIn ? 'signed-in' : 'signed-out'}
                      aria-hidden="true"
                      className="px-3 pt-2 pb-1 font-semibold text-[0.6875rem] text-subtle uppercase tracking-wide"
                    >
                      {`${phone.signedIn ? 'Signed in' : 'Signed out'} · ${String(groupSize(phone.signedIn))}`}
                    </li>,
                    row,
                  ]
                : [row];
            })}
          </ul>
        )}
      </div>
      {pageCount > 1 && (
        <div className="border-border border-t px-4 py-3">
          <ListPager
            label="phones"
            first={first}
            shownCount={shown.length}
            total={ordered.length}
            page={page}
            pageCount={pageCount}
            onPage={setPage}
          />
        </div>
      )}
      {truncated && (
        <p className="m-0 border-border border-t px-4 py-3 text-muted text-xs">
          Showing the {String(phones.length)} most recently added phones.
        </p>
      )}
    </Card>
  );
};
