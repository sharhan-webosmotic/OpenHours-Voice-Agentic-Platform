import type { ClinicDetailView } from '@clinicai/api-client';
import { useReplaceDoctorHoursMutation } from '../../lib/clinicDashboardApi';

/**
 * Gives a doctor the clinic's own opening hours as their working week.
 *
 * The server starts a new doctor with no hours, and a doctor with none is never offered to a
 * caller, which nothing on the go-live checklist says.
 */
export const useClinicHoursFor = (
  clinicId: string,
  hours: ClinicDetailView['hours'],
): {
  readonly give: (doctorId: string) => Promise<void>;
  readonly busy: boolean;
  /** Whether the clinic has any hours to give. */
  readonly known: boolean;
} => {
  const [replace, replacing] = useReplaceDoctorHoursMutation();

  return {
    known: hours.some(({ segments }) => segments.length > 0),
    busy: replacing.isLoading,
    give: (doctorId) =>
      replace({
        clinicId,
        doctorId,
        input: {
          days: hours.map(({ weekday, segments }) => ({ weekday, segments: [...segments] })),
        },
      }).unwrap(),
  };
};
