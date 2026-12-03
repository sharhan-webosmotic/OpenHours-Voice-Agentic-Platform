import { useId } from 'react';
import type { ReportKpiCard, ReportKpiTone } from '@clinicai/shared';
import { cn } from '../../components/ui/cn';

/**
 * A report's summary as two or three cards, each with one figure to read first and the
 * figures that break it down under it, as the Overview's "today" card pairs its ring with
 * Completed, Pending and Cancelled. The grouping is the shared table the PDF draws from too
 * (D-029), so the screen and the file show the same cards.
 */

const DOTS: Readonly<Record<ReportKpiTone, string>> = {
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
};

/** Static class names per card count, so the grid never leaves an empty third column. */
const GRIDS: Readonly<Record<number, string>> = {
  1: 'sm:grid-cols-2 md:grid-cols-3',
  2: 'sm:grid-cols-2',
};

const KpiCard = ({ card }: { readonly card: ReportKpiCard }) => {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="@container flex min-w-0 flex-col gap-2 rounded-2xl border border-border-chrome/70 bg-surface-muted/60 px-4 py-3"
    >
      <h3 id={headingId} className="m-0 font-semibold text-muted text-xs uppercase tracking-wide">
        {card.heading}
      </h3>
      {/*
       * Side by side once the card is wide enough, as the Overview's "today" card sits its ring
       * beside its breakdown: the figures stay above the fold and the table starts sooner. A
       * narrow card (a phone, or three across on a tablet) stacks them instead.
       *
       * The body fills the card, and cards in a row share one height, so centring the number
       * in it puts every card's number on one line, and starting the rows at the top lines up
       * each card's first row, however many rows each has.
       */}
      <dl className="m-0 flex flex-1 flex-col gap-2 @[18rem]:flex-row @[18rem]:gap-4">
        {card.headline !== undefined && (
          // The number sits above its label on screen; the label still comes first to a reader.
          <div className="flex shrink-0 flex-col-reverse gap-0.5 @[18rem]:self-center">
            <dt className="text-muted text-xs">{card.headline.label}</dt>
            <dd className="m-0 font-bold text-2xl text-default tabular-nums tracking-[-0.6px]">
              {card.headline.value}
            </dd>
          </div>
        )}
        {card.items.length > 0 && (
          <div className="flex min-w-0 flex-1 flex-col border-border-chrome/70 border-t pt-1 @[18rem]:border-t-0 @[18rem]:border-l @[18rem]:pt-0 @[18rem]:pl-4">
            {card.items.map((item) => (
              <div
                key={item.label}
                className="flex items-baseline justify-between gap-3 border-border-chrome/50 border-b py-1 last:border-b-0"
              >
                <dt className="flex min-w-0 items-center gap-2 text-muted text-sm">
                  {item.tone !== undefined && (
                    <span
                      aria-hidden="true"
                      className={cn('size-2 shrink-0 rounded-full', DOTS[item.tone])}
                    />
                  )}
                  {item.label}
                </dt>
                <dd className="m-0 shrink-0 font-semibold text-default text-sm tabular-nums">
                  {item.value}
                </dd>
              </div>
            ))}
          </div>
        )}
      </dl>
    </section>
  );
};

export const ReportKpis = ({ cards }: { readonly cards: readonly ReportKpiCard[] }) =>
  cards.length === 0 ? null : (
    <div className={cn('grid gap-3', GRIDS[cards.length] ?? 'md:grid-cols-3')}>
      {cards.map((card) => (
        <KpiCard key={card.heading} card={card} />
      ))}
    </div>
  );
