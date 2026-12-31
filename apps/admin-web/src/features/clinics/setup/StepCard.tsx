import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { ClinicDetailView } from '@clinicai/api-client';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { LeaveGuard } from '../../../components/ui/LeaveGuard';

/** Where a step stands on the path, handed to each one by the page. */
export type StepFlow = {
  readonly back: string | undefined;
  readonly done: boolean;
  /** An owner has been added and can answer this step on the clinic dashboard. */
  readonly ownerCan: boolean;
  /** Reads the clinic again, then opens the next step. */
  readonly next: () => Promise<void>;
};

export type StepProps = { readonly clinic: ClinicDetailView; readonly flow: StepFlow };

/**
 * One question of the setup.
 *
 * ONE BUTTON, ALWAYS PRESSABLE, WHOSE WORDS SAY WHAT IT WILL DO. Whatever has been filled in is
 * saved and the path goes on. Nothing here is required before moving on, because answers arrive
 * over several conversations, and the last page lists what is still missing.
 */
export const StepCard = ({
  title,
  help,
  flow,
  unsaved,
  guard = unsaved,
  saving,
  error,
  onSave,
  children,
}: {
  readonly title: string;
  readonly help: string;
  readonly flow: StepFlow;
  /** There is something to save. */
  readonly unsaved: boolean;
  /** Something was typed that leaving would lose. Suggested wording is not. */
  readonly guard?: boolean | undefined;
  readonly saving: boolean;
  readonly error?: string | undefined;
  /** Saves what there is and moves on, or explains itself through `error` and stays. */
  readonly onSave: () => Promise<void>;
  readonly children: ReactNode;
}) => {
  const heading = useRef<HTMLHeadingElement>(null);

  // A new step starts at its top, and a screen reader or a keyboard starts at its question.
  useEffect(() => {
    document.documentElement.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, []);

  const label = unsaved
    ? 'Save and continue'
    : flow.done
      ? 'Continue'
      : flow.ownerCan
        ? 'Leave it for the owner'
        : 'Skip for now';

  return (
    <Card className="min-w-0">
      {/* Not a form: a step can open dialogs that hold one, and forms cannot be nested. */}
      <div className="flex flex-col gap-7">
        <div className="flex flex-col gap-2">
          <h2
            ref={heading}
            tabIndex={-1}
            className="m-0 font-bold text-default text-xl tracking-[-0.4px] outline-none"
          >
            {title}
          </h2>
          <p className="m-0 max-w-prose text-muted text-sm leading-relaxed">{help}</p>
        </div>
        {children}
        {error !== undefined && <Alert kind="danger">{error}</Alert>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-border-chrome border-t pt-5">
          {flow.back === undefined ? (
            <span />
          ) : (
            <Link
              to={flow.back}
              className="inline-flex min-h-10 min-w-10 items-center font-semibold text-muted text-sm hover:underline"
            >
              Back
            </Link>
          )}
          <Button
            size="lg"
            kind={unsaved || flow.done ? 'primary' : 'secondary'}
            loading={saving}
            onClick={() => void onSave()}
          >
            {label}
          </Button>
        </div>
      </div>
      <LeaveGuard
        when={guard && !saving}
        title="Leave without saving?"
        body="What you typed on this step has not been saved, and leaving will lose it."
      />
    </Card>
  );
};
