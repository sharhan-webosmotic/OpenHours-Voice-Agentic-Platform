import { Link } from 'react-router';
import { Clock, Stethoscope, Users } from 'lucide-react';
import { Alert } from '../../components/ui/Alert';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader, Chip } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageSkeleton } from '../../components/ui/Skeleton';
import { MetricRow } from '../../components/ui/Stat';
import { Badge } from '../../components/ui/Table';
import { errorMessage } from '../../lib/problem';
import { formatDuration } from '../../lib/clinicTime';
import { useClinic } from '../clinic/api';
import { bookableServicesFor } from '../clinic/bookableServices';

/**
 * Doctors and staff, from `docs/prototype/laptop-11-staff.png`.
 *
 * The capture's two columns are kept: the doctor on the left with their details under them,
 * the hours editor and the staff list on the right.
 *
 * ─── THE HOURS ARE EDITED IN CLINIC SETTINGS ────────────────────────────────────
 *
 * This screen had its own opening-hours editor, a second one beside Settings. Two editors for
 * one record is two things to keep in step, so it now points at Settings, where the week is
 * edited a day at a time.
 *
 * ─── TWO DEVIATIONS ───────────────────────────────────────────────────────────
 *
 * 1. NO EMAIL OR PHONE ON THE DOCTOR CARD. `doctors` holds a name, a specialty and a buffer.
 *    The login that belongs to a doctor has an email, and it is a different record.
 * 2. THE CLINIC STAFF LIST IS AN HONEST EMPTY STATE. There is no endpoint that lists a
 *    clinic's users.
 */

export const StaffPage = () => {
  const { data: clinic, isLoading, isError, error, refetch } = useClinic();

  if (isLoading) {
    return <PageSkeleton label="Loading the staff" cards={1} />;
  }

  if (isError) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert kind="danger">{errorMessage(error, 'The clinic could not be loaded.')}</Alert>
        <Button
          kind="secondary"
          onClick={() => {
            void refetch();
          }}
        >
          Try again
        </Button>
      </div>
    );
  }

  if (clinic === undefined) {
    return <PageSkeleton label="Loading the staff" cards={1} />;
  }

  const doctor = clinic.doctors.find((candidate) => candidate.active) ?? clinic.doctors[0];

  const bookable = bookableServicesFor(clinic.services, doctor);

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[24rem_minmax(0,1fr)]">
      <Card padded={false} className="overflow-hidden">
        {doctor === undefined ? (
          <div className="p-6">
            <EmptyState
              title="No doctor yet"
              body="Add a doctor in Clinic Settings before taking bookings."
            />
          </div>
        ) : (
          <>
            {/* The doctor's identity on a soft accent band, the profile card's own header. */}
            <div className="flex flex-col items-center gap-2 bg-accent-surface px-6 pt-7 pb-6 text-center">
              {/* A white ring, because the avatar's own wash is the band's colour. */}
              <span className="rounded-full bg-surface p-1.5 shadow-card">
                <Avatar name={doctor.fullName} size="xl" />
              </span>
              <span className="pt-1 font-semibold text-[0.6875rem] text-accent uppercase tracking-[0.8px]">
                Clinic doctor
              </span>
              <strong className="font-bold text-default text-lg tracking-[-0.3px]">
                {doctor.fullName}
              </strong>
              <span className="inline-flex items-center gap-1.5 text-muted text-sm">
                <Stethoscope size={14} aria-hidden="true" />
                {doctor.specialty ?? 'Specialty not recorded'}
              </span>
            </div>

            <div className="flex flex-col gap-5 p-6">
              <div className="flex flex-col">
                <MetricRow
                  label="Status"
                  value={
                    <Badge kind={doctor.active ? 'success' : 'neutral'}>
                      {doctor.active ? 'Active' : 'Inactive'}
                    </Badge>
                  }
                />
                <MetricRow
                  label="Gap after each appointment"
                  value={doctor.bufferMinutes === 0 ? 'None' : formatDuration(doctor.bufferMinutes)}
                />
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-muted text-sm">Bookable services</span>
                {bookable.length === 0 ? (
                  <span className="font-semibold text-default text-sm">None yet</span>
                ) : (
                  <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                    {bookable.map((service) => (
                      <li key={service.id}>
                        <Chip>{service.name}</Chip>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </>
        )}
      </Card>

      <div className="flex flex-col gap-5">
        <Card className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="m-0 font-semibold text-default text-sm">Doctor availability</h2>
            <p className="m-0 mt-1 text-muted text-sm">
              Manage the clinic’s doctors, working hours and bookable services.
            </p>
          </div>
          <Link
            to="/settings?section=doctors"
            className="inline-flex h-10 items-center rounded-full border border-border-chrome px-4 font-semibold text-default text-sm hover:border-border-strong"
          >
            Open doctor availability
          </Link>
        </Card>
        <Card className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <span
              aria-hidden="true"
              className="grid size-11 place-items-center rounded-2xl bg-accent-surface text-accent"
            >
              <Clock size={20} />
            </span>
            <div className="flex flex-col gap-0.5">
              <h2 className="m-0 font-semibold text-[0.9375rem] text-default">Opening hours</h2>
              <p className="m-0 text-muted text-sm">
                Set a day at a time, with breaks, in Clinic Settings.
              </p>
            </div>
          </div>
          <Link
            to="/settings?section=hours"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border-chrome bg-surface px-4 font-semibold text-default text-sm shadow-control hover:border-border-strong"
          >
            Open opening hours
          </Link>
        </Card>

        <Card>
          <CardHeader
            title="Clinic staff"
            description="Receptionists, managers and the doctor's sign-in."
            aside={
              <span className="inline-flex items-center gap-1.5 text-muted text-xs">
                <Users size={14} aria-hidden="true" />
                Managed in the admin console
              </span>
            }
          />
          <EmptyState
            title="The staff list is not available yet"
            body="There is no endpoint that lists a clinic's users, so nothing is shown rather than an empty list implying this clinic has no staff. Clinic users are created in the admin console today."
          />
        </Card>
      </div>
    </div>
  );
};
