import { useState } from 'react';
import { Globe, Monitor, Pencil, Plus, Trash2 } from 'lucide-react';
import type { ChangeEntry } from '@clinicai/api-client';
import { cn } from '../../components/ui/cn';
import { formatTime } from '../../lib/clinicTime';
import {
  actorLabel,
  deviceOf,
  fieldLabel,
  formatValue,
  ipLabel,
  operationVerb,
  sectionLabel,
  setValue,
} from './describe';

/** A record added or removed lists its details. Past this many, the rest wait for a click. */
const FIRST_FIELDS = 5;

const OPERATIONS = {
  INSERT: { Icon: Plus, tint: 'bg-success-surface text-success' },
  UPDATE: { Icon: Pencil, tint: 'bg-accent-surface text-accent' },
  DELETE: { Icon: Trash2, tint: 'bg-danger-surface text-danger' },
} as const;

const HEAD =
  'px-3 py-2 text-left font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.5px]';
const CELL = 'px-3 py-2 align-top break-words';

/**
 * What changed, as a small table. An edit reads What / Before / After. A record added or
 * removed reads Detail / Value, since one side would be empty on every line.
 */
const Changes = ({
  entry,
  timeZone,
}: {
  readonly entry: ChangeEntry;
  readonly timeZone: string;
}) => {
  const [expanded, setExpanded] = useState(false);
  const compared = entry.operation === 'UPDATE' || entry.grouped;
  const shown = expanded || compared ? entry.changes : entry.changes.slice(0, FIRST_FIELDS);
  const hidden = entry.changes.length - shown.length;

  const word = (field: string, value: unknown): string =>
    entry.grouped ? setValue(value) : formatValue(field, value, timeZone);

  if (entry.changes.length === 0) {
    return null;
  }

  return (
    <div className="mt-3 flex flex-col gap-1.5">
      <div className="max-w-4xl overflow-x-auto rounded-xl border border-border-chrome/60">
        <table className="w-full border-collapse text-xs">
          <thead className="bg-surface-muted/70">
            <tr>
              <th scope="col" className={cn(HEAD, 'w-[28%]')}>
                {compared ? 'What changed' : 'Detail'}
              </th>
              {compared ? (
                <>
                  <th scope="col" className={HEAD}>
                    Before
                  </th>
                  <th scope="col" className={HEAD}>
                    After
                  </th>
                </>
              ) : (
                <th scope="col" className={HEAD}>
                  {entry.operation === 'DELETE' ? 'Value when removed' : 'Value'}
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border-chrome/50">
            {shown.map((change) => (
              <tr key={change.field}>
                <th scope="row" className={cn(CELL, 'text-left font-semibold text-muted')}>
                  {fieldLabel(change.field)}
                </th>
                {compared ? (
                  <>
                    <td className={cn(CELL, 'text-muted')}>{word(change.field, change.before)}</td>
                    <td className={cn(CELL, 'font-semibold text-default')}>
                      {word(change.field, change.after)}
                    </td>
                  </>
                ) : (
                  <td className={cn(CELL, 'text-default')}>
                    {word(
                      change.field,
                      entry.operation === 'DELETE' ? change.before : change.after,
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!compared && entry.changes.length > FIRST_FIELDS && (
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
 * One change, as a sentence: "Asha Rao updated doctor hours · Dr Kulkarni", then where it came
 * from, then the values. The person's name is a button that narrows the log to them.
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
  const { Icon, tint } = OPERATIONS[entry.operation];
  const who = actorLabel(entry.actor);
  const device = deviceOf(entry.userAgent);
  const address = ipLabel(entry.ipAddress);
  const { userId } = entry.actor;

  return (
    <li className="flex gap-3.5 px-5 py-4 max-sm:px-4">
      <span
        aria-hidden="true"
        className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-full', tint)}
      >
        <Icon size={14} strokeWidth={2.25} />
      </span>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <p className="m-0 min-w-0 text-default text-sm">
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
              <span className="font-semibold">{who}</span>
            )}{' '}
            <span className="text-muted">{operationVerb(entry.operation)}</span>{' '}
            {sectionLabel(entry.section).toLowerCase()}
            {entry.recordLabel !== null && (
              <span className="font-semibold"> · {entry.recordLabel}</span>
            )}
          </p>
          <time
            dateTime={entry.changedAt}
            className="shrink-0 whitespace-nowrap text-muted text-xs tabular-nums"
          >
            {formatTime(entry.changedAt, timeZone)}
          </time>
        </div>

        <p className="m-0 mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted text-xs">
          {entry.actor.email !== null && <span className="break-all">{entry.actor.email}</span>}
          {address !== null && (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Globe size={12} aria-hidden="true" />
              <span>
                <span className="sr-only">IP address </span>
                {address}
              </span>
            </span>
          )}
          {device !== null && (
            <span className="inline-flex items-center gap-1">
              <Monitor size={12} aria-hidden="true" />
              {device}
            </span>
          )}
        </p>

        <Changes entry={entry} timeZone={timeZone} />
      </div>
    </li>
  );
};
