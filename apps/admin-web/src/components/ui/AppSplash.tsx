import { Spinner } from './Spinner';

/**
 * The one screen shown while the console starts (2026-12-04).
 *
 * ONE SPLASH, NOT A SEQUENCE. Restoring the session and loading the first screen used to show
 * different loaders one after the other. The clinic dashboard's copy (D-009). Only the
 * spinner: no logo (at the clinic's request) and no words, because words would have to change
 * as the steps do. The label is read to a screen reader.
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
