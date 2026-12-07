import { useEffect, useState } from 'react';
import { cn } from './cn';
import { Spinner } from './Spinner';

/**
 * A short wait, centred where the data will appear (2026-12-04).
 *
 * For a wait inside a form, a card or a dialog: free times being worked out, a history being
 * read. A screen or a list loading for the first time shows its skeleton instead
 * (`Skeleton`), and the application starting shows `AppSplash`.
 *
 * Always a `status` region with its label, so a screen reader hears what is loading. No words
 * on screen: a card waiting stays quiet beside the ones that have loaded.
 */
export const Loading = ({
  label = 'Loading',
  className,
}: {
  /** What is loading, read aloud: "Loading the free times". */
  readonly label?: string | undefined;
  readonly className?: string | undefined;
}) => (
  <div
    role="status"
    aria-label={label}
    className={cn('flex items-center justify-center py-10 text-accent', className)}
  >
    <Spinner className="size-6" />
  </div>
);

/** Below this a wait is not shown at all: a spinner that flashes for a moment reads as a glitch. */
const SHOW_AFTER_MS = 300;

/**
 * `Loading`, but only once the wait has lasted long enough to notice.
 *
 * For moving between screens, whose code is fetched ahead of time and is almost always there
 * already. Showing a spinner for the few milliseconds it takes to arrive would put a flicker
 * between every screen and the next.
 */
export const DelayedLoading = ({ label }: { readonly label: string }) => {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setShown(true);
    }, SHOW_AFTER_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);

  return shown ? <Loading label={label} /> : null;
};
