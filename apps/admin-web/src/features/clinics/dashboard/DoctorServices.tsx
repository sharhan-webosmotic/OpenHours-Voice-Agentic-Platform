import { useId, useState } from 'react';
import { X } from 'lucide-react';
import type { DoctorView, ServiceView } from '@clinicai/api-client';
import { Button } from '../../../components/ui/Button';
import { MultiSelect } from '../../../components/ui/MultiSelect';
import { useToast } from '../../../components/ui/Toast';
import { errorMessage } from '../useClinics';
import { useUpdateDoctorMutation } from '../../../lib/clinicDashboardApi';

const sameMembers = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id) => b.includes(id));

/**
 * The services a doctor can be booked for (reworked 2026-12-04): what they have, each with a
 * remove, and an "Add a service" dropdown that lists only what they do not have yet. Nothing
 * is written until "Save doctor services". The dropdown sits above the list so it stays in the
 * same place however many services are assigned.
 *
 * ─── "EVERY SERVICE" IS A STATE, NOT A TOGGLE ───────────────────────────────────
 *
 * A doctor with no list offers every bookable service, including ones added later. That shows
 * here as every service assigned. Removing one saves a fixed list; assigning every service
 * again saves "every service" (`serviceIds: null`), so new services reach the doctor too.
 * Zero is refused: no rows reads as every service, the opposite of what an empty list means.
 */
export const DoctorServices = ({
  clinicId,
  doctor,
  services,
  canWrite,
}: {
  readonly clinicId: string;
  readonly doctor: DoctorView;
  readonly services: readonly ServiceView[];
  readonly canWrite: boolean;
}) => {
  const bookable = services.filter((service) => service.active && service.bookable);
  const bookableIds = bookable.map((service) => service.id);
  // A saved list can name a service since switched off; it is compared without it.
  const saved = doctor.serviceIds?.filter((id) => bookableIds.includes(id)) ?? null;
  const [selected, setSelected] = useState<readonly string[]>(saved ?? bookableIds);
  const [update, updating] = useUpdateDoctorMutation();
  const toast = useToast();
  const addId = useId();

  const assigned = bookable.filter((service) => selected.includes(service.id));
  const unassigned = bookable.filter((service) => !selected.includes(service.id));
  const next = unassigned.length === 0 ? null : assigned.map((service) => service.id);
  const changed = next === null || saved === null ? next !== saved : !sameMembers(next, saved);
  // An inactive doctor is not bookable, so their services are shown and not changed.
  const writable = canWrite && doctor.active;
  const editable = writable && !updating.isLoading;

  const save = async () => {
    try {
      await update({ clinicId, doctorId: doctor.id, input: { serviceIds: next } }).unwrap();
      toast.success('Doctor services saved');
    } catch (error) {
      toast.error(errorMessage(error, 'The doctor’s services could not be saved.'));
    }
  };

  return (
    <section
      aria-label="Bookable services"
      className="@container flex flex-col gap-3 rounded-xl border border-border-chrome p-4"
    >
      <div>
        <h3 className="m-0 font-semibold text-default text-sm">Bookable services</h3>
        <p className="m-0 mt-1 text-muted text-xs">
          {!doctor.active
            ? 'Inactive, so no services can be given. Activate the doctor to change these.'
            : next === null && bookable.length > 0
              ? 'Offers every service, including ones added later.'
              : 'The services this doctor can be booked for.'}
        </p>
      </div>

      {bookable.length === 0 ? (
        <p className="m-0 text-muted text-sm">Add a bookable service under Services first.</p>
      ) : (
        <>
          {writable && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={addId} className="sr-only">
                Add a service
              </label>
              <MultiSelect
                id={addId}
                values={[]}
                onChange={(picked) => {
                  setSelected((current) => [...current, ...picked]);
                }}
                allLabel="Add all"
                placeholder={
                  unassigned.length === 0 ? 'Every service is assigned' : '+ Add a service'
                }
                disabled={!editable || unassigned.length === 0}
                options={unassigned.map((service) => ({ value: service.id, label: service.name }))}
              />
            </div>
          )}
          <ul
            aria-label="Assigned services"
            className="m-0 grid max-h-[22rem] list-none grid-cols-1 content-start gap-1 overflow-y-auto p-0 @md:grid-cols-2 @3xl:grid-cols-3"
          >
            {assigned.map((service) => (
              <li
                key={service.id}
                className="flex min-h-10 items-center justify-between gap-2 rounded-lg bg-surface-muted pr-2 pl-3 text-default text-sm"
              >
                {/* Whole, never cut: a clinic's visits often differ only in their last words. */}
                <span className="min-w-0 break-words py-2 leading-snug">{service.name}</span>
                {editable && (
                  <button
                    type="button"
                    aria-label={`Remove ${service.name}`}
                    onClick={() => {
                      setSelected((current) => current.filter((id) => id !== service.id));
                    }}
                    className="grid size-8 shrink-0 place-items-center rounded-control text-muted hover:bg-danger-surface hover:text-danger touch:size-10"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {assigned.length === 0 && writable && (
            <p className="m-0 text-muted text-xs">
              A doctor needs at least one service. Add one above.
            </p>
          )}
        </>
      )}

      {writable && (
        <div>
          <Button
            size="sm"
            kind="secondary"
            disabled={!changed || assigned.length === 0}
            loading={updating.isLoading}
            onClick={() => void save()}
          >
            Save doctor services
          </Button>
        </div>
      )}
    </section>
  );
};
