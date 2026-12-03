import type { VisitChargeRevisionView, VisitChargesSnapshot } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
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

/**
 * What a correction changed, in words. Lines are matched by service, in bill order, so a service
 * charged twice pairs its first line with the first line, and so on. Matched lines that differ
 * in amount are a change; the rest were added or removed.
 */
export const changesBetween = (
  before: VisitChargesSnapshot,
  after: VisitChargesSnapshot,
): readonly string[] => {
  const unmatched = [...before.lines];
  const changes: string[] = [];
  const added: string[] = [];

  for (const line of after.lines) {
    const index = unmatched.findIndex((old) => old.serviceId === line.serviceId);
    const old = index === -1 ? undefined : unmatched.splice(index, 1)[0];

    if (old === undefined) {
      added.push(`Added ${line.name} ${formatMoney(line.amountMinor)}`);
    } else if (old.amountMinor !== line.amountMinor) {
      changes.push(
        `${line.name} ${formatMoney(old.amountMinor)} → ${formatMoney(line.amountMinor)}`,
      );
    }
  }

  const removed = unmatched.map((line) => `Removed ${line.name} ${formatMoney(line.amountMinor)}`);
  const payment =
    before.paymentMode === after.paymentMode
      ? []
      : [`Paid by ${paymentLabel(before.paymentMode)} → ${paymentLabel(after.paymentMode)}`];

  return [...added, ...removed, ...changes, ...payment];
};

const Revision = ({
  revision,
  timeZone,
}: {
  readonly revision: VisitChargeRevisionView;
  readonly timeZone: string;
}) => (
  <li className="flex flex-col gap-2 rounded-2xl border border-border-chrome p-4">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <span className="font-semibold text-default text-sm">
        {formatDateTime(revision.changedAt, timeZone)}
      </span>
      <span className="text-muted text-xs">
        by {revision.changedBy?.name ?? 'a user who has since been removed'}
      </span>
    </div>

    <p className="m-0 font-medium text-default text-sm tabular-nums">
      Total {formatMoney(revision.before.totalMinor)} → {formatMoney(revision.after.totalMinor)}
    </p>

    <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-default text-xs">
      {changesBetween(revision.before, revision.after).map((change) => (
        <li key={change}>{change}</li>
      ))}
    </ul>

    {revision.reason === null ? (
      <p className="m-0 text-muted text-xs italic">No reason given</p>
    ) : (
      <p className="m-0 whitespace-pre-wrap break-words text-default text-xs">
        <span className="font-semibold">Reason: </span>
        {revision.reason}
      </p>
    )}
  </li>
);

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
        <ol className="m-0 flex list-none flex-col gap-3 p-0" aria-label="Changes to the charges">
          {revisions.map((revision) => (
            <Revision key={revision.id} revision={revision} timeZone={timeZone} />
          ))}
        </ol>
      )}
    </Overlay>
  );
};
