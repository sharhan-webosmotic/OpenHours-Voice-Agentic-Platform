import { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { clinicHoursSchema } from '@clinicai/shared';
import type { ClinicDetailView, DoctorView, ServiceView } from '@clinicai/api-client';
import { Alert } from '../../../components/ui/Alert';
import { Avatar } from '../../../components/ui/Avatar';
import { Button } from '../../../components/ui/Button';
import { cn } from '../../../components/ui/cn';
import { Loading } from '../../../components/ui/Loading';
import { errorMessage } from '../useClinics';
import { useRights } from '../../../lib/useCan';
import {
  useDoctorHoursQuery,
  useReplaceDoctorHoursMutation,
} from '../../../lib/clinicDashboardApi';
import { DoctorForm } from './DoctorForm';
import { DoctorServices } from './DoctorServices';
import { DoctorStatusBadge } from './DoctorStatusBadge';
import { DoctorStatusButton } from './DoctorStatus';
import { WeeklyHoursEditor } from './WeeklyHoursEditor';
import { WeekOverview } from './WeekOverview';

/**
 * Holds every doctor's week in the cache while this screen is open, so switching doctors is
 * instant rather than a spinner per first visit (2026-12-04). A subscription and not
 * `usePrefetch`, because a prefetch with no subscriber is dropped after `keepUnusedDataFor`
 * (30 s), and a receptionist who reads for half a minute would get the spinner back.
 */
const DoctorHoursPreload = ({
  clinicId,
  doctorId,
}: {
  readonly clinicId: string;
  readonly doctorId: string;
}) => {
  useDoctorHoursQuery({ clinicId, doctorId });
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
  clinicId,
  doctors,
  services,
  clinicHours,
}: {
  readonly clinicId: string;
  readonly doctors: readonly DoctorView[];
  readonly services: readonly ServiceView[];
  /** What a new doctor starts with. */
  readonly clinicHours: ClinicDetailView['hours'];
}) => {
  const can = useRights('doctors');
  const [selected, setSelected] = useState<string>();
  const [form, setForm] = useState<'add' | 'edit'>();
  const doctor =
    selected === undefined
      ? (doctors.find((candidate) => candidate.active) ?? doctors[0])
      : doctors.find((candidate) => candidate.id === selected);
  const doctorId = doctor?.id ?? '';

  const hours = useDoctorHoursQuery({ clinicId, doctorId }, { skip: doctorId === '' });
  const [replace, replacing] = useReplaceDoctorHoursMutation();

  /*
   * Three columns where the card is 77rem wide (list, week, services), so one doctor's whole setup
   * is on one screen (2026-12-04). Narrower, the services drop under the week, because a third
   * column would push the day being edited below the week. A CONTAINER QUERY, because the menu
   * beside the page folds and the window's width does not say how much room is left.
   *
   * ONLY THE PAGE SCROLLS (2026-12-31). The week had a scroll box of its own inside the page, and
   * the day being edited was at the bottom of it. A long list of doctors or services is the only
   * thing that still scrolls by itself.
   *
   * ONE DOCTOR, NO LIST (2026-12-04). A list with one name in it is a column of nothing to
   * choose, so a single-doctor clinic sees that doctor's week straight away, with "Add doctor"
   * beside "Edit doctor". The list comes back with the second doctor.
   */
  const single = doctors.length === 1;
  const addDoctor = can.add && (
    <Button size="sm" onClick={() => setForm('add')}>
      <Plus size={14} aria-hidden="true" />
      Add doctor
    </Button>
  );

  return (
    <div className="@container">
      <div
        className={cn(
          'grid grid-cols-1 items-start gap-5',
          single
            ? '@5xl:grid-cols-[minmax(0,1fr)_18rem]'
            : '@3xl:grid-cols-[15rem_minmax(0,1fr)] @min-[77rem]:grid-cols-[15rem_minmax(0,1fr)_18rem]',
        )}
      >
        {doctors.map((candidate) => (
          <DoctorHoursPreload key={candidate.id} clinicId={clinicId} doctorId={candidate.id} />
        ))}
        {!single && (
          /*
           * STICKY BESIDE THE WEEK (2026-12-04), so another doctor is one click away from anywhere on
           * the page. 5.75rem is the shell's sticky 76px header plus a 1rem gap, so the header never
           * covers the list's heading; the height leaves the same gap at the bottom.
           */
          <div className="flex flex-col gap-3 rounded-xl bg-surface-muted p-3 @3xl:sticky @3xl:top-[5.75rem] @3xl:row-span-2 @3xl:max-h-[calc(100dvh-6.75rem)] @min-[77rem]:row-span-1">
            <div className="flex items-center justify-between gap-2">
              <h3 className="m-0 pl-1 font-semibold text-default text-sm">Doctors</h3>
              {addDoctor}
            </div>
            {doctors.length === 0 ? (
              <p className="m-0 text-muted text-sm">No doctors have been added yet.</p>
            ) : (
              <ul
                aria-label="Doctors"
                // About seven doctors show; more scroll inside the list, not the page.
                className="m-0 grid max-h-[28rem] list-none grid-cols-1 content-start gap-2 overflow-y-auto p-0 @lg:grid-cols-2 @3xl:min-h-0 @3xl:grid-cols-1"
              >
                {doctors.map((candidate) => (
                  <li key={candidate.id} className="min-w-0">
                    <button
                      type="button"
                      aria-pressed={doctorId === candidate.id}
                      onClick={() => setSelected(candidate.id)}
                      className={cn(
                        // As tall as the tallest in its row, where they stand side by side.
                        'flex h-full min-h-14 w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left',
                        doctorId === candidate.id
                          ? 'border-accent bg-accent-surface'
                          : 'border-border-chrome bg-surface hover:border-accent',
                      )}
                    >
                      <Avatar name={candidate.fullName} size="sm" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="break-words font-semibold text-default text-sm">
                          {candidate.fullName}
                        </span>
                        {/* Only the exception is marked, on the specialty's own line, so that it
                            makes no card taller than the next and leaves the name whole. */}
                        <span className="flex min-w-0 items-center gap-1.5 text-muted text-xs">
                          {candidate.specialty !== null && (
                            <span className="truncate">{candidate.specialty}</span>
                          )}
                          {!candidate.active && (
                            <span className="inline-flex shrink-0 items-center gap-1 font-semibold">
                              <span
                                aria-hidden="true"
                                className="size-1.5 rounded-full bg-subtle"
                              />
                              Inactive
                            </span>
                          )}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="flex min-w-0 flex-col gap-4">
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
              <div className="flex flex-wrap items-center gap-2">
                {can.change && (
                  <Button kind="secondary" size="sm" onClick={() => setForm('edit')}>
                    <Pencil size={14} aria-hidden="true" />
                    Edit doctor
                  </Button>
                )}
                {(doctor.active ? can.remove : can.change) && (
                  <DoctorStatusButton clinicId={clinicId} doctor={doctor} />
                )}
                {single && addDoctor}
              </div>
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

          {hours.currentData !== undefined && !can.change && (
            <WeekOverview week={hours.currentData.days} />
          )}
          {hours.currentData !== undefined && doctor !== undefined && can.change && (
            <WeeklyHoursEditor
              key={doctorId}
              week={hours.currentData.days}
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
                  await replace({ clinicId, doctorId, input: parsed.data }).unwrap();
                  return undefined;
                } catch (caught) {
                  return errorMessage(caught, "The doctor's hours were not saved.");
                }
              }}
            />
          )}
        </div>

        {doctor !== undefined && (
          <div className={cn('min-w-0', !single && '@3xl:col-start-2 @min-[77rem]:col-start-3')}>
            <DoctorServices
              key={`${doctor.id}:${doctor.serviceIds?.join(',') ?? 'all'}`}
              clinicId={clinicId}
              doctor={doctor}
              services={services}
              canWrite={can.change}
            />
          </div>
        )}
      </div>
      {form !== undefined && (
        <DoctorForm
          clinicId={clinicId}
          services={services}
          clinicHours={clinicHours}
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
