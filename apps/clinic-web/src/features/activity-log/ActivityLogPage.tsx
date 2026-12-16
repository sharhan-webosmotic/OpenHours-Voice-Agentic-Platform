import { useState } from 'react';
import { X } from 'lucide-react';
import type { ChangeEntry } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { ListSkeleton } from '../../components/ui/Skeleton';
import { DateInput, Pager } from '../../components/ui/Toolbar';
import { PillSelect } from '../../components/ui/PillSelect';
import { clinicDay, clinicToday, formatDayHeading } from '../../lib/clinicTime';
import { errorMessage } from '../../lib/problem';
import { useClinic } from '../clinic/api';
import { ActivityEntry } from './ActivityEntry';
import { useChangeHistoryQuery } from './api';
import { SECTION_OPTIONS } from './describe';
import { useLive } from '../../lib/live';

/**
 * The Activity log (D-044): every record added, changed or removed in the clinic, newest
 * first, with who did it, their email, the IP address and browser it came from, and each value
 * before and after. One save is one entry: a doctor's hours saved again read as the days that
 * moved. The clinic owner's alone, and read only: nothing here changes the history.
 */

const PAGE_SIZE = 30;

type Person = { readonly userId: string; readonly name: string };

/** Entries in clinic-local days, in the order they came: newest day first. */
const byDay = (
  items: readonly ChangeEntry[],
  timeZone: string,
): readonly { readonly day: string; readonly entries: readonly ChangeEntry[] }[] => {
  const days: { day: string; entries: ChangeEntry[] }[] = [];
  for (const entry of items) {
    const day = clinicDay(entry.changedAt, timeZone);
    const last = days.at(-1);
    if (last?.day === day) {
      last.entries.push(entry);
    } else {
      days.push({ day, entries: [entry] });
    }
  }
  return days;
};

export const ActivityLogPage = () => {
  const { data: clinic, isLoading: clinicLoading } = useClinic();
  const timeZone = clinic?.organisation.timezone ?? 'UTC';

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [section, setSection] = useState('');
  const [person, setPerson] = useState<Person | undefined>(undefined);
  const [cursors, setCursors] = useState<readonly (string | undefined)[]>([undefined]);

  /** Every filter change starts again from the newest entry. */
  const restart = (): void => {
    setCursors([undefined]);
  };

  // The newest page re-reads on its own (lib/live.ts); an older page holds still while read.
  const live = useLive();
  const { data, isLoading, isFetching, isError, error, refetch } = useChangeHistoryQuery(
    {
      ...(from === '' ? {} : { from }),
      ...(to === '' ? {} : { to }),
      ...(section === '' ? {} : { section }),
      ...(person === undefined ? {} : { actorUserId: person.userId }),
      ...(cursors.at(-1) === undefined ? {} : { cursor: cursors.at(-1) }),
      limit: PAGE_SIZE,
    },
    {
      skip: clinicLoading,
      // New activity appears without a reload while the newest page is open. An older page
      // holds still, so it does not move under the reader.
      ...(cursors.length === 1 ? live : {}),
    },
  );

  const filtered = from !== '' || to !== '' || section !== '' || person !== undefined;
  const today = clinicToday(timeZone);

  const clearFilters = (): void => {
    setFrom('');
    setTo('');
    setSection('');
    setPerson(undefined);
    restart();
  };

  return (
    // Full width like every other page. The shell's heading names it, so there is no second
    // heading here: one toolbar row, then the days.
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Says the list keeps itself current, which is why there is no refresh button. */}
          <span className="inline-flex h-8 items-center gap-2 rounded-full bg-success-surface px-3 font-semibold text-success text-xs">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
            Updates live
          </span>
          {person !== undefined && (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-accent-surface pr-1.5 pl-3 font-semibold text-accent text-xs">
              Changes by {person.name}
              <button
                type="button"
                aria-label={`Stop showing only ${person.name}'s changes`}
                onClick={() => {
                  setPerson(undefined);
                  restart();
                }}
                className="grid size-5 place-items-center rounded-full hover:bg-accent/10"
              >
                <X size={12} aria-hidden="true" />
              </button>
            </span>
          )}
          {filtered && (
            <Button kind="ghost" onClick={clearFilters}>
              Clear filters
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <DateInput
            label="From"
            hideLabel
            placeholder="From date"
            value={from}
            today={today}
            onChange={(value) => {
              setFrom(value);
              restart();
            }}
          />
          <DateInput
            label="To"
            hideLabel
            placeholder="To date"
            value={to}
            today={today}
            min={from === '' ? undefined : from}
            onChange={(value) => {
              setTo(value);
              restart();
            }}
          />
          <PillSelect
            label="Section"
            value={section}
            options={SECTION_OPTIONS}
            onChange={(value) => {
              setSection(value);
              restart();
            }}
          />
        </div>
      </div>

      {(isLoading || clinicLoading) && <ListSkeleton label="Loading the activity log" />}

      {isError && (
        <div className="flex flex-col items-start gap-3">
          <Alert kind="danger">
            {errorMessage(error, 'The activity log could not be loaded.')}
          </Alert>
          <Button
            kind="secondary"
            onClick={() => {
              void refetch();
            }}
          >
            Try again
          </Button>
        </div>
      )}

      {data !== undefined && data.items.length === 0 && (
        <EmptyState
          title={filtered ? 'Nothing matched those filters' : 'No activity yet'}
          body={
            filtered
              ? 'No change matches what you have selected. Clearing the filters shows the rest.'
              : 'When anyone adds or edits a patient, appointment, setting or anything else, it appears here.'
          }
          action={
            filtered ? (
              <Button kind="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      )}

      {data !== undefined && data.items.length > 0 && (
        <div className="flex flex-col gap-5">
          {byDay(data.items, timeZone).map(({ day, entries }) => (
            <section key={day} aria-label={formatDayHeading(entries[0]?.changedAt ?? '', timeZone)}>
              <h3 className="m-0 mb-2 font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]">
                {day === today ? 'Today' : formatDayHeading(entries[0]?.changedAt ?? '', timeZone)}
              </h3>
              <ol className="m-0 list-none divide-y divide-border-chrome/60 overflow-hidden rounded-card border border-border-chrome/70 bg-surface p-0 shadow-card">
                {entries.map((entry) => (
                  <ActivityEntry
                    key={entry.id}
                    entry={entry}
                    timeZone={timeZone}
                    onPerson={(userId, name) => {
                      setPerson({ userId, name });
                      restart();
                    }}
                  />
                ))}
              </ol>
            </section>
          ))}

          <Pager
            page={cursors.length}
            hasNext={data.nextCursor !== null}
            busy={isFetching}
            onPrevious={() => {
              setCursors((stack) => stack.slice(0, -1));
            }}
            onNext={() => {
              if (data.nextCursor !== null) {
                const next = data.nextCursor;
                setCursors((stack) => [...stack, next]);
              }
            }}
          />
        </div>
      )}
    </div>
  );
};
