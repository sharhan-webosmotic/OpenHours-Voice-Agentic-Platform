import { LayoutDashboard, Pencil, Plus, Smartphone, Trash2, TriangleAlert } from 'lucide-react';
import { WEEKDAYS } from '@clinicai/shared';
import type { AiHoursView, DeviceDetail, DeviceSim } from '@clinicai/api-client';
import { Badge } from '../../components/ui/Table';
import { Button } from '../../components/ui/Button';
import { cn } from '../../components/ui/cn';
import { formatDateTime } from '../../lib/clinicTime';
import { ListPager, usePage } from './ListPager';
import {
  FORWARDING,
  SHORT_DAY,
  describeDays,
  describeOrigin,
  describeWindow,
  hasDay,
  phoneModel,
  runsPastMidnight,
} from './aiHours';

/** "SIM 1", then whatever the phone told us about it beyond the network. */
const simDetails = (sim: DeviceSim): string | null => {
  const parts = [sim.simName, sim.phoneNumber].filter(
    (part): part is string => part !== null && part !== '' && part !== sim.carrierName,
  );
  return parts.length === 0 ? null : parts.join(' · ');
};

/** The window's days as seven chips, the chosen ones filled, Monday first as on the phone. */
const DayChips = ({ mask }: { readonly mask: number }) => (
  <span className="flex gap-1" aria-label={describeDays(mask)} role="img">
    {WEEKDAYS.map((weekday) => (
      <span
        key={weekday}
        aria-hidden="true"
        className={cn(
          'grid size-6 place-items-center rounded-md font-bold text-[0.625rem]',
          hasDay(mask, weekday) ? 'bg-accent text-inverse' : 'bg-surface-muted text-subtle',
        )}
      >
        {SHORT_DAY[weekday].charAt(0)}
      </span>
    ))}
  </span>
);

/** Where the row was last saved, with an icon so the source reads without the colour. */
const SourceChip = ({
  phone,
  aiHours,
}: {
  readonly phone: DeviceDetail;
  readonly aiHours: AiHoursView;
}) => {
  const edited = aiHours.version > 1;
  const origin = edited ? aiHours.updatedFrom : aiHours.createdFrom;
  const when = edited ? aiHours.updatedAt : aiHours.createdAt;
  const Icon = origin.source === 'DEVICE' ? Smartphone : LayoutDashboard;
  return (
    <span className="inline-flex items-start gap-1.5 text-muted text-xs">
      <Icon size={13} aria-hidden="true" className="mt-px shrink-0" />
      <span>
        {edited ? 'Changed' : 'Added'} {describeOrigin(origin, phone)} ·{' '}
        {formatDateTime(when, phone.timezone)}
      </span>
    </span>
  );
};

