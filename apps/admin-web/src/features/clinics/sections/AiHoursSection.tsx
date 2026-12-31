import { WEEKDAYS, type AiHoursWindow } from '@clinicai/shared';
import { cn } from '../../../components/ui/cn';
import { EmptyState } from '../../../components/ui/EmptyState';
import { SectionCard } from '../SectionCard';
import { SHORT_DAY, describeDays, describeWindow, hasDay } from './aiHours';

/** The window's days as seven chips, the chosen ones filled, as on the clinic's own dashboard. */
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

/**
 * The hours in which calls actually reach the AI: hours that are switched on, on a phone that is
 * signed in and tested. The clinic sets them on its dashboard, and hours no phone follows yet are
 * not listed, because no call is answered in them.
 */
export const AiHoursSection = ({ hours }: { readonly hours: readonly AiHoursWindow[] }) => (
  <SectionCard
    title="AI hours"
    source="records"
    description="When the AI receptionist answers this clinic's calls. The clinic sets these on its own dashboard, under Mobile App."
    canWrite
  >
    {hours.length === 0 ? (
      <EmptyState
        title="The AI is not answering at any hour yet"
        body="Hours appear here once the clinic has added them and a phone that follows them is signed in and tested."
      />
    ) : (
      <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="AI hours">
        {hours.map((window) => (
          <li
            key={`${String(window.daysMask)}:${String(window.startMinute)}:${String(window.endMinute)}`}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border px-4 py-3"
          >
            <DayChips mask={window.daysMask} />
            <strong className="font-bold text-default text-sm tabular-nums">
              {describeWindow(window.startMinute, window.endMinute)}
            </strong>
          </li>
        ))}
      </ul>
    )}
  </SectionCard>
);
