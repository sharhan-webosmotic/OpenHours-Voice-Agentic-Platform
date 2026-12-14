import { Component, type ErrorInfo, type ReactNode } from 'react';
import { House, RotateCw, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Logo } from '../components/ui/Logo';
import { HOME_PATH } from '../lib/basePath';

/**
 * The last line before a white screen.
 *
 * WHAT IT DOES NOT DO IS THE INTERESTING PART: it never renders the error. A React error
 * message can carry a prop value, and in this product a prop value can be a patient's
 * name, phone number or note. So the user is told that something failed and offered a
 * reload, and the detail goes to the console in development only.
 *
 * It is a class because an error boundary has to be: `componentDidCatch` has no hook
 * equivalent.
 */

type Props = { readonly children: ReactNode };
type State = { readonly failed: boolean };

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    if (import.meta.env.DEV) {
      // Development only. In production this would be the one place patient data could
      // reach a log, and an error-tracking integration is a later, reviewed decision.
      // eslint-disable-next-line no-console -- development-only diagnostic, see comment. M1-13 adds reporting.
      console.error(error, info.componentStack);
    }
  }

  override render(): ReactNode {
    if (!this.state.failed) {
      return this.props.children;
    }

    /*
     * REDESIGNED (2026-11-30): an icon, a plain heading, the reassurance first, a reload and a
     * way home for when a reload does not help, and who to tell if it keeps happening. Still
     * nothing about the error itself, for the reason above. The home link is a plain anchor:
     * this sits outside the router, which may be what failed.
     */
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="flex w-full max-w-[460px] flex-col items-center gap-6">
          <Logo />
          <div className="flex w-full flex-col items-center gap-5 rounded-[24px] border border-border bg-surface px-8 py-9 text-center shadow-card">
            <span
              aria-hidden="true"
              className="grid size-14 place-items-center rounded-2xl bg-warning-surface text-warning"
            >
              <TriangleAlert size={26} />
            </span>
            <div className="flex flex-col gap-2">
              <h1 className="m-0 font-bold text-[1.375rem] text-default tracking-[-0.3px]">
                Something went wrong
              </h1>
              <p className="m-0 text-muted text-sm leading-relaxed">
                This page could not be shown. Nothing was lost: every booking, patient and call is
                saved as it was. Reloading usually puts it right.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-success-surface px-3 py-1 font-semibold text-success text-xs">
              <ShieldCheck size={13} aria-hidden="true" />
              Your data is safe
            </span>
            <div className="flex w-full flex-col gap-2.5 sm:flex-row sm:justify-center">
              <Button onClick={() => window.location.reload()}>
                <RotateCw size={15} aria-hidden="true" />
                Reload the page
              </Button>
              <a
                href={HOME_PATH}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-border bg-surface px-5 font-semibold text-default text-sm hover:bg-background"
              >
                <House size={15} aria-hidden="true" />
                Back to the console
              </a>
            </div>
          </div>
          <p className="m-0 max-w-[380px] text-center text-subtle text-xs leading-relaxed">
            If this keeps happening, tell your ClinicAI contact what you were doing when it
            appeared. No details of the error are shown here, because they can contain patient
            information.
          </p>
        </div>
      </main>
    );
  }
}
