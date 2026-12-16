import { useState } from 'react';
import { Clock, Moon, Sun, Sunrise } from 'lucide-react';
import type { AvailabilityReason, AvailabilitySlot } from '@clinicai/api-client';
import { CardHeader, Chip } from '../../components/ui/Card';
import { Select } from '../../components/ui/Select';
import { Skeleton, SkeletonRegion } from '../../components/ui/Skeleton';
import { cn } from '../../components/ui/cn';
import { formatTime } from '../../lib/clinicTime';
import { isClinicDay } from '@clinicai/shared';
import { useAvailabilityQuery } from '../appointments/api';
import { useBooking } from '../appointments/BookingProvider';
import { useClinic } from '../clinic/api';
import { bookableServicesFor } from '../clinic/bookableServices';
import { Panel } from './cards';

/**
 * "Free slots today": every time the clinic can still book today, for one service.
 *
 * ACCURATE BY CONSTRUCTION (2026-11-27). The times are the server's own slot engine, the one
 * the booking sheet and the voice agent use: the clinic's slot grid, the doctor's hours and
 * breaks, the service's length, and every appointment already booked, with nothing already in
 * the past. Nothing here works a slot out for itself. It is read again every minute, so a slot
 * booked at the desk, or by the AI receptionist, drops off without a reload.
 *
 * A SERVICE IS CHOSEN because free times depend on its length: a 15-minute consultation fits
 * where a 30-minute echo does not. The first active service is the default.
 *
 * Each time opens the booking sheet on that doctor, service and time, over the overview
 * (2026-11-30), so the desk only picks the patient.
 */

const REFRESH_MS = 60_000;

const NO_SLOTS: Record<AvailabilityReason, string> = {
  HOURS_NOT_COLLECTED: 'Opening hours are not set up yet, so no times can be shown.',
  DAY_IN_THE_PAST: 'Today is over.',
  BEYOND_MAXIMUM_ADVANCE: 'Today is outside the booking window.',
  CLINIC_CLOSED: 'The clinic is closed today.',
  DOCTOR_NOT_WORKING: 'The doctor is not working today.',
  FULLY_BOOKED: 'Every slot today is booked.',
};

/** The part of the day a slot falls in, by the clinic's own clock. */
const partOf = (startAt: string, timeZone: string): 'morning' | 'afternoon' | 'evening' => {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(
      new Date(startAt),
    ),
  );
  return hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
};

const PARTS = [
  ['morning', 'Morning', Sunrise],
  ['afternoon', 'Afternoon', Sun],
  ['evening', 'Evening', Moon],
] as const;

/** A small select in the card's header, with its label kept for screen readers. */
const HeaderSelect = ({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly onChange: (next: string) => void;
}) => (
  <Select
    ariaLabel={label}
    value={value}
    onChange={onChange}
    options={options}
    className="h-8 max-w-[220px] rounded-full border border-border-chrome bg-surface pr-3 pl-3.5 font-semibold text-default text-xs hover:bg-surface-muted max-md:h-10"
  />
);

