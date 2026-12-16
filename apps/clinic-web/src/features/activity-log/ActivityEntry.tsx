import { useState } from 'react';
import { ArrowRight, Pencil, Plus, Trash2 } from 'lucide-react';
import type { ChangeEntry } from '@clinicai/api-client';
import { cn } from '../../components/ui/cn';
import { formatTime } from '../../lib/clinicTime';
import {
  actorLabel,
  deviceOf,
  fieldLabel,
  formatValue,
  operationLabel,
  sectionLabel,
} from './describe';

/** An added record lists what it was created with. Past this many, the rest wait for a click. */
const FIRST_FIELDS = 4;

const OPERATION_ICONS = { INSERT: Plus, UPDATE: Pencil, DELETE: Trash2 } as const;

const Changes = ({
  entry,
  timeZone,
}: {
  readonly entry: ChangeEntry;
  readonly timeZone: string;
}) => {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? entry.changes : entry.changes.slice(0, FIRST_FIELDS);
  const hidden = entry.changes.length - shown.length;

  if (entry.changes.length === 0) {
    return null;
  }

  return (
    <div className="mt-2.5 flex flex-col gap-1.5">
      <dl className="m-0 grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-1.5 rounded-xl bg-surface-muted/60 px-3.5 py-2.5 text-xs max-sm:grid-cols-1">
        {shown.map((change) => (
          <div key={change.field} className="contents">
            <dt className="font-semibold text-muted">{fieldLabel(change.field)}</dt>
            <dd className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 text-default max-sm:mb-1">
              {entry.operation === 'UPDATE' ? (
                <>
                  <span className="break-words text-muted line-through decoration-border-strong">
                    {formatValue(change.field, change.before, timeZone)}
                  </span>
                  <ArrowRight size={12} aria-label="changed to" className="shrink-0 text-subtle" />
                  <span className="break-words font-medium">
                    {formatValue(change.field, change.after, timeZone)}
                  </span>
                </>
              ) : (
                <span className="break-words">
                  {formatValue(
                    change.field,
                    entry.operation === 'INSERT' ? change.after : change.before,
                    timeZone,
                  )}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {(hidden > 0 || expanded) && entry.changes.length > FIRST_FIELDS && (
        <button
          type="button"
          onClick={() => {
            setExpanded((value) => !value);
          }}
          className="self-start rounded-md px-1 font-semibold text-accent text-xs hover:underline"
        >
          {expanded ? 'Show less' : `Show ${String(hidden)} more`}
        </button>
      )}
    </div>
  );
};

/**
 * One change: what happened to which record, who did it from where, and the values. The
 * person's name is a button that narrows the log to them.
 */
export const ActivityEntry = ({
  entry,
  timeZone,
  onPerson,
}: {
  readonly entry: ChangeEntry;
  readonly timeZone: string;
  readonly onPerson: (userId: string, name: string) => void;
}) => {
  const Icon = OPERATION_ICONS[entry.operation];
  const who = actorLabel(entry.actor);
  const device = deviceOf(entry.userAgent);
  const { userId } = entry.actor;

  return (
    <li className="flex gap-3.5 px-5 py-4 max-sm:px-4">
      <span
        aria-hidden="true"
        className={cn(
          'mt-0.5 grid size-8 shrink-0 place-items-center rounded-full',
          entry.operation === 'INSERT'
            ? 'bg-success-surface text-success'
            : 'bg-accent-surface text-accent',
        )}
      >
        <Icon size={14} strokeWidth={2.25} />
      </span>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <p className="m-0 min-w-0 text-default text-sm">
            <span className="font-semibold">{operationLabel(entry.operation)}</span>{' '}
            {sectionLabel(entry.section).toLowerCase()}
            {entry.recordLabel !== null && (
              <span className="font-semibold"> · {entry.recordLabel}</span>
            )}
          </p>
          <time
            dateTime={entry.changedAt}
            className="shrink-0 text-muted text-xs tabular-nums whitespace-nowrap"
          >
            {formatTime(entry.changedAt, timeZone)}
          </time>
        </div>

        <p className="m-0 mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-muted text-xs">
          {userId !== null && entry.actor.name !== null ? (
            <button
              type="button"
              title="Show only this person's changes"
              onClick={() => {
                onPerson(userId, who);
              }}
              className="rounded font-semibold text-default hover:text-accent hover:underline"
            >
              {who}
            </button>
          ) : (
            <span className="font-semibold text-default">{who}</span>
          )}
          {entry.actor.email !== null && <span className="break-all">{entry.actor.email}</span>}
          {entry.ipAddress !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">IP {entry.ipAddress}</span>
            </>
          )}
          {device !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span>{device}</span>
            </>
          )}
        </p>

        <Changes entry={entry} timeZone={timeZone} />
      </div>
    </li>
  );
};
