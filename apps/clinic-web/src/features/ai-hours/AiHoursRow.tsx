import type { ReactNode } from 'react';
import { Smartphone } from 'lucide-react';
import { WEEKDAYS } from '@clinicai/shared';
import type { AiHoursView } from '@clinicai/api-client';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { formatDateTime } from '../../lib/clinicTime';
import { SHORT_DAY, describeDays, describeWindow, hasDay, runsPastMidnight } from './aiHours';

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

/** "Mon to Fri, 1:00 PM to 2:00 PM": how a button acting on one window names it. */
export const aiHoursTitle = (aiHours: AiHoursView): string =>
  `${describeDays(aiHours.daysMask)}, ${describeWindow(aiHours.startMinute, aiHours.endMinute)}`;

/** How many chosen phones are named before the rest are counted. */
const PHONES_NAMED = 2;

/** "All phones", or the chosen phones by name: "Reception, Lab desk and 3 more". */
export const describePhones = (aiHours: Pick<AiHoursView, 'allPhones' | 'phones'>): string => {
  if (aiHours.allPhones) {
    return 'All phones';
  }
  const named = aiHours.phones.slice(0, PHONES_NAMED).map((phone) => phone.label);
  const rest = aiHours.phones.length - named.length;
  return rest > 0 ? `${named.join(', ')} and ${String(rest)} more` : named.join(', ');
};

/** Which phones follow the window, with an icon so it reads as a target, not a name. */
const PhonesChip = ({ aiHours }: { readonly aiHours: AiHoursView }) => (
  <span
    className={cn(
      'inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 font-semibold text-[0.6875rem]',
      aiHours.allPhones ? 'bg-accent-surface text-accent' : 'bg-surface-muted text-default',
    )}
  >
    <Smartphone size={11} aria-hidden="true" className="shrink-0" />
    <span className="truncate">{describePhones(aiHours)}</span>
  </span>
);

/** Who last saved the window, and when, in the clinic's time zone. */
const savedBy = (aiHours: AiHoursView, timeZone: string): string => {
  const edited = aiHours.version > 1;
  const who = edited ? aiHours.updatedBy : aiHours.createdBy;
  const when = edited ? aiHours.updatedAt : aiHours.createdAt;
  return `${edited ? 'Changed' : 'Added'}${who === null ? '' : ` by ${who}`} · ${formatDateTime(when, timeZone)}`;
};

/**
 * One window of AI hours: its days, its times, whether it runs into the next day or is off,
 * and its name. `actions` are the edit and delete buttons, left out where the hours are only
 * shown. `compact` drops who saved it, for the read-only view on a phone.
 */
export const AiHoursRow = ({
  aiHours,
  timeZone,
  actions,
  compact = false,
  dimmed = false,
}: {
  readonly aiHours: AiHoursView;
  readonly timeZone: string;
  readonly actions?: ReactNode;
  readonly compact?: boolean;
  /** Drawn as not in use, as for hours removed from the SIM the row is listed under. */
  readonly dimmed?: boolean;
}) => {
  const overnight = runsPastMidnight(aiHours.startMinute, aiHours.endMinute);
  const window = describeWindow(aiHours.startMinute, aiHours.endMinute).replace(' next day', '');

  return (
    <li
      className={cn(
        'flex items-center justify-between gap-3 rounded-xl border border-border px-3.5 py-2.5',
        aiHours.enabled && !dimmed ? 'bg-surface' : 'border-dashed bg-surface-sunken',
      )}
    >
      <div
        className={cn('flex min-w-0 flex-col gap-1', (!aiHours.enabled || dimmed) && 'opacity-70')}
      >
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <DayChips mask={aiHours.daysMask} />
          <strong className="font-bold text-default text-sm tabular-nums">{window}</strong>
          {overnight && <Badge kind="info">Next day</Badge>}
          {!aiHours.enabled && <Badge kind="neutral">Off</Badge>}
          {aiHours.name !== null && (
            <span className="truncate font-semibold text-muted text-sm">{aiHours.name}</span>
          )}
          <PhonesChip aiHours={aiHours} />
        </span>
        {!compact && <span className="text-muted text-xs">{savedBy(aiHours, timeZone)}</span>}
      </div>
      {actions !== undefined && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </li>
  );
};

/** The first day a window runs on, Monday 0, so the list reads through the week in order. */
const firstDay = (mask: number): number => {
  const index = WEEKDAYS.findIndex((weekday) => hasDay(mask, weekday));
  return index === -1 ? WEEKDAYS.length : index;
};

/** Through the week as the phone shows it: by first day, then by start time. */
export const byWeekOrder = (rows: readonly AiHoursView[]): readonly AiHoursView[] =>
  [...rows].sort(
    (a, b) => firstDay(a.daysMask) - firstDay(b.daysMask) || a.startMinute - b.startMinute,
  );
