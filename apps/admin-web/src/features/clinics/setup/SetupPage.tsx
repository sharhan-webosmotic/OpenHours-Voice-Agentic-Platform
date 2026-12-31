import type { ReactNode } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import type { ClinicDetailView } from '@clinicai/api-client';
import { PageSkeleton } from '../../../components/ui/Skeleton';
import { sectionPath } from '../clinicSections';
import { ClinicUnavailable } from '../ClinicUnavailable';
import { useClinic } from '../useClinics';
import { WhenCurrent } from '../WhenCurrent';
import { AgentStep } from './AgentStep';
import { AskClinic } from './AskClinic';
import { GreetingStep } from './GreetingStep';
import { OfferStep } from './OfferStep';
import { OwnerStep } from './OwnerStep';
import { PlaceStep } from './PlaceStep';
import { ReadyStep } from './ReadyStep';
import { RulesStep } from './RulesStep';
import { SetupFrame } from './SetupFrame';
import { READY, setupPath, type SetupSlug } from './setupSteps';
import type { StepProps } from './StepCard';
import { useSetup } from './useSetup';

/**
 * The guided setup of one clinic: one question at a time, from its owner to its first call.
 *
 * IT OPENS WHERE THE LAST PERSON STOPPED. There is no saved position: the first step that is not
 * done is worked out from what is stored, so it is right whoever filled in the rest and wherever
 * they did it, the clinic's own dashboard included.
 */
const Guide = ({
  clinic,
  wanted,
  refreshing,
  refresh,
}: {
  readonly clinic: ClinicDetailView;
  readonly wanted: string | undefined;
  readonly refreshing: boolean;
  readonly refresh: () => Promise<unknown>;
}) => {
  const navigate = useNavigate();
  const { known, steps, owner } = useSetup(clinic);
  const { id: clinicId, name } = clinic.organisation;
  const mine = steps.filter(({ allowed }) => allowed);

  if (!known) {
    return <PageSkeleton label="Loading the setup" cards={1} />;
  }
  if (mine.length === 0) {
    return <Navigate to={sectionPath(clinicId)} replace />;
  }

  const place = mine.findIndex(({ step }) => step.slug === wanted);
  const current = mine[place];

  if (current === undefined && wanted !== READY) {
    const next = mine.find(({ done }) => !done)?.step.slug ?? READY;
    return <Navigate to={setupPath(clinicId, next)} replace />;
  }

  const bodyOf = (slug: SetupSlug, props: StepProps): ReactNode => {
    switch (slug) {
      case 'owner':
        return <OwnerStep {...props} owner={owner} />;
      case 'place':
        return <PlaceStep {...props} />;
      case 'bookings':
        return <OfferStep {...props} />;
      case 'greeting':
        return <GreetingStep {...props} />;
      case 'rules':
        return <RulesStep {...props} owner={owner} />;
      case 'agent':
        return <AgentStep {...props} />;
    }
  };

  return (
    <SetupFrame
      title={`Set up ${name}`}
      leave={{ to: sectionPath(clinicId), label: 'Finish later' }}
      current={current?.step.slug}
      items={[
        { key: 'clinic', title: 'Clinic', done: true },
        ...mine.map(({ step, done }) => ({
          key: step.slug,
          title: step.title,
          done,
          to: setupPath(clinicId, step.slug),
        })),
      ]}
      aside={
        current !== undefined && (
          <div className="px-2.5 max-lg:hidden">
            <AskClinic clinic={clinic} />
          </div>
        )
      }
    >
      {current === undefined ? (
        <ReadyStep clinic={clinic} steps={steps} owner={owner} />
      ) : (
        <WhenCurrent key={current.step.slug} refreshing={refreshing}>
          {bodyOf(current.step.slug, {
            clinic,
            flow: {
              back: place === 0 ? undefined : setupPath(clinicId, mine[place - 1]?.step.slug),
              done: current.done,
              ownerCan: current.step.ownerCan && owner !== undefined,
              next: async () => {
                await refresh();
                await navigate(setupPath(clinicId, mine[place + 1]?.step.slug ?? READY));
              },
            },
          })}
        </WhenCurrent>
      )}
    </SetupFrame>
  );
};

export const SetupPage = () => {
  const { clinicId = '', step } = useParams<{ clinicId: string; step: string }>();
  const { currentData, error, refetch, isFetching, isError } = useClinic(clinicId);

  if (currentData !== undefined) {
    return <Guide clinic={currentData} wanted={step} refreshing={isFetching} refresh={refetch} />;
  }
  return isError && !isFetching ? (
    <ClinicUnavailable
      error={error}
      onRetry={() => {
        void refetch();
      }}
    />
  ) : (
    <PageSkeleton label="Loading the setup" cards={1} />
  );
};
