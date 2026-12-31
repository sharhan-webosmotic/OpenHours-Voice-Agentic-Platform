import { cn } from './cn';

/**
 * The ClinicAI mark and wordmark (the 2026-11-25 redesign).
 *
 * THE MARK is a heart with a pulse running through it: the clinic, and the voice that answers
 * its telephone. It sits on the application's brand gradient (`--ca-gradient-brand`), which
 * each application defines for itself, so the console's mark is its own colours with no second
 * asset and no `app` prop. The glyph is white and drawn with strokes only, so it holds at the
 * 36px the sidebar uses and at a favicon's 16px.
 *
 * THE WORDMARK sets "AI" in the accent, which is the one place the product's name carries the
 * application colour.
 */
export const LogoMark = ({ className }: { readonly className?: string | undefined }) => (
  <span
    className={cn(
      'grid size-9 shrink-0 place-items-center rounded-[11px] bg-[image:var(--ca-gradient-brand)] shadow-accent-strong',
      className,
    )}
  >
    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none">
      <path
        d="M12 20s-7.5-4.6-7.5-10.1A4.15 4.15 0 0 1 12 7.6a4.15 4.15 0 0 1 7.5 2.3C19.5 15.4 12 20 12 20Z"
        stroke="#fff"
        strokeOpacity="0.55"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M3.5 12.5h4l1.6-3.2 2.6 6.2 2.1-4.5 1.2 1.5h5.5"
        stroke="#fff"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  </span>
);

export const Logo = ({
  subtitle,
  className,
}: {
  readonly subtitle?: string | undefined;
  readonly className?: string | undefined;
}) => (
  <span className={cn('inline-flex items-center gap-2.5', className)}>
    <LogoMark />
    <span className="flex items-baseline gap-1.5">
      <span className="font-bold text-[1.1875rem] text-default tracking-[-0.6px]">
        Clinic<span className="text-accent">AI</span>
      </span>
      {subtitle !== undefined && (
        <span className="rounded-full bg-accent-surface px-2 py-0.5 font-semibold text-[0.6875rem] text-accent-strong">
          {subtitle}
        </span>
      )}
    </span>
  </span>
);
