import { useState } from 'react';
import { errorMessage } from '../useClinics';
import type { StepFlow } from './StepCard';

/**
 * Runs a step's save and then moves on, with one place for what went wrong.
 *
 * `run` answers with a sentence when there is something to put right first. A step that saves two
 * things sends each as a whole replacement, so pressing the button again after a failure is safe.
 */
export const useStepSave = (
  flow: StepFlow,
): {
  readonly saving: boolean;
  readonly error: string | undefined;
  readonly save: (run: () => Promise<string | undefined>) => Promise<void>;
} => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const save = async (run: () => Promise<string | undefined>): Promise<void> => {
    setError(undefined);
    setSaving(true);
    try {
      const problem = await run();
      if (problem === undefined) {
        await flow.next();
        return;
      }
      setError(problem);
    } catch (caught) {
      setError(errorMessage(caught, 'This step was not saved. Please try again.'));
    }
    setSaving(false);
  };

  return { saving, error, save };
};
