import { useState } from 'react';
import { Power } from 'lucide-react';
import { SLOT_HOLDING_STATUSES } from '@clinicai/shared';
import type { DoctorView } from '@clinicai/api-client';
import { Button } from '../../components/ui/Button';
import { Overlay } from '../../components/ui/Overlay';
import { Loading } from '../../components/ui/Loading';
import { useToast } from '../../components/ui/Toast';
import { errorMessage } from '../../lib/problem';
import { useAppointmentsQuery } from '../appointments/api';
import { useUpdateDoctorMutation } from '../clinic/api';

/** The largest page the list returns, so "this many or more" is the most it can say. */
const COUNT_LIMIT = 100;

/**
 * What deactivating leaves behind (2026-12-04): the doctor's bookings from now on that still
 * hold a slot. They stay booked, because moving or cancelling a patient's visit is the desk's
 * call, and the desk should know how many there are before it decides.
 */
const UpcomingCount = ({
  doctorId,
  from,
}: {
  readonly doctorId: string;
  readonly from: string;
}) => {
  const upcoming = useAppointmentsQuery({
    doctorId,
    from,
    status: SLOT_HOLDING_STATUSES,
    limit: COUNT_LIMIT,
  });

  if (upcoming.isLoading) {
    return <Loading label="Counting their upcoming appointments" className="py-4" />;
  }
  if (upcoming.data === undefined) {
    return (
      <p className="m-0 text-muted text-sm">
        Their upcoming appointments could not be counted. Any they have stay booked.
      </p>
    );
  }

  const count = upcoming.data.items.length;
  if (count === 0) {
    return <p className="m-0 text-muted text-sm">They have no upcoming appointments.</p>;
  }
  const amount =
    upcoming.data.nextCursor === null ? String(count) : `${String(COUNT_LIMIT)} or more`;
  return (
    <p className="m-0 font-semibold text-default text-sm">
      Their {amount} upcoming {count === 1 ? 'appointment stays' : 'appointments stay'} booked. Move
      or cancel {count === 1 ? 'it' : 'them'} from Appointments if needed.
    </p>
  );
};

/**
 * Deactivate or activate a doctor (2026-12-04). Deactivating keeps the doctor, their week and
 * their services, and stops new bookings and new services. It asks first, with the count of
 * bookings it leaves in place. Activating has nothing to warn about, so it is one click.
 */
export const DoctorStatusButton = ({
  organisationId,
  doctor,
}: {
  readonly organisationId: string;
  readonly doctor: DoctorView;
}) => {
  const [confirming, setConfirming] = useState(false);
  // Fixed when the dialog opens, so the count is one query rather than one per render.
  const [from, setFrom] = useState('');
  const [update, updating] = useUpdateDoctorMutation();
  const toast = useToast();

  const setActive = async (active: boolean) => {
    try {
      await update({ organisationId, doctorId: doctor.id, input: { active } }).unwrap();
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
          setFrom(new Date().toISOString());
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
            <UpcomingCount doctorId={doctor.id} from={from} />
          </div>
        </Overlay>
      )}
    </>
  );
};
