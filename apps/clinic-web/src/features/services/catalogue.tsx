import type { ServiceView } from '@clinicai/api-client';
import type { VisitRule } from '@clinicai/shared';
import { Clock3, HeartPulse, IndianRupee, RotateCw, Stethoscope } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { formatDuration, formatMoney } from '../../lib/clinicTime';

/**
 * The care catalogue's pieces, from the services reference.
 *
 * ─── WHAT THE REFERENCE CARD HAS THAT THIS ONE DOES NOT ─────────────────────────
 *
 * Its cards carry a category, a description, a visit type, and "included", "before the visit"
 * and "follow-up" lines. A service here stores a name, a length, a fee and whether it is
 * active, and nothing else, so those lines would have to be invented. Patient-facing wording
 * about what a visit includes is clinical content the clinic must write, not the product.
 */

/** How each consultation rule reads on the page, for the form's choices and the card. */
export const VISIT_RULE_LABELS: Readonly<Record<VisitRule, string>> = {
  FIRST_VISIT: 'First visit',
  FIRST_VISIT_ANGIOGRAPHY: 'First visit, with angiography',
  FOLLOW_UP: 'Follow-up',
  FOLLOW_UP_ANGIOGRAPHY: 'Follow-up, with angiography',
};

/**
 * "Follow-up, up to 18 months since the last visit. Advance ₹600." The rule a consultation is
 * picked by, so the desk can see which service the voice agent quotes for which caller.
 */
export const visitRuleSummary = (service: ServiceView): string | undefined => {
  const advance =
    service.advanceMinor === null ? '' : `Advance ${formatMoney(service.advanceMinor)}.`;
  if (service.visitRule === null) {
    return advance === '' ? undefined : advance;
  }
  const gap =
    service.visitRule !== 'FOLLOW_UP'
      ? ''
      : service.followUpWithinMonths === null
        ? ', any time since the last visit'
        : `, up to ${String(service.followUpWithinMonths)} months since the last visit`;
  return `${VISIT_RULE_LABELS[service.visitRule]}${gap}.${advance === '' ? '' : ` ${advance}`}`;
};

/**
 * How the voice agent treats the service (D-038), shown only when it differs from the usual:
 * a service the agent keeps to itself, or one the reception books by calling back.
 */
export const callerSummary = (service: ServiceView): string | undefined => {
  const parts = [
    service.offeredToCallers ? undefined : 'Confirmed to callers only when they name it.',
    service.bookedByCallback ? 'The reception calls the caller back to book.' : undefined,
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? undefined : parts.join(' ');
};

const TONES = [
  { tile: 'bg-accent-surface text-accent', Icon: Stethoscope },
  { tile: 'bg-success-surface text-success', Icon: RotateCw },
  { tile: 'bg-surface-muted text-default', Icon: HeartPulse },
] as const;

export const ServiceCard = ({
  service,
  index,
  canWrite,
  busy,
  onEdit,
  onToggle,
}: {
  readonly service: ServiceView;
  readonly index: number;
  readonly canWrite: boolean;
  readonly busy: boolean;
  readonly onEdit: () => void;
  readonly onToggle: () => void;
}) => {
  const tone = TONES[index % TONES.length] ?? TONES[0];
  const rule = visitRuleSummary(service);
  const callers = callerSummary(service);

  return (
    <Card
      padded={false}
      className={cn('flex h-full flex-col p-5', !service.active && 'opacity-75')}
    >
      <div className="flex items-start gap-3.5">
        <span
          aria-hidden="true"
          className={cn('grid size-11 shrink-0 place-items-center rounded-2xl', tone.tile)}
        >
          <tone.Icon size={20} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="m-0 truncate font-semibold text-[0.9375rem] text-default">
            {service.name}
          </h3>
          <p className="m-0 text-muted text-xs">
            {!service.active
              ? 'Not in use.'
              : service.bookable
                ? 'Bookable by phone and at the desk.'
                : 'Charged at the visit, never booked.'}
          </p>
        </div>
        <Badge kind={service.active ? 'success' : 'neutral'}>
          {service.active ? 'Active' : 'Inactive'}
        </Badge>
      </div>

      {/* The two figures a receptionist quotes, side by side on a quiet panel. */}
      <dl className="m-0 mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-border-chrome">
        <div className="flex flex-col gap-1 bg-surface-muted px-4 py-3">
          <dt className="flex items-center gap-1.5 text-muted text-xs">
            <Clock3 size={13} aria-hidden="true" />
            Duration
          </dt>
          <dd className="m-0 font-semibold text-default text-md tabular-nums">
            {formatDuration(service.durationMinutes)}
          </dd>
        </div>
        <div className="flex flex-col gap-1 bg-surface-muted px-4 py-3">
          <dt className="flex items-center gap-1.5 text-muted text-xs">
            <IndianRupee size={13} aria-hidden="true" />
            Fee
          </dt>
          <dd className="m-0 font-bold text-default text-lg tabular-nums tracking-[-0.3px]">
            {service.priceAtVisit ? 'At the visit' : formatMoney(service.priceMinor)}
          </dd>
        </div>
      </dl>

      {rule !== undefined && <p className="m-0 mt-3 text-muted text-xs">{rule}</p>}
      {callers !== undefined && <p className="m-0 mt-3 text-muted text-xs">{callers}</p>}

      {canWrite && (
        <div className="mt-auto flex items-center justify-between gap-3 pt-5">
          <Button kind="secondary" size="sm" onClick={onEdit}>
            Edit service
          </Button>
          <button
            type="button"
            disabled={busy}
            onClick={onToggle}
            className={cn(
              'h-8 rounded-full px-3.5 font-semibold text-xs disabled:opacity-50',
              service.active
                ? 'text-danger hover:bg-danger-surface'
                : 'text-accent hover:bg-accent-surface',
            )}
          >
            {service.active ? 'Deactivate' : 'Activate'}
          </button>
        </div>
      )}
    </Card>
  );
};
