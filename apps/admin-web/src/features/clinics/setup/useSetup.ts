import type { ClinicDetailView, ClinicUserView } from '@clinicai/api-client';
import { useAllows } from '../../../lib/useCan';
import { useClinicUsersQuery } from '../useClinics';
import { SETUP_STEPS, missingFrom, type SetupStep } from './setupSteps';

export type StepState = {
  readonly step: SetupStep;
  readonly done: boolean;
  readonly missing: readonly string[];
  /** Whether this person may answer it, or only see that it is waiting. */
  readonly allowed: boolean;
};

const NO_OWNER = 'An owner who can sign in to the clinic dashboard';

/** How far a clinic's setup has come, from what is stored and what this person may see. */
export const useSetup = (
  clinic: ClinicDetailView,
): {
  /** False until it is known whether the clinic has an owner. */
  readonly known: boolean;
  readonly steps: readonly StepState[];
  readonly owner: ClinicUserView | undefined;
} => {
  const allows = useAllows();
  const readsPeople = allows('people', 'read');
  const people = useClinicUsersQuery(clinic.organisation.id, { skip: !readsPeople });
  const owner = people.data?.items.find(({ role, active }) => active && role === 'CLINIC_OWNER');

  return {
    known: !readsPeople || !people.isLoading,
    owner,
    steps: SETUP_STEPS.filter(({ needs }) => needs.every(([area]) => allows(area, 'read'))).map(
      (step) => {
        const missing =
          step.slug === 'owner'
            ? owner === undefined
              ? [NO_OWNER]
              : []
            : missingFrom(clinic.readiness, step);

        return {
          step,
          missing,
          done: missing.length === 0,
          allowed: step.needs.every(([area, action]) => allows(area, action)),
        };
      },
    ),
  };
};
