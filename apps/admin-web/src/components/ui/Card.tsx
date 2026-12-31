import type { ReactNode } from 'react';
import { cn } from './cn';

/** A surface panel: the prototype's one container treatment. */
export const Card = ({
  id,
  className,
  padded = true,
  children,
}: {
  /**
   * An anchor target, for a page whose own index links to its sections.
   *
   * Optional and unused by most cards. It exists because the settings screen has a section
   * list beside it, and `#profile` has to land somewhere.
   */
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  /**
   * `false` when the caller sets its own padding in `className`.
   *
   * A PROP, NOT A CLASS TO OVERRIDE, because `cn` joins class names rather than resolving
   * them: `p-0` beside the default `p-6` gave two padding rules, and the stylesheet's order
   * picked `p-6`. So a card that asked for no padding, like the patient profile's tables and
   * the month grid, quietly had 24px of it. Turning the default off is the only reliable way
   * to replace it.
   */
  readonly padded?: boolean | undefined;
  readonly children: ReactNode;
}) => (
  <div
    {...(id === undefined ? {} : { id })}
    className={cn(
      // The card radius, a hairline at 90% of the chrome border, and the card shadow.
      // Every screen's cards share it, so none can drift.
      'rounded-card border border-border-chrome/70 bg-surface shadow-card',
      padded && 'p-6 max-sm:p-4',
      className,
    )}
  >
    {children}
  </div>
);

/**
 * A card's title row: the title and an optional line under it on the left, and a meta chip
 * or an action on the right, as the redesign's reference heads every card ("Next booster",
 * "in 12 days"). One component so every card's heading has the same size and spacing.
 */
export const CardHeader = ({
  title,
  description,
  aside,
  as: Heading = 'h2',
  id,
}: {
  readonly title: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly aside?: ReactNode | undefined;
  readonly as?: 'h2' | 'h3' | undefined;
  readonly id?: string | undefined;
}) => (
  <div className="mb-4 flex items-start justify-between gap-3 max-sm:flex-wrap">
    <div className="flex min-w-0 flex-col gap-0.5">
      <Heading
        {...(id === undefined ? {} : { id })}
        className="m-0 font-semibold text-[0.9375rem] text-default tracking-[-0.2px]"
      >
        {title}
      </Heading>
      {description !== undefined && <p className="m-0 text-muted text-xs">{description}</p>}
    </div>
    {aside !== undefined && <div className="flex shrink-0 items-center gap-2">{aside}</div>}
  </div>
);

/** The small rounded chip a card header carries: "in 12 days", "2 of 3", "Last 7 days". */
export const Chip = ({ children }: { readonly children: ReactNode }) => (
  <span className="inline-flex h-6 items-center rounded-full bg-surface-muted px-2.5 font-semibold text-muted text-xs">
    {children}
  </span>
);
