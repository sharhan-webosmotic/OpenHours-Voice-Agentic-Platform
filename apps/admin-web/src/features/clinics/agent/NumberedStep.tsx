import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cn } from '../../../components/ui/cn';

/** One line of a numbered list of things to do, ticked when it is done. */
export const NumberedStep = ({
  number,
  title,
  done,
  waiting,
  children,
}: {
  readonly number: number;
  readonly title: string;
  readonly done: boolean;
  /** An earlier step has to be finished first. */
  readonly waiting: boolean;
  readonly children: ReactNode;
}) => (
  <li className="grid grid-cols-[32px_minmax(0,1fr)] gap-x-4">
    <span
      className={cn(
        'grid size-8 place-items-center rounded-full font-semibold text-sm',
        done ? 'bg-success-surface text-success' : 'bg-accent-surface text-accent-strong',
      )}
    >
      {done ? (
        <>
          <Check size={16} strokeWidth={3} aria-hidden="true" />
          <span className="sr-only">Done</span>
        </>
      ) : (
        <span aria-hidden="true">{number}</span>
      )}
    </span>
    <div className="flex min-w-0 flex-col gap-3 pt-1 pb-7">
      <h3 className="m-0 font-semibold text-default text-sm">{title}</h3>
      {waiting ? <p className="m-0 text-muted text-xs">Finish the step above first.</p> : children}
    </div>
  </li>
);
