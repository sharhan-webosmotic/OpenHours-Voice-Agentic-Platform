import { useState } from 'react';
import { serviceSchema } from '@clinicai/shared';
import { useCreateServiceMutation } from '../../../lib/clinicDashboardApi';
import { errorMessage } from '../useClinics';
import type { Line } from './useDoctorLine';

const EMPTY = { name: '', minutes: '', rupees: '' };

export type ServiceDraft = typeof EMPTY;

/** Paise, or null for no price. `NaN` for something that is not an amount, which is refused. */
export const paiseOf = (rupees: string): number | null =>
  rupees.trim() === '' ? null : Math.round(Number(rupees) * 100);

/** The line a new service is typed on. */
export const useServiceLine = (clinicId: string): Line<ServiceDraft> => {
  const [draft, setDraft] = useState(EMPTY);
  const [problem, setProblem] = useState<string>();
  const [create, creating] = useCreateServiceMutation();

  const add = async (): Promise<boolean> => {
    const input = serviceSchema.safeParse({
      name: draft.name,
      durationMinutes: Number(draft.minutes),
      priceMinor: paiseOf(draft.rupees),
      active: true,
    });
    if (!input.success) {
      setProblem('Give it a name and a length from 5 to 480 minutes. The price is a number.');
      return false;
    }
    setProblem(undefined);
    try {
      await create({ clinicId, input: input.data }).unwrap();
      setDraft(EMPTY);
      return true;
    } catch (caught) {
      setProblem(errorMessage(caught, 'The service was not added.'));
      return false;
    }
  };

  return {
    draft,
    change: (next) => {
      setDraft((previous) => ({ ...previous, ...next }));
    },
    typed: Object.values(draft).some((value) => value.trim() !== ''),
    busy: creating.isLoading,
    problem,
    add,
  };
};
