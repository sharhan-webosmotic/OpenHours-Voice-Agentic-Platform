import { Check } from 'lucide-react';
import { Link } from 'react-router';
import { cn } from '../../../components/ui/cn';

export type RailItem = {
  readonly key: string;
  readonly title: string;
  readonly done: boolean;
  /** Left out for a step that cannot be opened from here. */
  readonly to?: string | undefined;
};

const Mark = ({
  number,
  done,
  current,
}: {
  readonly number: number;
  readonly done: boolean;
  readonly current: boolean;
}) => (
  <span
    aria-hidden="true"
    className={cn(
      'grid size-7 shrink-0 place-items-center rounded-full font-semibold text-xs',
      done
        ? 'bg-success-surface text-success'
        : current
          ? 'bg-accent text-inverse'
          : 'bg-surface text-muted',
    )}
  >
    {done ? <Check size={14} strokeWidth={3} /> : number}
  </span>
);

/**
 * The whole path at a glance: what is done, where this is, and what comes next.
 *
 * Any step opens at any time. On a phone the list becomes one line of words over a bar, because
 * seven rows would push the question itself off the screen.
 */
export const SetupRail = ({
  items,
  current,
}: {
  readonly items: readonly RailItem[];
  /** Undefined on the closing page, which is after the last step. */
  readonly current: string | undefined;
}) => {
  const place = items.findIndex(({ key }) => key === current);
  const doneCount = items.filter(({ done }) => done).length;

  return (
    <nav aria-label="Setup steps" className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 lg:hidden">
        <span className="text-muted text-xs">
          {place === -1
            ? `${String(doneCount)} of ${String(items.length)} steps done`
            : `Step ${String(place + 1)} of ${String(items.length)}`}
        </span>
        <div aria-hidden="true" className="flex gap-1.5">
          {items.map(({ key, done }) => (
            <span
              key={key}
              className={cn(
                'h-1.5 flex-1 rounded-full',
                key === current ? 'bg-accent' : done ? 'bg-success' : 'bg-border',
              )}
            />
          ))}
        </div>
      </div>
      <ol className="m-0 flex list-none flex-col gap-1 p-0 max-lg:hidden">
        {items.map(({ key, title, done, to }, index) => {
          const isCurrent = key === current;
          const row = (
            <>
              <Mark number={index + 1} done={done} current={isCurrent} />
              <span className="min-w-0">{title}</span>
              {done && <span className="sr-only">, done</span>}
            </>
          );
          const look = cn(
            'flex min-h-11 items-center gap-3 rounded-xl px-2.5 text-sm transition-colors',
            isCurrent ? 'bg-surface font-semibold text-default shadow-control' : 'text-muted',
          );
          return (
            <li key={key}>
              {to === undefined ? (
                <span aria-current={isCurrent ? 'step' : undefined} className={look}>
                  {row}
                </span>
              ) : (
                <Link
                  to={to}
                  aria-current={isCurrent ? 'step' : undefined}
                  className={cn(look, !isCurrent && 'hover:bg-surface hover:text-default')}
                >
                  {row}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
};
