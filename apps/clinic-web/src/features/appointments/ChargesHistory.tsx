import type { VisitChargeRevisionView, VisitChargesSnapshot } from '@clinicai/api-client';
import {
  ArrowRight,
  CreditCard,
  Minus,
  PencilLine,
  Plus,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { cn } from '../../components/ui/cn';
import { Overlay } from '../../components/ui/Overlay';
import { Spinner } from '../../components/ui/Spinner';
import { formatDateTime, formatMoney } from '../../lib/clinicTime';
import { errorMessage } from '../../lib/problem';
import { useVisitChargesHistoryQuery } from './api';
import { PAYMENT_LABELS } from './Charges';

/**
 * Every correction of a closed visit's charges, newest first (D-033): when, in the clinic's time
 * zone, who saved it, the total before and after, what changed and why. Read-only: the history is
 * kept as it happened.
 */

const paymentLabel = (mode: VisitChargesSnapshot['paymentMode']): string =>
  mode === null ? 'not recorded' : PAYMENT_LABELS[mode];

/** One thing a correction changed, with its kind, so it can carry the matching icon. */
export type ChargeChange = {
  readonly kind: 'added' | 'removed' | 'repriced' | 'payment';
  readonly label: string;
};

/**
 * What a correction changed, in words. Lines are matched by service, in bill order, so a service
 * charged twice pairs its first line with the first line, and so on. Matched lines that differ
 * in amount are a change; the rest were added or removed.
 */
export const changesBetween = (
  before: VisitChargesSnapshot,
  after: VisitChargesSnapshot,
): readonly ChargeChange[] => {
  const unmatched = [...before.lines];
  const repriced: ChargeChange[] = [];
  const added: ChargeChange[] = [];

  for (const line of after.lines) {
    const index = unmatched.findIndex((old) => old.serviceId === line.serviceId);
    const old = index === -1 ? undefined : unmatched.splice(index, 1)[0];

    if (old === undefined) {
      added.push({
        kind: 'added',
        label: `Added ${line.name} ${formatMoney(line.amountMinor)}`,
      });
    } else if (old.amountMinor !== line.amountMinor) {
      repriced.push({
        kind: 'repriced',
        label: `${line.name} ${formatMoney(old.amountMinor)} → ${formatMoney(line.amountMinor)}`,
      });
    }
  }

  const removed = unmatched.map((line): ChargeChange => ({
    kind: 'removed',
    label: `Removed ${line.name} ${formatMoney(line.amountMinor)}`,
  }));
  const payment: ChargeChange[] =
    before.paymentMode === after.paymentMode
      ? []
      : [
          {
            kind: 'payment',
            label: `Paid by ${paymentLabel(before.paymentMode)} → ${paymentLabel(after.paymentMode)}`,
          },
        ];

  return [...added, ...removed, ...repriced, ...payment];
};

/** The difference in the total, signed, or "No change". Neutral: a lower bill is not an error. */
export const totalDifference = (beforeMinor: number, afterMinor: number): string => {
  const difference = afterMinor - beforeMinor;

  if (difference === 0) {
    return 'No change';
  }
  return `${difference > 0 ? '+' : '−'}${formatMoney(Math.abs(difference))}`;
};

const CHANGE_ICONS: Record<ChargeChange['kind'], LucideIcon> = {
  added: Plus,
  removed: Minus,
  repriced: PencilLine,
  payment: CreditCard,
};

const SMALL_LABEL = 'font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]';

const Revision = ({
  revision,
  timeZone,
  latest,
  last,
}: {
  readonly revision: VisitChargeRevisionView;
  readonly timeZone: string;
  readonly latest: boolean;
  readonly last: boolean;
}) => {
  const before = formatMoney(revision.before.totalMinor);
  const after = formatMoney(revision.after.totalMinor);
  const changes = changesBetween(revision.before, revision.after);

  return (
    <li className={cn('flex gap-4', !last && 'pb-6')}>
      {/* The timeline's rail: a dot per correction, joined to the one below it. */}
      <div className="relative flex w-2.5 shrink-0 justify-center" aria-hidden="true">
        <span
          className={cn(
            'relative z-10 mt-1.5 size-2.5 rounded-full ring-4 ring-surface',
            latest ? 'bg-accent' : 'bg-border-strong',
          )}
        />
        {!last && <span className="absolute top-4 -bottom-6 w-px bg-border-chrome" />}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-default text-sm tabular-nums">
              {formatDateTime(revision.changedAt, timeZone)}
            </span>
            {latest && (
              <span className="rounded-full bg-accent-surface px-2 py-0.5 font-semibold text-[0.6875rem] text-accent">
                Latest
              </span>
            )}
          </div>
          <span className="inline-flex items-center gap-1.5 text-muted text-xs">
            <UserRound size={12} aria-hidden="true" />
            by {revision.changedBy?.name ?? 'a user who has since been removed'}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-muted px-3.5 py-2.5">
          <p
            className="m-0 flex items-center gap-2 text-sm tabular-nums"
            aria-label={`Total ${before} → ${after}`}
          >
            <span className={SMALL_LABEL}>Total</span>
            <span className="text-muted">{before}</span>
            <ArrowRight size={14} className="text-subtle" aria-hidden="true" />
            <strong className="font-semibold text-default">{after}</strong>
          </p>
          <span className="shrink-0 rounded-full border border-border-chrome bg-surface px-2.5 py-0.5 font-semibold text-default text-xs tabular-nums">
            {totalDifference(revision.before.totalMinor, revision.after.totalMinor)}
          </span>
        </div>

        {changes.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="What changed">
            {changes.map((change) => {
              const Icon = CHANGE_ICONS[change.kind];
              return (
                <li key={change.label} className="flex items-center gap-2.5 text-default text-xs">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-surface-muted text-muted">
                    <Icon size={11} aria-hidden="true" />
                  </span>
                  {change.label}
                </li>
              );
            })}
          </ul>
        )}

        {revision.reason === null ? (
          <p className="m-0 text-subtle text-xs italic">No reason given</p>
        ) : (
          <div className="border-border-strong border-l-2 pl-3">
            <p className={cn('m-0', SMALL_LABEL)}>Reason</p>
            <p className="m-0 mt-0.5 whitespace-pre-wrap break-words text-default text-sm">
              {revision.reason}
            </p>
          </div>
        )}
      </div>
    </li>
  );
};
export const ChargesHistory = ({
  appointmentId,
  timeZone,
  onClose,
}: {
  readonly appointmentId: string;
  readonly timeZone: string;
  readonly onClose: () => void;
}) => {
  const history = useVisitChargesHistoryQuery(appointmentId);
  const revisions = history.data?.revisions;

  return (
    <Overlay eyebrow="VISIT CHARGES" title="Charges history" onClose={onClose}>
      {history.isLoading ? (
        <div className="flex items-center justify-center py-6 text-muted">
          <Spinner className="animate-spin" />
          <span className="sr-only">Loading the charges history</span>
        </div>
      ) : history.isError ? (
        <div className="flex flex-col items-start gap-3">
          <Alert kind="danger">
            {errorMessage(history.error, 'The charges history could not be loaded.')}
          </Alert>
          <Button
            kind="secondary"
            size="sm"
            onClick={() => {
              void history.refetch();
            }}
          >
            Try again
          </Button>
        </div>
      ) : revisions === undefined || revisions.length === 0 ? (
        <p className="m-0 text-muted text-sm">No changes since the visit was closed.</p>
      ) : (
        <ol className="m-0 flex list-none flex-col p-0" aria-label="Changes to the charges">
          {revisions.map((revision, index) => (
            <Revision
              key={revision.id}
              revision={revision}
              timeZone={timeZone}
              latest={index === 0}
              last={index === revisions.length - 1}
            />
          ))}
        </ol>
      )}
    </Overlay>
  );
};
