import { Check } from 'lucide-react';
import { Link } from 'react-router';
import type { ClinicDetailView } from '@clinicai/api-client';
import { ButtonLink } from '../../../components/ui/ButtonLink';
import { Card, CardHeader } from '../../../components/ui/Card';
import { cn } from '../../../components/ui/cn';
import { AskClinic } from './AskClinic';
import { setupPath } from './setupSteps';
import { useSetup } from './useSetup';

/** How far a new clinic has come, and the one button that goes on from there. Gone once it is done. */
export const SetupCard = ({ clinic }: { readonly clinic: ClinicDetailView }) => {
  const { known, steps } = useSetup(clinic);
  const waiting = steps.filter(({ done }) => !done);

  if (!known || waiting.length === 0) {
    return null;
  }
  const clinicId = clinic.organisation.id;

  return (
    <Card className="flex flex-col gap-1">
      <CardHeader
        title="Finish the setup"
        description={`${waiting.length === 1 ? '1 step' : `${String(waiting.length)} steps`} left before patients can call.`}
        aside={
          waiting.some(({ allowed }) => allowed) && (
            <ButtonLink to={setupPath(clinicId)}>Continue setup</ButtonLink>
          )
        }
      />
      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 xl:grid-cols-3">
        {steps.map(({ step, done, allowed }) => {
          const body = (
            <>
              <span
                aria-hidden="true"
                className={cn(
                  'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full',
                  done
                    ? 'bg-success-surface text-success'
                    : 'border border-border-strong border-dashed',
                )}
              >
                {done && <Check size={12} strokeWidth={3} />}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-semibold text-default text-sm">
                  {step.title}
                  <span className="sr-only">{done ? ', done' : ', not done yet'}</span>
                </span>
                <span className="text-muted text-xs">{done ? 'Done' : step.hint}</span>
              </span>
            </>
          );
          const look = 'flex h-full items-start gap-3 rounded-xl bg-surface-muted p-4';
          return (
            <li key={step.slug}>
              {allowed ? (
                <Link
                  to={setupPath(clinicId, step.slug)}
                  className={cn(look, 'transition-colors hover:bg-accent-surface-soft')}
                >
                  {body}
                </Link>
              ) : (
                <div className={look}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="pt-4 empty:hidden">
        <AskClinic clinic={clinic} />
      </div>
    </Card>
  );
};