export const FreeSlotsCard = ({
  timeZone,
  today,
}: {
  readonly timeZone: string;
  readonly today: string;
}) => {
  const { data: clinic } = useClinic();
  const doctors = (clinic?.doctors ?? []).filter((row) => row.active);

  const [doctorId, setDoctorId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const doctor = doctors.find((row) => row.id === doctorId) ?? doctors[0];
  const services = bookableServicesFor(clinic?.services ?? [], doctor);
  const service = services.find((row) => row.id === serviceId) ?? services[0];

  const slots = useAvailabilityQuery(
    { doctorId: doctor?.id ?? '', serviceId: service?.id ?? '', date: today },
    { skip: doctor === undefined || service === undefined, pollingInterval: REFRESH_MS },
  );
  const free = slots.currentData?.slots ?? [];

  const openBooking = useBooking();
  /** Opens the booking sheet on this time, over the overview, so only the patient is left. */
  const book = (slot: AvailabilitySlot): void => {
    if (doctor === undefined || service === undefined || !isClinicDay(today)) {
      return;
    }
    openBooking({
      day: today,
      slot: { doctorId: doctor.id, serviceId: service.id, startAt: slot.startAt },
    });
  };

  return (
    // Scrolls rather than spilling when its pickers wrap in a narrow card (2026-12-16).
    <Panel className="flex h-full min-h-0 flex-col overflow-y-auto p-5 fit-short:px-4 fit-short:py-3.5">
      <CardHeader
        title="Free slots today"
        description={
          <span className="fit-short:hidden">
            {service === undefined
              ? 'Times the clinic can still book'
              : `${service.name} · ${String(service.durationMinutes)} min each. Tap a time to book it.`}
          </span>
        }
        aside={
          slots.currentData !== undefined ? <Chip>{`${String(free.length)} free`}</Chip> : undefined
        }
      />

      {(doctors.length > 1 || services.length > 1) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 pb-3 fit-short:pb-2">
          {services.length > 1 && (
            <HeaderSelect
              label="Service"
              value={service?.id ?? ''}
              options={services.map((row) => ({ value: row.id, label: row.name }))}
              onChange={setServiceId}
            />
          )}
          {doctors.length > 1 && (
            <HeaderSelect
              label="Doctor"
              value={doctor?.id ?? ''}
              options={doctors.map((row) => ({ value: row.id, label: row.fullName }))}
              onChange={setDoctorId}
            />
          )}
        </div>
      )}

      {(doctor === undefined || service === undefined) && clinic !== undefined && (
        <p className="m-0 py-6 text-center text-muted text-xs">
          {doctor === undefined
            ? 'Add a doctor and a service to see free times here.'
            : 'No bookable services are available for this doctor.'}
        </p>
      )}

      {slots.isFetching && slots.currentData === undefined && (
        <SkeletonRegion
          label="Loading the free times"
          className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2 py-2"
        >
          {Array.from({ length: 12 }, (_, slot) => (
            <Skeleton key={slot} className="h-9 rounded-lg" />
          ))}
        </SkeletonRegion>
      )}

      {slots.isError && (
        <p className="m-0 py-6 text-center text-muted text-xs">
          The free times could not be loaded. They will try again in a minute.
        </p>
      )}

      {slots.currentData !== undefined && free.length === 0 && (
        <p className="m-0 py-6 text-center text-muted text-xs">
          {slots.currentData.reason === null
            ? 'No more free slots today.'
            : NO_SLOTS[slots.currentData.reason]}
        </p>
      )}

      {/*
       * SCROLLED INSIDE, NEVER GROWING (2026-11-27). A fully open day has thirty or more free
       * times. The list is laid out of flow, so it never sets the card's height: beside the
       * calls it fills whatever height that row has, and on its own it gets 236px (in the
       * whole-window layout, whatever is left, down to one row of times). Either way
       * the rest scrolls, and the count chip still gives the total. The region is focusable
       * so a keyboard can scroll it.
       */}
      {free.length > 0 && (
        <div className="relative min-h-[236px] flex-1 fit:min-h-[72px]">
          <section
            aria-label="Free times"
            tabIndex={0}
            className="-mr-2 absolute inset-0 flex flex-col gap-4 overflow-y-auto pr-2 focus-visible:outline-2 focus-visible:outline-accent"
          >
            {PARTS.map(([part, heading, Icon]) => {
              const inPart = free.filter((slot) => partOf(slot.startAt, timeZone) === part);

              if (inPart.length === 0) {
                return null;
              }

              return (
                <section key={part} aria-label={`${heading}, ${String(inPart.length)} free`}>
                  <h4 className="m-0 flex items-center gap-1.5 pb-2 font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]">
                    <Icon size={13} aria-hidden="true" />
                    {heading}
                    <span className="font-medium normal-case tracking-normal">
                      · {inPart.length}
                    </span>
                  </h4>
                  <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2 p-0">
                    {inPart.map((slot) => (
                      <li key={slot.startAt}>
                        <button
                          type="button"
                          onClick={() => {
                            book(slot);
                          }}
                          aria-label={`Book ${formatTime(slot.startAt, timeZone)}`}
                          // A time to tap, not a status: white and squared with a green edge, so it
                          // never reads as the green status pills beside it. A light green when pointed at.
                          className={cn(
                            'flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-success/60 bg-surface font-semibold text-[0.8125rem] text-default tabular-nums shadow-card transition-colors',
                            'hover:border-success hover:bg-success-surface focus-visible:outline-2 focus-visible:outline-accent',
                          )}
                        >
                          <Clock size={13} aria-hidden="true" className="opacity-60" />
                          {formatTime(slot.startAt, timeZone)}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </section>
        </div>
      )}
    </Panel>
  );
};
