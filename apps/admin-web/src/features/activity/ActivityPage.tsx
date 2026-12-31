import { useState } from 'react';
import { SelectField } from '../../components/ui/Input';
import { useClinicList } from '../clinics/useClinics';
import { ActivityTable } from './ActivityTable';

const CLINICS_OFFERED = 100;

/** Every change made in this console, across clinics. */
export const ActivityPage = () => {
  const [clinicId, setClinicId] = useState('');
  const clinics = useClinicList({ limit: CLINICS_OFFERED });

  return (
    <div className="flex flex-col gap-5">
      <div className="w-full sm:w-64">
        <SelectField
          label="Clinic"
          placeholder="All clinics"
          value={clinicId}
          options={(clinics.data?.items ?? []).map((clinic) => ({
            value: clinic.id,
            label: clinic.name,
          }))}
          onChange={(value) => {
            setClinicId(value);
          }}
        />
      </div>
      <ActivityTable
        // A new filter starts again from the newest page.
        key={clinicId}
        filters={{ clinicId: clinicId === '' ? undefined : clinicId }}
        showClinic
      />
    </div>
  );
};
