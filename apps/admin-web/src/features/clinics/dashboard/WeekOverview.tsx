import { cn } from '../../../components/ui/cn';
import { DAY_NAMES, ORDER, shortTime, toTime, type WeekHours } from './WeeklyHoursEditor';

/**
 * A week of hours to read: what somebody who may not change it sees in place of the editor.
 *
 * Every range of every day is already here, so an editor that is switched off would only repeat
 * one day of it, below the rest and off the screen.
 */
export const WeekOverview = ({ week }: { readonly week: WeekHours }) => (
  <ul className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="Days of the week">
    {ORDER.map((weekday) => {
      const segments = week.find((day) => day.weekday === weekday)?.segments ?? [];
      const open = segments.length > 0;

      return (
        <li
          key={weekday}
          className="flex min-h-11 items-center gap-3 rounded-xl bg-surface-muted px-3.5 py-2"
        >
          <span
            aria-hidden="true"
            className={cn('size-2 shrink-0 rounded-full', open ? 'bg-success' : 'bg-subtle')}
          />
          <span className="w-24 shrink-0 font-semibold text-default text-sm">
            {DAY_NAMES[weekday]}
          </span>
          {open ? (
            <span className="flex flex-wrap gap-1.5">
              {segments.map(({ opensAtMinute, closesAtMinute }) => (
                <span
                  key={opensAtMinute}
                  className="rounded-lg border border-border-chrome bg-surface px-2.5 py-1 text-default text-xs tabular-nums"
                >
                  {`${shortTime(toTime(opensAtMinute))} to ${shortTime(toTime(closesAtMinute))}`}
                </span>
              ))}
            </span>
          ) : (
            <span className="text-muted text-sm">Day off</span>
          )}
        </li>
      );
    })}
  </ul>
);
