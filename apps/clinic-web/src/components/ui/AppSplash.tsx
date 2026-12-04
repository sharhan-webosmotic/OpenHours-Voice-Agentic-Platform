import { Spinner } from './Spinner';

/**
 * The one screen shown while the application starts (2026-12-04).
 *
 * ONE SPLASH, NOT A SEQUENCE. Restoring the session and fetching the signed-in frame used to
 * show two different loaders, with different words in different places, one after the other,
 * and the page then a third. Both waits now render this same screen, so moving from one to
 * the other is invisible, and the first change anyone sees is the page taking shape.
 *
 * Only the spinner: no logo (at the clinic's request) and no words, because words would have
 * to change as the steps do. The label is read to a screen reader, which is told what the
 * wait is for.
 */
export const AppSplash = ({ label }: { readonly label: string }) => (
  <div
    role="status"
    aria-label={label}
    className="flex min-h-screen items-center justify-center bg-background text-accent"
  >
    <Spinner className="size-8" />
  </div>
);
