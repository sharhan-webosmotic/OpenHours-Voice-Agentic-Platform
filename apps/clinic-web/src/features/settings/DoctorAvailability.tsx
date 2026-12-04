import { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { clinicHoursSchema } from '@clinicai/shared';
import type { DoctorView, ServiceView } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { cn } from '../../components/ui/cn';
import { Loading } from '../../components/ui/Loading';
import { errorMessage } from '../../lib/problem';
import { useCan } from '../../lib/useCan';
import { useDoctorHoursQuery, useReplaceDoctorHoursMutation } from '../clinic/api';
import { DoctorForm } from './DoctorForm';
import { DoctorServices } from './DoctorServices';
import { DoctorStatusBadge } from '../clinic/DoctorStatusBadge';
import { DoctorStatusButton } from './DoctorStatus';
import { WeeklyHoursEditor } from './WeeklyHoursEditor';

/**
 * Holds every doctor's week in the cache while this screen is open, so switching doctors is
 * instant rather than a spinner per first visit (2026-12-04). A subscription and not
 * `usePrefetch`, because a prefetch with no subscriber is dropped after `keepUnusedDataFor`
 * (30 s), and a receptionist who reads for half a minute would get the spinner back.
 */
const DoctorHoursPreload = ({
  organisationId,
  doctorId,
}: {
  readonly organisationId: string;
  readonly doctorId: string;
}) => {
  useDoctorHoursQuery({ organisationId, doctorId });
  return null;
};

/**
 * Manage the clinic's doctors: the list, the selected doctor's week and their services.
 *
 * ─── THE TWO WEEKS ARE INTERSECTED, NOT ONE ─────────────────────────────────────
 *
 * A slot is offered only where the clinic is open AND the doctor is working. The sentence
 * under the picker says so, because a doctor's 08:00 start inside a clinic that opens at
 * 09:00 is not an error to refuse, it is simply never offered, and a receptionist who does
 * not know that will think the setting is broken.
 */
export const DoctorAvailability = ({
  organisationId,
  doctors,
  services,
}: {
  readonly organisationId: string;
  readonly doctors: readonly DoctorView[];
  readonly services: readonly ServiceView[];
}) => {
  const canWrite = useCan('doctors_services_hours', 'write');
  const [selected, setSelected] = useState<string>();
  const [form, setForm] = useState<'add' | 'edit'>();
  const doctor =
    selected === undefined
      ? (doctors.find((candidate) => candidate.active) ?? doctors[0])
      : doctors.find((candidate) => candidate.id === selected);
  const doctorId = doctor?.id ?? '';

  const hours = useDoctorHoursQuery({ organisationId, doctorId }, { skip: doctorId === '' });
  const [replace, replacing] = useReplaceDoctorHoursMutation();

  /*
   * Three columns from 2xl (list, week, services) so one doctor's whole setup is on one
   * screen without scrolling past the list first (2026-12-04). From lg to 2xl the services
   * drop under the week, because three columns there would crush the week's two panes.
   *
   * At 2xl the grid takes the rest of the window: 22rem is what sits above it (the shell
   * header, the tabs, the section heading) plus the padding below it, and the doctor and
   * service lists grow into the height instead of scrolling at a fixed cap. 34rem is the
   * floor, so a short window scrolls the page rather than squashing the columns.
   *
   * ONE DOCTOR, NO LIST (2026-12-04). A list with one name in it is a column of nothing to
   * choose, so a single-doctor clinic sees that doctor's week straight away, with "Add doctor"
   * beside "Edit doctor". The list comes back with the second doctor.
   */
  const single = doctors.length === 1;
  const addDoctor = canWrite && (
    <Button size="sm" onClick={() => setForm('add')}>
      <Plus size={14} aria-hidden="true" />
      Add doctor
    </Button>
  );

  return (
    <div
      className={cn(
        'grid grid-cols-1 items-start gap-5 2xl:h-[max(34rem,calc(100dvh-22rem))] 2xl:items-stretch',
        single
          ? '2xl:grid-cols-[minmax(0,1fr)_20rem]'
          : 'lg:grid-cols-[16rem_minmax(0,1fr)] 2xl:grid-cols-[16rem_minmax(0,1fr)_20rem]',
      )}
    >
      {doctors.map((candidate) => (
        <DoctorHoursPreload
          key={candidate.id}
          organisationId={organisationId}
          doctorId={candidate.id}
        />
      ))}
      {!single && (
        /*
         * STICKY FROM LG (2026-12-04). Beside a week taller than the window, the list stays in
         * view as the page scrolls, so another doctor is one click away from anywhere on the
         * page. At 2xl the grid already fits the window, so it is an ordinary column there.
         * 5.75rem is the shell's sticky 76px header plus a 1rem gap, so the header never covers
         * the list's heading; the height leaves the same gap at the bottom.
         */
        <div className="flex flex-col gap-3 rounded-xl bg-surface-muted p-3 lg:sticky lg:top-[5.75rem] lg:row-span-2 lg:max-h-[calc(100dvh-6.75rem)] lg:min-h-0 2xl:static 2xl:row-span-1 2xl:max-h-none">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 pl-1 font-semibold text-default text-sm">Doctors</h3>
            {addDoctor}
          </div>
          {doctors.length === 0 ? (
            <p className="m-0 text-muted text-sm">No doctors have been added yet.</p>
          ) : (
            <ul
              aria-label="Doctors"
              // About six doctors show; more scroll inside the list, not the page.
              className="m-0 grid max-h-[25.5rem] list-none grid-cols-1 content-start gap-2 overflow-y-auto p-0 sm:max-lg:grid-cols-2 lg:max-h-none lg:min-h-0 lg:flex-1"
            >
              {doctors.map((candidate) => (
                <li key={candidate.id} className="min-w-0">
                  <button
                    type="button"
                    aria-pressed={doctorId === candidate.id}
                    onClick={() => setSelected(candidate.id)}
                    className={cn(
                      'flex min-h-14 w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left',
                      doctorId === candidate.id
                        ? 'border-accent bg-accent-surface'
                        : 'border-border-chrome bg-surface hover:border-accent',
                    )}
                  >
                    <Avatar name={candidate.fullName} size="sm" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-semibold text-default text-sm">
                        {candidate.fullName}
                      </span>
                      {candidate.specialty !== null && (
                        <span className="truncate text-muted text-xs">{candidate.specialty}</span>
                      )}
                    </span>
                    {/* Only the exception is marked, so the names keep the row's width. */}
                    {!candidate.active && <DoctorStatusBadge active={false} />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-4 2xl:min-h-0 2xl:overflow-y-auto">
        {doctor === undefined && selected !== undefined && <Loading label="Loading the doctor" />}

        {doctor !== undefined && (
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="m-0 font-semibold text-default text-sm">
                  {doctor.fullName} · working hours
                </h3>
                <DoctorStatusBadge active={doctor.active} />
              </div>
              <p className="m-0 mt-1 text-muted text-xs">
                Slots are offered when both the clinic is open and the doctor is working.
              </p>
            </div>
            {canWrite && (
              <div className="flex flex-wrap items-center gap-2">
                <Button kind="secondary" size="sm" onClick={() => setForm('edit')}>
                  <Pencil size={14} aria-hidden="true" />
                  Edit doctor
                </Button>
                <DoctorStatusButton organisationId={organisationId} doctor={doctor} />
                {single && addDoctor}
              </div>
            )}
          </div>
        )}
        {hours.isError && (
          <div className="flex flex-col items-start gap-2">
            <Alert kind="danger">
              {errorMessage(hours.error, "The doctor's hours could not be loaded.")}
            </Alert>
            <Button kind="secondary" onClick={() => void hours.refetch()}>
              Try again
            </Button>
          </div>
        )}
        {hours.isFetching && hours.currentData === undefined && (
          <Loading label="Loading the hours" />
        )}

        {hours.currentData !== undefined && doctor !== undefined && (
          <WeeklyHoursEditor
            key={doctorId}
            week={hours.currentData.days}
            canWrite={canWrite}
            saving={replacing.isLoading}
            noun={doctor.fullName}
            savedMessage="Doctor hours saved"
            onSave={async (week) => {
              const parsed = clinicHoursSchema.safeParse({
                days: week.map((day) => ({ weekday: day.weekday, segments: [...day.segments] })),
              });
              if (!parsed.success) {
                return parsed.error.issues.map((issue) => issue.message).join(' ');
              }
              try {
                await replace({ organisationId, doctorId, input: parsed.data }).unwrap();
                return undefined;
              } catch (caught) {
                return errorMessage(caught, "The doctor's hours were not saved.");
              }
            }}
          />
        )}
      </div>

      {doctor !== undefined && (
        <div
          className={cn(
            'min-w-0 2xl:flex 2xl:min-h-0 2xl:flex-col',
            !single && 'lg:col-start-2 2xl:col-start-3',
          )}
        >
          <DoctorServices
            key={`${doctor.id}:${doctor.serviceIds?.join(',') ?? 'all'}`}
            organisationId={organisationId}
            doctor={doctor}
            services={services}
            canWrite={canWrite}
          />
        </div>
      )}
      {canWrite && form !== undefined && (
        <DoctorForm
          organisationId={organisationId}
          services={services}
          {...(form === 'edit' && doctor !== undefined ? { doctor } : {})}
          onClose={() => setForm(undefined)}
          onSaved={(id) => {
            setSelected(id);
            setForm(undefined);
          }}
        />
      )}
    </div>
  );
};
