import type { ReactNode } from 'react';
import { cn } from './cn';

/**
 * Placeholders in the shape of what is loading (2026-12-04).
 *
 * A screen that keeps its layout while its data arrives reads as fast, and nothing jumps when
 * the rows land. Used for the first load of a screen, a list or a table; a short wait inside
 * a form or a dialog keeps the spinner (`Loading`), which is quieter for a second's wait.
 *
 * Each shape is one `status` region carrying its label, `aria-busy`, with the blocks inside
 * hidden from assistive technology: a screen reader hears "Loading the patients" once rather
 * than a list of empty shapes. The pulse stops under a reduced-motion preference.
 *
 * The clinic dashboard's copy (D-009), drawn with this console's tokens: its cards and tables
 * are `rounded-xl` on `border-border`, where the dashboard has `rounded-card` and a chrome border.
 */

/** One placeholder block. Size and shape come from the class. */
export const Skeleton = ({ className }: { readonly className?: string | undefined }) => (
  <span
    aria-hidden="true"
    className={cn(
      'block animate-pulse rounded-md bg-border/60 motion-reduce:animate-none',
      className,
    )}
  />
);

/** The region every shape sits in: announced once, by its label. */
export const SkeletonRegion = ({
  label,
  className,
  children,
}: {
  readonly label: string;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) => (
  <div role="status" aria-label={label} aria-busy="true" className={className}>
    {children}
  </div>
);

// Widths vary row to row so the placeholder reads as text rather than as a grid of bars.
const WIDTHS = ['w-3/4', 'w-1/2', 'w-2/3', 'w-5/12', 'w-7/12', 'w-1/3'] as const;
const widthFor = (index: number): string => WIDTHS[index % WIDTHS.length] ?? 'w-1/2';

/** A table's card, header and rows, as the `Table` primitive draws them. */
export const TableSkeleton = ({
  label,
  columns = 5,
  rows = 6,
}: {
  readonly label: string;
  readonly columns?: number;
  readonly rows?: number;
}) => (
  <SkeletonRegion
    label={label}
    className="overflow-hidden rounded-xl border border-border bg-surface shadow-card"
  >
    <div className="flex gap-6 border-border border-b px-5 py-4">
      {Array.from({ length: columns }, (_, column) => (
        <Skeleton key={column} className="h-2.5 flex-1" />
      ))}
    </div>
    {Array.from({ length: rows }, (_, row) => (
      <div
        key={row}
        className="flex items-center gap-6 border-border border-b px-5 py-4 last:border-b-0"
      >
        {Array.from({ length: columns }, (_, column) => (
          <span key={column} className="flex-1">
            <Skeleton className={cn('h-3', column === 0 ? 'w-4/5' : widthFor(row + column))} />
          </span>
        ))}
      </div>
    ))}
  </SkeletonRegion>
);

/** The rows of a list: an icon tile beside two lines, and a pill. */
const ListRows = ({ rows }: { readonly rows: number }) =>
  Array.from({ length: rows }, (_, row) => (
    <div key={row} className="flex items-center gap-3">
      <Skeleton className="size-9 shrink-0 rounded-xl" />
      <span className="flex flex-1 flex-col gap-2">
        <Skeleton className={cn('h-3', widthFor(row))} />
        <Skeleton className={cn('h-2.5', widthFor(row + 3))} />
      </span>
      <Skeleton className="h-6 w-16 shrink-0 rounded-full" />
    </div>
  ));

/**
 * Rows of an icon tile beside two lines: calls, a day's appointments, files. Without a label
 * it is part of a larger shape that announces itself, and is hidden on its own.
 */
export const ListSkeleton = ({
  label,
  rows = 4,
  className,
}: {
  readonly label?: string | undefined;
  readonly rows?: number;
  readonly className?: string | undefined;
}) =>
  label === undefined ? (
    <div aria-hidden="true" className={cn('flex flex-col gap-3', className)}>
      <ListRows rows={rows} />
    </div>
  ) : (
    <SkeletonRegion label={label} className={cn('flex flex-col gap-3', className)}>
      <ListRows rows={rows} />
    </SkeletonRegion>
  );

/** A card of a title and a few lines, for a section whose shape varies. */
const CardSkeleton = ({ lines = 4 }: { readonly lines?: number }) => (
  <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-6 shadow-card">
    <Skeleton className="h-4 w-40" />
    <Skeleton className="h-2.5 w-64 max-w-full" />
    <div className="flex flex-col gap-3 pt-2">
      {Array.from({ length: lines }, (_, line) => (
        <Skeleton key={line} className={cn('h-3', widthFor(line))} />
      ))}
    </div>
  </div>
);

/** A screen of cards: settings, a profile, staff and services. */
export const PageSkeleton = ({
  label,
  cards = 2,
}: {
  readonly label: string;
  readonly cards?: number;
}) => (
  <SkeletonRegion label={label} className="flex flex-col gap-5">
    <div className="flex flex-col gap-2.5">
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-3 w-72 max-w-full" />
    </div>
    {Array.from({ length: cards }, (_, card) => (
      <CardSkeleton key={card} lines={card === 0 ? 5 : 3} />
    ))}
  </SkeletonRegion>
);
