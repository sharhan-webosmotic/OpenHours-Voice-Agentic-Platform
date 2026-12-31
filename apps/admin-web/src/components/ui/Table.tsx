import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cn } from './cn';
import { SourceFlag, type Source } from './SourceFlag';

/** A column's heading, with where its values come from when the page mixes two systems. */
export type Heading = string | { readonly label: string; readonly source: Source };

/**
 * A data table, and a status pill to put in one.
 *
 * ONE COPY PER APPLICATION (D-009), and this is the dashboard's. It arrived here by being
 * ported from the console rather than rewritten, because the two are the same table and a
 * second design of it would be a divergence with no reason behind it. A change to one has to
 * be applied to the other: nothing enforces that, which is the cost D-009 accepts.
 *
 * REAL TABLE SEMANTICS, not a grid of divs. A clinic list is tabular data, and a screen
 * reader user navigating it needs the row and column relationships that `<table>` gives for
 * free and that `role="table"` on divs only approximates. The caption is visually hidden
 * rather than absent, because a table with no accessible name is announced as "table" and
 * nothing else.
 *
 * THE WRAPPER IS POSITIONED so a wide table scrolls inside its card and never widens the page.
 * An `sr-only` label in a cell is absolutely positioned, and an absolute box escapes an
 * overflow clip unless the clipping box is, or contains, its containing block. Without
 * `relative` here, the patient directory's "View profile" labels made the whole page scroll
 * sideways at tablet width (2026-12-03).
 */

export const Table = ({
  caption,
  head,
  children,
  stacked = false,
}: {
  /** Describes the table to a screen reader. Required, deliberately. */
  readonly caption: string;
  readonly head: readonly Heading[];
  readonly children: ReactNode;
  readonly stacked?: boolean | undefined;
}) => (
  <div className="relative overflow-x-auto rounded-card border border-border-chrome/70 bg-surface shadow-card">
    <table
      className={cn(
        'w-full border-collapse text-sm',
        stacked && 'max-md:block md:max-2xl:[&_td]:px-3 md:max-2xl:[&_th]:px-3',
      )}
    >
      <caption className="sr-only">{caption}</caption>
      <thead className={cn(stacked && 'max-md:hidden')}>
        <tr>
          {head.map((heading) => (
            <th
              key={typeof heading === 'string' ? heading : heading.label}
              scope="col"
              // The reference's header: uppercase, lightly tracked, on a sunken band. Never
              // wrapped: a narrow column at tablet width broke "Time & date" one word per line,
              // and the card scrolls sideways when the headings do not fit.
              className="whitespace-nowrap border-border-chrome border-b bg-surface px-5 py-3.5 text-left align-top font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]"
            >
              {typeof heading === 'string' ? (
                heading
              ) : (
                <span className="flex flex-col items-start gap-1.5">
                  {heading.label}
                  <SourceFlag source={heading.source} tight />
                </span>
              )}
            </th>
          ))}
        </tr>
      </thead>
      <tbody
        className={cn(
          stacked &&
            'max-md:block max-md:[&>tr]:relative max-md:[&>tr]:grid max-md:[&>tr]:grid-cols-[minmax(0,1fr)_auto] max-md:[&>tr]:items-center max-md:[&>tr]:gap-x-3 max-md:[&>tr]:gap-y-2.5 max-md:[&>tr]:px-4 max-md:[&>tr]:py-4 max-md:[&_td]:p-0 max-md:[&_td:empty]:hidden',
        )}
      >
        {children}
      </tbody>
    </table>
  </div>
);

export const Row = ({
  children,
  className,
  onClick,
}: {
  readonly children: ReactNode;
  /** Extra classes for one row, such as the tint that marks a kind of row apart. */
  readonly className?: string | undefined;
  /**
   * A click anywhere on the row, as a convenience for the pointer. NOT the accessible way in:
   * a row that is a button breaks the table for a screen reader, so a row that opens something
   * also holds a real button (the patient's name, on the appointment list).
   */
  readonly onClick?: (() => void) | undefined;
}) => (
  <tr
    onClick={onClick}
    className={cn(
      'border-border-chrome border-b transition-colors last:border-b-0 hover:bg-surface-muted',
      onClick !== undefined && 'cursor-pointer',
      className,
    )}
  >
    {children}
  </tr>
);

export const Cell = ({
  children,
  muted = false,
  className,
}: {
  readonly children: ReactNode;
  readonly muted?: boolean | undefined;
  /** Extra classes for one cell, such as the positioning a row's edge marker needs. */
  readonly className?: string | undefined;
}) => (
  <td className={cn('px-5 py-3.5', muted ? 'text-muted' : 'text-default', className)}>
    {children}
  </td>
);

/**
 * `done` is a finished thing (a completed visit): an outlined pill with a tick rather than a
 * coloured one with a dot, so "it happened" never looks like "it is confirmed" (both were
 * green until 2026-11-25, and the two read as the same chip).
 */
export type BadgeKind = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'done';

const BADGES: Record<BadgeKind, string> = {
  neutral: 'bg-surface-muted text-muted',
  // The reference's AI Booking pill: the accent on its own pale tint.
  info: 'bg-accent-surface text-accent-strong',
  success: 'bg-success-surface text-success',
  warning: 'bg-warning-surface text-warning',
  danger: 'bg-danger-surface text-danger',
  done: 'border border-border-strong bg-surface text-default',
};

/**
 * A short status label.
 *
 * The text carries the meaning and the colour only reinforces it, which is the house rule:
 * a badge that says nothing and is merely green is unreadable in monochrome and to anyone
 * who cannot distinguish it from the red one beside it.
 */
export const Badge = ({
  kind = 'neutral',
  children,
}: {
  readonly kind?: BadgeKind | undefined;
  readonly children: ReactNode;
}) => (
  <span
    className={cn(
      'inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full pr-2.5 pl-2 font-semibold text-xs',
      BADGES[kind],
    )}
  >
    {/* A dot in the badge's own colour, or a tick when done: decoration, the word carries it. */}
    {kind === 'done' ? (
      <Check size={12} strokeWidth={3} aria-hidden="true" className="shrink-0 text-success" />
    ) : (
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
    )}
    {children}
  </span>
);