const AiHoursRow = ({
  phone,
  aiHours,
  canEdit,
  canDelete,
  onEdit,
  onDelete,
}: {
  readonly phone: DeviceDetail;
  readonly aiHours: AiHoursView;
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}) => {
  const title = `${describeDays(aiHours.daysMask)}, ${describeWindow(aiHours.startMinute, aiHours.endMinute)}`;
  const overnight = runsPastMidnight(aiHours.startMinute, aiHours.endMinute);
  const window = describeWindow(aiHours.startMinute, aiHours.endMinute).replace(' next day', '');

  return (
    <li
      className={cn(
        'flex items-center justify-between gap-3 rounded-xl border border-border px-3.5 py-2.5',
        aiHours.enabled ? 'bg-surface' : 'border-dashed bg-surface-sunken',
      )}
    >
      <div className={cn('flex min-w-0 flex-col gap-1', !aiHours.enabled && 'opacity-70')}>
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <DayChips mask={aiHours.daysMask} />
          <strong className="font-bold text-default text-sm tabular-nums">{window}</strong>
          {overnight && <Badge kind="info">Next day</Badge>}
          {!aiHours.enabled && <Badge kind="neutral">Off</Badge>}
          {aiHours.name !== null && (
            <span className="truncate font-semibold text-muted text-sm">{aiHours.name}</span>
          )}
        </span>
        <SourceChip phone={phone} aiHours={aiHours} />
      </div>
      {(canEdit || canDelete) && (
        <div className="flex shrink-0 gap-1">
          {canEdit && (
            <Button
              kind="ghost"
              size="sm"
              aria-label={`Edit ${title}`}
              title="Edit"
              onClick={onEdit}
            >
              <Pencil size={14} aria-hidden="true" />
            </Button>
          )}
          {canDelete && (
            <Button
              kind="ghost"
              size="sm"
              aria-label={`Delete ${title}`}
              title="Delete"
              onClick={onDelete}
            >
              <Trash2 size={14} aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
    </li>
  );
};

/** Windows per page on one SIM: enough for a normal week, short enough to stay on screen. */
const HOURS_PAGE_SIZE = 4;

/** The first day a window runs on, Monday 0, so the list reads through the week in order. */
const firstDay = (mask: number): number => {
  const index = WEEKDAYS.findIndex((weekday) => hasDay(mask, weekday));
  return index === -1 ? WEEKDAYS.length : index;
};

/** Through the week as the phone shows it: by first day, then by start time. */
const byWeekOrder = (rows: readonly AiHoursView[]): readonly AiHoursView[] =>
  [...rows].sort(
    (a, b) => firstDay(a.daysMask) - firstDay(b.daysMask) || a.startMinute - b.startMinute,
  );

/**
 * One SIM and its AI hours (D-034): who it is, whether its forwarding works, then each window
 * with its days and where it was set, in week order. A SIM with many windows pages through
 * them four at a time rather than growing the card past the screen. A SIM that left the phone
 * is shown only while it still holds hours, greyed, so they are not lost from view.
 */
export const SimCard = ({
  phone,
  sim,
  canEdit,
  canDelete,
  onAdd,
  onEdit,
  onDelete,
}: {
  readonly phone: DeviceDetail;
  readonly sim: DeviceSim;
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  readonly onAdd: () => void;
  readonly onEdit: (aiHours: AiHoursView) => void;
  readonly onDelete: (aiHours: AiHoursView) => void;
}) => {
  const hours = byWeekOrder(phone.aiHours.filter((row) => row.simId === sim.id));
  const { page, pageCount, setPage, first, shown } = usePage(hours, HOURS_PAGE_SIZE);
  const forwarding = FORWARDING[sim.forwardingStatus];
  const details = simDetails(sim);
  const headingId = `sim-${sim.id}`;

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        'flex min-w-0 flex-col overflow-hidden rounded-card border bg-surface shadow-card',
        sim.removed ? 'border-border opacity-75' : 'border-border',
      )}
    >
      <header className="flex items-start justify-between gap-3 border-border border-b bg-surface-sunken px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className={cn(
              'grid size-11 shrink-0 place-items-center rounded-xl font-bold text-sm',
              sim.removed ? 'bg-surface-muted text-muted' : 'bg-accent text-inverse shadow-accent',
            )}
          >
            {`SIM${String(sim.slot)}`}
          </span>
          <div className="flex min-w-0 flex-col">
            {/* Named in full for a screen reader: the slot badge beside it is decoration. */}
            <h4
              id={headingId}
              aria-label={`SIM ${String(sim.slot)}: ${sim.carrierName ?? 'no network name'}`}
              className="m-0 truncate font-bold text-base text-default"
            >
              {sim.carrierName ?? `SIM ${String(sim.slot)}`}
            </h4>
            <span className="truncate text-muted text-xs">
              {details ?? 'Number not shared by the phone'}
            </span>
          </div>
        </div>
        {sim.removed ? (
          <Badge kind="neutral">Removed</Badge>
        ) : (
          <Badge kind={forwarding.kind}>{forwarding.label}</Badge>
        )}
      </header>

      <div className="flex flex-col gap-4 p-5">
        {sim.removed && (
          <p className="m-0 text-muted text-sm">
            This SIM is no longer in the phone. Its AI hours are kept for when it is put back.
          </p>
        )}
        {!sim.removed && sim.forwardingStatus !== 'VERIFIED' && (
          <p className="m-0 flex items-start gap-2 rounded-lg bg-warning-surface px-3 py-2 text-warning text-xs">
            <TriangleAlert size={14} aria-hidden="true" className="mt-px shrink-0" />
            Calls on this SIM reach the AI receptionist only after call forwarding is set up and
            tested in the CallFlow app on this phone.
          </p>
        )}

        <div className="flex items-center justify-between gap-3">
          <p className="m-0 font-semibold text-default text-sm">
            AI hours <span className="font-normal text-muted">({String(hours.length)})</span>
          </p>
          {canEdit && !sim.removed && (
            <Button
              kind="secondary"
              size="sm"
              onClick={onAdd}
              aria-label={`Add AI hours to SIM ${String(sim.slot)}`}
            >
              <Plus size={14} aria-hidden="true" />
              Add AI hours
            </Button>
          )}
        </div>

        {hours.length === 0 ? (
          <p className="m-0 rounded-xl border border-border border-dashed px-4 py-5 text-center text-muted text-sm">
            No AI hours on this SIM yet.
          </p>
        ) : (
          <ul
            className="m-0 flex list-none flex-col gap-2 p-0"
            aria-label={`AI hours on SIM ${String(sim.slot)}`}
          >
            {shown.map((row) => (
              <AiHoursRow
                key={row.id}
                phone={phone}
                aiHours={row}
                canEdit={canEdit}
                canDelete={canDelete}
                onEdit={() => onEdit(row)}
                onDelete={() => onDelete(row)}
              />
            ))}
          </ul>
        )}
        <ListPager
          label={`AI hours on SIM ${String(sim.slot)}`}
          first={first}
          shownCount={shown.length}
          total={hours.length}
          page={page}
          pageCount={pageCount}
          onPage={setPage}
        />
      </div>
    </section>
  );
};

/** What the phone is called on screen when it has no label of its own worth showing. */
export const phoneTitle = (
  phone: Pick<DeviceDetail, 'label' | 'manufacturer' | 'model'>,
): string => (phone.label.trim() === '' ? (phoneModel(phone) ?? 'Phone') : phone.label);
