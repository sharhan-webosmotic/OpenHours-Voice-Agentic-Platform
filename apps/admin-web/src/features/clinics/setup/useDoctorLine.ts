import { useState } from 'react';
import { doctorSchema } from '@clinicai/shared';
import type { ClinicDetailView } from '@clinicai/api-client';
import {
  useCreateDoctorMutation,
  useReplaceDoctorHoursMutation,
} from '../../../lib/clinicDashboardApi';
import { errorMessage } from '../useClinics';

const EMPTY = { fullName: '', specialty: '' };

export type Line<T> = {
  readonly draft: T;
  readonly change: (next: Partial<T>) => void;
  /** Something is typed that has not been added. */
  readonly typed: boolean;
  readonly busy: boolean;
  readonly problem: string | undefined;
  /** True once it is saved. False when `problem` says why it is not. */
  readonly add: () => Promise<boolean>;
};

/** Gives a doctor the clinic's own opening hours as their working week. */
export const useClinicHoursFor = (
  clinic: ClinicDetailView,
): {
  readonly give: (doctorId: string) => Promise<void>;
  readonly busy: boolean;
  readonly known: boolean;
} => {
  const [replace, replacing] = useReplaceDoctorHoursMutation();

  return {
    known: clinic.hours.some(({ segments }) => segments.length > 0),
    busy: replacing.isLoading,
    give: (doctorId) =>
      replace({
        clinicId: clinic.organisation.id,
        doctorId,
        input: {
          days: clinic.hours.map(({ weekday, segments }) => ({
            weekday,
            segments: [...segments],
          })),
        },
      }).unwrap(),
  };
};

/**
 * The line a new doctor is typed on.
 *
 * A NEW DOCTOR IS GIVEN THE CLINIC'S OPENING HOURS. The server starts one with none, and a doctor
 * with no hours is never offered to a caller, which nothing on the go-live checklist says.
 */
export const useDoctorLine = (clinic: ClinicDetailView): Line<typeof EMPTY> => {
  const [draft, setDraft] = useState(EMPTY);
  const [problem, setProblem] = useState<string>();
  const [create, creating] = useCreateDoctorMutation();
  const hours = useClinicHoursFor(clinic);

  const add = async (): Promise<boolean> => {
    const input = doctorSchema.safeParse({ ...draft, bufferMinutes: 0, active: true });
    if (!input.success) {
      setProblem('Enter the doctor’s name.');
      return false;
    }
    setProblem(undefined);

    let doctorId: string;
    try {
      ({ doctorId } = await create({
        clinicId: clinic.organisation.id,
        input: input.data,
      }).unwrap());
    } catch (caught) {
      setProblem(errorMessage(caught, 'The doctor was not added.'));
      return false;
    }
    setDraft(EMPTY);

    if (hours.known) {
      try {
        await hours.give(doctorId);
      } catch {
        setProblem(`${input.data.fullName} was added without working hours. Set them above.`);
        return false;
      }
    }
    return true;
  };

  return {
    draft,
    change: (next) => {
      setDraft((previous) => ({ ...previous, ...next }));
    },
    typed: draft.fullName.trim() !== '' || draft.specialty.trim() !== '',
    busy: creating.isLoading || hours.busy,
    problem,
    add,
  };
};
