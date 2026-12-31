import type { ClinicDetailView } from '@clinicai/api-client';
import { useRights } from '../../../lib/useCan';
import { DoctorAvailability } from './DoctorAvailability';
import { SettingsCard } from './SettingsCard';

/** The clinic's doctors, their working weeks and their services, as on the clinic's own page. */
export const DoctorsPanel = ({
  clinic,
  missing,
}: {
  readonly clinic: ClinicDetailView;
  readonly missing: readonly string[];
}) => (
  <SettingsCard
    slug="doctors"
    description="Add doctors and manage their working hours, breaks and bookable services."
    canWrite={useRights('doctors').any}
    missing={missing}
  >
    <DoctorAvailability
      clinicId={clinic.organisation.id}
      doctors={clinic.doctors}
      services={clinic.services}
      clinicHours={clinic.hours}
    />
  </SettingsCard>
);
