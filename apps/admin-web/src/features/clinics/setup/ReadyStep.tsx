import { Check, ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import type { ClinicDetailView, ClinicUserView } from '@clinicai/api-client';
import { ButtonLink } from '../../../components/ui/ButtonLink';
import { Card } from '../../../components/ui/Card';
import { CopyButton } from '../../../components/ui/CopyButton';
import { sectionPath } from '../clinicSections';
import { AskClinic } from './AskClinic';
import { setupPath } from './setupSteps';
import type { StepState } from './useSetup';

const goLiveMessage = (
  clinicName: string,
  number: string,
  owner: ClinicUserView | undefined,
): string =>
  [
    `The AI receptionist for ${clinicName} is ready.`,
    `Patients can call ${number}.`,
    ...(owner === undefined
      ? []
      : [
          `Sign in to the clinic dashboard with ${owner.email}. We will give you the password on a call.`,
        ]),
  ].join('\n');

const StillMissing = ({
  clinic,
  waiting,
}: {
  readonly clinic: ClinicDetailView;
  readonly waiting: readonly StepState[];
}) => (
  <Card className="flex flex-col gap-6">
    <div className="flex flex-col gap-2">
      <h2 className="m-0 font-bold text-default text-xl tracking-[-0.4px]">Almost there</h2>
      <p className="m-0 max-w-prose text-muted text-sm leading-relaxed">
        Everything you entered is saved. These are still needed before patients can call.
      </p>
    </div>
    <ul className="m-0 flex list-none flex-col p-0">
      {waiting.map(({ step, missing, allowed }) => {
        const body = (
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="font-semibold text-default text-sm">{step.title}</span>
            {missing.map((label) => (
              <span key={label} className="text-muted text-xs leading-relaxed">
                {label}
              </span>
            ))}
          </span>
        );
        return (
          <li key={step.slug} className="border-border-chrome border-b last:border-b-0">
            {allowed ? (
              <Link
                to={setupPath(clinic.organisation.id, step.slug)}
                className="flex items-center gap-4 rounded-lg py-3.5 hover:bg-surface-muted"
              >
                {body}
                <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-muted" />
              </Link>
            ) : (
              <div className="flex py-3.5">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
    <AskClinic clinic={clinic} />
  </Card>
);

/** The end of the setup: ready, with the number to give out, or what is still missing. */
export const ReadyStep = ({
  clinic,
  steps,
  owner,
}: {
  readonly clinic: ClinicDetailView;
  readonly steps: readonly StepState[];
  readonly owner: ClinicUserView | undefined;
}) => {
  const { id: clinicId, name } = clinic.organisation;
  const waiting = steps.filter(({ done }) => !done);

  if (waiting.length > 0) {
    return <StillMissing clinic={clinic} waiting={waiting} />;
  }

  const number = clinic.sarvamMapping?.agentPhone ?? undefined;

  return (
    <Card className="flex flex-col items-start gap-6">
      <span
        aria-hidden="true"
        className="grid size-12 place-items-center rounded-full bg-success-surface text-success"
      >
        <Check size={24} strokeWidth={3} />
      </span>
      <div className="flex flex-col gap-2">
        <h2 className="m-0 font-bold text-default text-xl tracking-[-0.4px]">{name} is ready</h2>
        <p className="m-0 max-w-prose text-muted text-sm leading-relaxed">
          Every step is done. Make one test call before you give the number out.
        </p>
      </div>
      {number !== undefined && (
        <div className="flex w-full flex-col items-start gap-3 rounded-xl bg-surface-muted p-5">
          <span className="text-muted text-xs">The number patients dial</span>
          <strong className="font-bold text-2xl text-default tracking-[-0.5px]">{number}</strong>
          <CopyButton
            value={goLiveMessage(name, number, owner)}
            label="Copy a message for the clinic"
          />
        </div>
      )}
      <div className="flex flex-wrap gap-2.5">
        <ButtonLink to={sectionPath(clinicId)}>Open the clinic</ButtonLink>
        <ButtonLink to="/clinics/new" kind="secondary">
          Add another clinic
        </ButtonLink>
      </div>
    </Card>
  );
};
