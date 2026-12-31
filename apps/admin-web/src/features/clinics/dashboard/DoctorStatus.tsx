import { useState } from 'react';
import { Power } from 'lucide-react';
import type { DoctorView } from '@clinicai/api-client';
import { Button } from '../../../components/ui/Button';
import { Overlay } from '../../../components/ui/Overlay';
import { useToast } from '../../../components/ui/Toast';
import { errorMessage } from '../useClinics';
import { useUpdateDoctorMutation } from '../../../lib/clinicDashboardApi';

/**
 * Deactivate or activate a doctor (2026-12-04). Deactivating keeps the doctor, their week and
 * their services, and stops new bookings and new services. It asks first,
 * and says that existing bookings stay. Activating has nothing to warn about, so it is one click.
 */
export const DoctorStatusButton = ({
  clinicId,
  doctor,
}: {
  readonly clinicId: string;
  readonly doctor: DoctorView;
}) => {
  const [confirming, setConfirming] = useState(false);
  const [update, updating] = useUpdateDoctorMutation();
  const toast = useToast();

  const setActive = async (active: boolean) => {
    try {
      await update({ clinicId, doctorId: doctor.id, input: { active } }).unwrap();
      toast.success(active ? 'Doctor activated' : 'Doctor deactivated');
      setConfirming(false);
    } catch (error) {
      toast.error(errorMessage(error, 'The doctor’s status could not be changed.'));
    }
  };

  if (!doctor.active) {
    return (
      <Button
        kind="secondary"
        size="sm"
        loading={updating.isLoading}
        onClick={() => void setActive(true)}
      >
        <Power size={14} aria-hidden="true" />
        Activate
      </Button>
    );
  }

  return (
    <>
      <Button
        kind="secondary"
        size="sm"
        onClick={() => {
          setConfirming(true);
        }}
      >
        <Power size={14} aria-hidden="true" />
        Deactivate
      </Button>
      {confirming && (
        <Overlay
          title={`Deactivate ${doctor.fullName}?`}
          onClose={() => setConfirming(false)}
          footer={
            <>
              <Button
                kind="secondary"
                disabled={updating.isLoading}
                onClick={() => setConfirming(false)}
              >
                Keep active
              </Button>
              <Button
                kind="danger"
                loading={updating.isLoading}
                onClick={() => void setActive(false)}
              >
                Deactivate
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="m-0 text-default text-sm">
              The doctor stays on record with their hours and services, but cannot be booked, by the
              desk or the AI receptionist, and cannot be given services. You can activate them again
              at any time.
            </p>
            <p className="m-0 font-semibold text-default text-sm">
              Their upcoming appointments stay booked. The clinic moves or cancels them.
            </p>
          </div>
        </Overlay>
      )}
    </>
  );
};
