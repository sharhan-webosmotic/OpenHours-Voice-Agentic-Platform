import { useState } from 'react';
import { ArrowRight, Globe, Monitor, Pencil, Plus, Trash2 } from 'lucide-react';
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

/** Past this many changes in one entry, the rest wait for a click. */
const FIRST_CHANGES = 6;

const OPERATIONS = {
  INSERT: { Icon: Plus, tint: 'bg-success-surface text-success' },
  UPDATE: { Icon: Pencil, tint: 'bg-accent-surface text-accent' },
  DELETE: { Icon: Trash2, tint: 'bg-danger-surface text-danger' },
} as const;

const CHIP =
  'inline-flex max-w-full flex-wrap items-baseline gap-x-1.5 rounded-lg border border-border-chrome/70 bg-surface-muted/50 px-2.5 py-1 text-xs';

/**
 * One field as a small chip (2026-12-16, replacing a table per entry that left most of each
 * row empty). An edit reads `Phone  +91 98123 00771 → +91 98123 00772`, an added record
 * `Phone  +91 98123 00771`, and a removed one shows the value it had, struck through.
 */
const ChangeChip = ({
  entry,
  change,
  timeZone,
}: {
  readonly entry: ChangeEntry;
  readonly change: ChangeEntry['changes'][number];
  readonly timeZone: string;
}) => {
  const word = (value: unknown): string =>
    entry.grouped ? setValue(value) : formatValue(change.field, value, timeZone);
  const compared = entry.operation === 'UPDATE' || (entry.grouped && change.before !== null);
  const label = <span className="font-semibold text-muted">{fieldLabel(change.field)}</span>;

  if (compared && change.after !== null) {
    return (
      <li className={CHIP}>
        {label}
        <span className="break-words text-muted line-through decoration-border-strong">
          {word(change.before)}
        </span>
        <ArrowRight
          size={11}
          aria-label="changed to"
          className="shrink-0 self-center text-subtle"
        />
        <span className="break-words font-semibold text-default">{word(change.after)}</span>
      </li>
    );
  }

  const removed = change.after === null;
  return (
    <li className={CHIP}>
      {label}
      <span
        className={cn(
          'break-words',
          removed ? 'text-muted line-through decoration-border-strong' : 'text-default',
        )}
      >
        {removed && <span className="sr-only">was </span>}
        {word(removed ? change.before : change.after)}
      </span>
    </li>
  );
};

const Changes = ({
  entry,
  timeZone,
}: {
  readonly entry: ChangeEntry;
  readonly timeZone: string;
}) => {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? entry.changes : entry.changes.slice(0, FIRST_CHANGES);
  const hidden = entry.changes.length - shown.length;

  if (entry.changes.length === 0) {
    return null;
  }

  return (
    <ul aria-label="What changed" className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0">
      {shown.map((change) => (
        <ChangeChip key={change.field} entry={entry} change={change} timeZone={timeZone} />
      ))}
      {entry.changes.length > FIRST_CHANGES && (
        <li>
          <button
            type="button"
            onClick={() => {
              setExpanded((value) => !value);
            }}
            className="h-full rounded-lg px-2 py-1 font-semibold text-accent text-xs hover:bg-accent-surface"
          >
            {expanded ? 'Show less' : `+${String(hidden)} more`}
          </button>
        </li>
      )}
    </ul>
  );
};

/**
 * One change, as a sentence: "Asha Rao updated doctor hours · Dr Kulkarni", then the fields as
 * chips, then where it came from. The person's name narrows the log to them.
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
    <li className="flex gap-3 px-5 py-3.5 hover:bg-surface-muted/40 max-sm:px-4">
      <span
        aria-hidden="true"
        className={cn('mt-0.5 grid size-7 shrink-0 place-items-center rounded-full', tint)}
      >
        <Icon size={13} strokeWidth={2.25} />
      </span>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-baseline justify-between gap-3">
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
            <span className="text-muted">{sectionLabel(entry.section).toLowerCase()}</span>
            {entry.recordLabel !== null && (
              <span className="font-semibold"> {entry.recordLabel}</span>
            )}
          </p>
          <time
            dateTime={entry.changedAt}
            className="shrink-0 whitespace-nowrap text-muted text-xs tabular-nums"
          >
            {formatTime(entry.changedAt, timeZone)}
          </time>
        </div>

        <Changes entry={entry} timeZone={timeZone} />

        <p className="m-0 mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-subtle text-xs">
          {entry.actor.email !== null && <span className="break-all">{entry.actor.email}</span>}
          {address !== null && (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Globe size={11} aria-hidden="true" />
              <span>
                <span className="sr-only">IP address </span>
                {address}
              </span>
            </span>
          )}
          {device !== null && (
            <span className="inline-flex items-center gap-1">
              <Monitor size={11} aria-hidden="true" />
              {device}
            </span>
          )}
        </p>
      </div>
    </li>
  );
};
