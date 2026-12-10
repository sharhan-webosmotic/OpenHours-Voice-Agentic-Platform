import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { bookableServicesFor } from '../clinic/bookableServices';
import type { AvailabilityReason } from '@clinicai/api-client';
import {
  APPOINTMENT_NOTES_MAX,
  OTHER_REPORTS_MAX,
  isClinicDay,
  zonedTimeToUtc,
} from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { DatePicker } from '../../components/ui/DatePicker';
import { Field } from '../../components/ui/Field';
import { Overlay } from '../../components/ui/Overlay';
import { SelectField, TextAreaField } from '../../components/ui/Input';
import { Loading } from '../../components/ui/Loading';
import { TimePicker } from '../../components/ui/TimePicker';
import { cn } from '../../components/ui/cn';
import { errorMessage } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import {
  clinicToday,
  formatDate,
  formatDuration,
  formatMoney,
  formatTime,
} from '../../lib/clinicTime';
import { useClinic } from '../clinic/api';
import { usePatientQuery } from '../patients/api';
import { PatientPicker } from '../patients/PatientPicker';
import { PatientForm } from '../patients/PatientForm';
import { useAvailabilityQuery, useBookMutation } from './api';

type YesNo = '' | 'yes' | 'no';

const YES_NO = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
] as const;

const yesNo = (value: string): YesNo => (value === 'yes' || value === 'no' ? value : '');

/**
 * Booking an appointment: one scrolling sheet, as the clinic's reference draws it.
 *
 * ─── ONE SHEET, NOT FOUR STEPS ──────────────────────────────────────────────────
 *
 * The prototype export has a four-step wizard and the reference the clinic signed off
 * replaced it with a single form: patient, doctor, service, date, then the free times, all
 * visible at once, with the summary beside them.
 *
 * ONE CLICK BOOKS (2026-11-30). There used to be a review screen after "Continue". The clinic
 * asked for it to go: the summary beside the form already shows every choice as it is made,
 * so the review repeated it and cost the desk a click on every booking while a caller waited.
 * "Book appointment" checks the choices and books.
 *
 * ─── THE SLOT LIST IS THE SERVER'S ──────────────────────────────────────────────
 *
 * Nothing here works out which times are free. The availability endpoint applies the
 * opening hours, the doctor's hours, time off, the service's length, the booking policy and
 * the appointments already in the book, and returns instants. The form offers what it was
 * given and sends one back, so no second implementation of those rules can disagree.
 *
 * ─── AN EMPTY DAY SAYS WHY ──────────────────────────────────────────────────────
 *
 * `reason` turns "no slots" into something a receptionist can act on: closed that day, the
 * doctor is off, too far ahead. The reference shows one sentence for all of them.
 *
 * ─── IDEMPOTENCY ────────────────────────────────────────────────────────────────
 *
 * One key is minted when the sheet opens and sent with every attempt, so a double-click or a
 * retried request returns the original booking (root CLAUDE.md rule 8). It is deliberately
 * NOT regenerated between attempts: that would make the retry a new booking, which is the
 * bug the header exists to prevent.
 *
 * ─── THE NOTE IS PATIENT DATA ───────────────────────────────────────────────────
 *
 * Optional, bounded at the length the database enforces, and sent with the booking. The API
 * never logs it or audits its text, nulls it for a platform role's masked read, and carries
 * it across a reschedule. Blank is sent as nothing at all, so an empty box is not stored as
 * a note that says nothing.
 */

const NO_SLOTS: Record<AvailabilityReason, string> = {
  HOURS_NOT_COLLECTED:
    "This clinic's opening hours have not been recorded yet, so no times can be offered.",
  DAY_IN_THE_PAST: 'That date has already passed.',
  BEYOND_MAXIMUM_ADVANCE: 'That date is further ahead than this clinic takes bookings.',
  CLINIC_CLOSED: 'The clinic is closed that day.',
  DOCTOR_NOT_WORKING: 'The doctor is not working that day.',
  FULLY_BOOKED: 'Every time that day is taken.',
};

/** `Priya Shah` stays `Priya Shah`; the reference's possessive needs a name either way. */
const possessive = (name: string): string => `${name}’s`;

export const BookingForm = ({
  initialPatientId,
  initialDate,
  initialSlot,
  initialDoctorId,
  purpose = 'new',
  onClose,
  onBooked,
}: {
  readonly initialPatientId?: string | undefined;
  /**
   * The clinic day to open on, from "+ Add" on a week column or "+ Book" on the month's
   * selected day. Without it the sheet opens on today.
   */
  readonly initialDate?: string | undefined;
  /** The doctor to open on when no slot was picked, such as a follow-up's own doctor. */
  readonly initialDoctorId?: string | undefined;
  /** `follow-up`: booked from a visit's follow-up date, and titled so (2026-11-30). */
  readonly purpose?: 'new' | 'follow-up' | undefined;
  /**
   * A free slot chosen elsewhere, from the overview's "Free slots today": the sheet opens with
   * that doctor, service and time already chosen, and the receptionist picks the patient. The
   * time is only a choice; the slot list still has to offer it, and the booking is checked.
   */
  readonly initialSlot?:
    { readonly doctorId: string; readonly serviceId: string; readonly startAt: string } | undefined;
  readonly onClose: () => void;
  readonly onBooked?: ((appointmentId: string) => void) | undefined;
}) => {
  const { data: clinic, isLoading: clinicLoading } = useClinic();
  const [book, booking] = useBookMutation();

  const timeZone = clinic?.organisation.timezone ?? 'UTC';

  const [patientId, setPatientId] = useState(initialPatientId ?? '');
  const [doctorId, setDoctorId] = useState(initialSlot?.doctorId ?? initialDoctorId ?? '');
  const [chosenServiceId, setServiceId] = useState(initialSlot?.serviceId ?? '');
  const [date, setDate] = useState(initialDate ?? '');
  const dateId = useId();
  const [startAt, setStartAt] = useState(initialSlot?.startAt ?? '');
  /**
   * HOW THE TIME IS CHOSEN (D-026, 2026-11-30). A free slot, as the AI receptionist books; or,
   * because the desk may book any time, the patient being seen now (a walk-in) or another time
   * typed in, past or future (a patient seen in an emergency and recorded afterwards). The
   * last two may share a time with other bookings.
   */
  const [timeMode, setTimeMode] = useState<TimeMode>('slot');
  const [otherTime, setOtherTime] = useState('');
  const [notes, setNotes] = useState('');
  /**
   * What the patient was asked (client requirements, 2026-12-10), the same three questions the
   * voice agent asks, so a desk booking records the same facts. Empty is "not asked".
   */
  const [bloodReport, setBloodReport] = useState<YesNo>('');
  const [angiography, setAngiography] = useState<YesNo>('');
  const [otherReports, setOtherReports] = useState('');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const toast = useToast();
  const [addingPatient, setAddingPatient] = useState(false);

  /**
   * Minted once per open, and kept across attempts. See the note above.
   *
   * `crypto.randomUUID` rather than a counter or a timestamp: two receptionists booking at
   * the same moment must not share a key, because the second booking would come back as a
   * replay of the first.
   */
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  /**
   * The chosen patient, read by id, which serves a patient handed in from a profile, one
   * found by searching and one just created alike.
   */
  const { data: patient } = usePatientQuery(patientId, { skip: patientId === '' });

  const doctors = useMemo(
    () => (clinic?.doctors ?? []).filter((doctor) => doctor.active),
    [clinic],
  );
  const doctor = doctors.find((candidate) => candidate.id === doctorId);
  const services = bookableServicesFor(clinic?.services ?? [], doctor);
  const service =
    services.find((candidate) => candidate.id === chosenServiceId) ??
    (services.length === 1 ? services[0] : undefined);
  const serviceId = service?.id ?? '';

  /**
   * Defaults, once the clinic is known: today on the clinic's own calendar, and the doctor
   * and service when there is exactly one of each, which is the pilot's shape. With several,
   * the receptionist chooses: picking the first would be a guess dressed as a default.
   */
  useEffect(() => {
    if (clinic === undefined) {
      return;
    }
    if (date === '') {
      setDate(clinicToday(timeZone));
    }
    if (doctorId === '' && doctors.length === 1 && doctors[0] !== undefined) {
      setDoctorId(doctors[0].id);
    }
  }, [clinic, date, doctorId, doctors, timeZone]);

  const availability = useAvailabilityQuery(
    { doctorId, serviceId, date },
    { skip: doctorId === '' || serviceId === '' || date === '' },
  );

  /**
   * Re-reads the slot list, but only if it was ever read.
   *
   * `refetch` THROWS on a query that has not started, which is the case whenever `skip` was
   * true. It surfaced as "Cannot refetch a query that has not been started yet" in a test run
   * rather than anywhere a user would see, which is how an unhandled rejection ships.
   */
  const refreshTimes = (): void => {
    if (!availability.isUninitialized) {
      void availability.refetch();
    }
  };

  const available = availability.currentData;
  const slot = available?.slots.find((candidate) => candidate.startAt === startAt);

  /** Any change upstream of the time invalidates the time: it was free for the old choice. */
  const resetTime = (): void => {
    setStartAt('');
  };

  /** The first missing choice, as a sentence, or undefined when the booking can be made. */
  const missingChoice = (): string | undefined => {
    if (patientId === '') {
      return 'Select a patient to book for.';
    }
    if (doctorId === '') {
      return 'Select a doctor.';
    }
    if (serviceId === '') {
      return 'Select a service.';
    }
    if (timeMode === 'slot' && startAt === '') {
      return 'Choose an available time.';
    }
    if (timeMode === 'other' && chosenStartAt() === undefined) {
      return 'Enter the date and the time.';
    }
    return undefined;
  };

  /**
   * The instant to book. "Walk-in now" is read at the moment of booking, to the minute, so a
   * sheet left open a while still books the time the patient was actually seen.
   */
  const chosenStartAt = (): string | undefined => {
    if (timeMode === 'slot') {
      return startAt === '' ? undefined : startAt;
    }
    if (timeMode === 'now') {
      const now = new Date();
      now.setSeconds(0, 0);
      return now.toISOString();
    }
    const match = /^(\d{2}):(\d{2})$/.exec(otherTime);
    return match === null || !isClinicDay(date)
      ? undefined
      : zonedTimeToUtc(date, Number(match[1]) * 60 + Number(match[2]), timeZone).toISOString();
  };

  /** What the summary says for the time, in every mode. */
  const timeLabel = (): string | undefined => {
    if (timeMode === 'slot') {
      return slot === undefined ? undefined : formatTime(slot.startAt, timeZone);
    }
    if (timeMode === 'now') {
      return `Now, ${formatTime(new Date().toISOString(), timeZone)}`;
    }
    const chosen = chosenStartAt();
    return chosen === undefined ? undefined : formatTime(chosen, timeZone);
  };

  const confirm = async (): Promise<void> => {
    const missing = missingChoice();
    const chosen = chosenStartAt();
    setProblem(missing);
    if (missing !== undefined || chosen === undefined) {
      return;
    }

    try {
      const result = await book({
        input: {
          patientId,
          doctorId,
          serviceId,
          startAt: chosen,
          ...(notes.trim() === '' ? {} : { notes: notes.trim() }),
          ...(bloodReport === '' ? {} : { bloodReport: bloodReport === 'yes' }),
          ...(angiography === '' ? {} : { angiography: angiography === 'yes' }),
          ...(otherReports.trim() === '' ? {} : { otherReports: otherReports.trim() }),
        },
        idempotencyKey,
      }).unwrap();

      toast.success('Appointment booked');
      onBooked?.(result.appointmentId);
      onClose();
    } catch (error) {
      /**
       * A 409 is the ordinary case, not a crash: the slot was taken between the list being
       * drawn and this click. The toast says so, and the times are read again rather than
       * still offering the one that has gone.
       */
      toast.error(errorMessage(error, 'The appointment was not booked.'));
      resetTime();
      refreshTimes();
    }
  };

  const title = doctor === undefined ? 'Book an appointment' : `Book with ${doctor.fullName}`;

  return (
    <>
      <Overlay
        eyebrow={purpose === 'follow-up' ? 'FOLLOW-UP APPOINTMENT' : 'NEW APPOINTMENT'}
        title={title}
        size="wide"
        onClose={onClose}
        footer={
          <>
            <Button kind="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              loading={booking.isLoading}
              onClick={() => {
                void confirm();
              }}
            >
              Book appointment
            </Button>
          </>
        }
      >
        {clinicLoading && <Loading label="Loading the clinic" />}

        {!clinicLoading && (
          /*
           * TWO COLUMNS (the 2026-11-25 redesign): the choices in numbered steps on the left,
           * and what has been chosen so far on the right, so the receptionist reads the whole
           * booking back to the caller without scrolling.
           */
          <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1fr)_280px]">
            {/*
             * THE STEPS IN READING ORDER, one column (2026-11-26): patient, visit, time, notes.
             * The date sits with the doctor and service, so the times below have the full width
             * and a whole day of them takes two rows rather than four. That is what lets the
             * sheet fit a laptop screen without breaking the order.
             */}
            <div className="flex min-w-0 flex-col gap-4">
              <Step
                number={1}
                title="Patient"
                action={
                  <button
                    type="button"
                    className="font-semibold text-accent text-xs hover:underline"
                    onClick={() => {
                      setAddingPatient(true);
                    }}
                  >
                    ＋ Add a new patient
                  </button>
                }
              >
                <PatientPicker
                  selected={patientId === '' || patient === undefined ? undefined : patient}
                  onChange={setPatientId}
                />
              </Step>

              <Step number={2} title="Visit">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,1fr)]">
                  {doctors.length === 0 ? (
                    <Alert kind="warning">
                      This clinic has no active doctor, so nothing can be booked yet.
                    </Alert>
                  ) : (
                    <SelectField
                      label="Doctor"
                      value={doctorId}
                      placeholder={doctors.length === 1 ? undefined : 'Choose a doctor'}
                      onChange={(next) => {
                        setDoctorId(next);
                        resetTime();
                      }}
                      options={doctors.map((candidate) => ({
                        value: candidate.id,
                        // "Dr. Sudhir · Cardiology Specialist", as the reference writes a doctor.
                        label:
                          candidate.specialty === null
                            ? candidate.fullName
                            : `${candidate.fullName} · ${candidate.specialty}`,
                      }))}
                    />
                  )}

                  {services.length === 0 ? (
                    <Alert kind="warning">
                      {doctor === undefined || doctor.serviceIds == null
                        ? 'This clinic has no bookable services. Add one under Services first.'
                        : 'This doctor has no bookable services. Choose another doctor or update their service assignments.'}
                    </Alert>
                  ) : (
                    <SelectField
                      label="Select service"
                      value={serviceId}
                      placeholder={services.length === 1 ? undefined : 'Choose a service'}
                      onChange={(next) => {
                        setServiceId(next);
                        resetTime();
                      }}
                      options={services.map((candidate) => ({
                        value: candidate.id,
                        label: candidate.name,
                      }))}
                    />
                  )}

                  <div className="flex flex-col gap-1.5">
                    <label
                      id={`${dateId}-label`}
                      htmlFor={dateId}
                      className="font-semibold text-default text-xs"
                    >
                      Appointment date
                    </label>
                    {/* No minimum: the desk may book a past day (D-026). */}
                    <DatePicker
                      id={dateId}
                      label="Appointment date"
                      labelId={`${dateId}-label`}
                      value={date}
                      today={clinicToday(timeZone)}
                      clearable={false}
                      // "Walk-in now" is today, whatever was picked before.
                      disabled={timeMode === 'now'}
                      onChange={(next) => {
                        setDate(next);
                        resetTime();
                      }}
                      className="h-10 rounded-control border border-border bg-surface px-3.5 text-default text-sm"
                    />
                  </div>
                </div>
              </Step>

              <Step number={3} title="Time">
                <div
                  role="group"
                  aria-label="How to choose the time"
                  className="flex w-fit gap-1 rounded-full bg-surface-muted p-1"
                >
                  {TIME_MODES.map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={timeMode === mode}
                      onClick={() => {
                        setTimeMode(mode);
                        setProblem(undefined);
                        if (mode === 'now') {
                          setDate(clinicToday(timeZone));
                        }
                      }}
                      className={cn(
                        'h-8 rounded-full px-3.5 font-semibold text-xs transition-colors',
                        timeMode === mode
                          ? 'bg-surface text-default shadow-card'
                          : 'text-muted hover:text-default',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {timeMode === 'now' && (
                  <p className="m-0 text-muted text-xs">
                    Books the patient in front of you from{' '}
                    <strong className="font-semibold text-default">
                      {formatTime(new Date().toISOString(), timeZone)}
                    </strong>{' '}
                    today. It may share the doctor's time with other bookings.
                  </p>
                )}

                {timeMode === 'other' && (
                  <div className="flex flex-col gap-1.5">
                    <TimePicker
                      label="Time of the visit"
                      value={otherTime}
                      timeZone={timeZone}
                      onChange={(next) => {
                        setOtherTime(next);
                        setProblem(undefined);
                      }}
                    />
                    <p className="m-0 text-muted text-xs">
                      Any time on the date above, past or future: a walk-in, or a patient already
                      seen. It may share the doctor's time with other bookings.
                    </p>
                  </div>
                )}

                {timeMode === 'slot' && (
                  <fieldset className="m-0 flex flex-col gap-2.5 border-0 p-0">
                    <legend className="sr-only">Available time slots</legend>

                    {(doctorId === '' || serviceId === '') && (
                      <p className="m-0 text-muted text-xs">
                        Choose a doctor and a service to see the free times.
                      </p>
                    )}

                    {availability.isFetching && available === undefined && (
                      <Loading label="Loading the free times" />
                    )}

                    {available !== undefined && available.slots.length === 0 && (
                      <p className="m-0 text-muted text-xs">
                        {available.reason === null
                          ? 'No times are free that day.'
                          : NO_SLOTS[available.reason]}
                      </p>
                    )}

                    {available !== undefined && available.slots.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {available.slots.map((candidate) => (
                          <button
                            key={candidate.startAt}
                            type="button"
                            aria-pressed={startAt === candidate.startAt}
                            onClick={() => {
                              setStartAt(candidate.startAt);
                              setProblem(undefined);
                            }}
                            className={cn(
                              'h-9 min-w-[74px] rounded-full border px-3.5 font-semibold text-[0.8125rem] tabular-nums transition-colors',
                              startAt === candidate.startAt
                                ? 'border-accent bg-accent text-inverse shadow-accent'
                                : 'border-border-chrome bg-surface text-default hover:border-accent hover:text-accent',
                            )}
                          >
                            {/* 12-hour, with am or pm (2026-12-01), not the API's 24-hour label. */}
                            {formatTime(candidate.startAt, timeZone)}
                          </button>
                        ))}
                      </div>
                    )}

                    {doctor !== undefined && (
                      <p className="m-0 text-muted text-xs">
                        Calculated from {possessive(doctor.fullName)} hours for this weekday, break
                        times, service duration, and existing bookings.
                      </p>
                    )}
                  </fieldset>
                )}
              </Step>

              <Step number={4} title="Reports and notes">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <SelectField
                    label="Bringing a blood report"
                    placeholder="Not asked"
                    options={YES_NO}
                    value={bloodReport}
                    onChange={(value) => {
                      setBloodReport(yesNo(value));
                    }}
                  />
                  <SelectField
                    label="Had an angiography"
                    placeholder="Not asked"
                    options={YES_NO}
                    value={angiography}
                    onChange={(value) => {
                      setAngiography(yesNo(value));
                    }}
                  />
                </div>
                <Field
                  label="Other reports (optional)"
                  hint="Their names, such as an ECG or an echo report."
                  maxLength={OTHER_REPORTS_MAX}
                  value={otherReports}
                  onChange={(event) => {
                    setOtherReports(event.target.value);
                  }}
                />
                <TextAreaField
                  label="Notes (optional)"
                  placeholder="Add helpful appointment notes"
                  rows={2}
                  maxLength={APPOINTMENT_NOTES_MAX}
                  value={notes}
                  onChange={(event) => {
                    setNotes(event.target.value);
                  }}
                />
              </Step>
            </div>

            <Summary
              rows={[
                ['Patient', patient?.fullName ?? undefined],
                ['Doctor', doctor?.fullName],
                ['Service', service?.name],
                ['Date', date === '' ? undefined : formatDate(`${date}T06:00:00.000Z`, 'UTC')],
                ['Time', timeLabel()],
                [
                  'Duration',
                  service === undefined ? undefined : formatDuration(service.durationMinutes),
                ],
                ['Price', service === undefined ? undefined : formatMoney(service.priceMinor)],
              ]}
            />
          </div>
        )}

        {problem !== undefined && (
          <div className="mt-4">
            <Alert kind="danger">{problem}</Alert>
          </div>
        )}
      </Overlay>

      {addingPatient && (
        <PatientForm
          onClose={() => {
            setAddingPatient(false);
          }}
          onSaved={(created) => {
            // Selected straight away: the receptionist added this patient in order to book
            // for them, so making them pick the name again would be busywork.
            setPatientId(created);
          }}
        />
      )}
    </>
  );
};

type TimeMode = 'slot' | 'now' | 'other';

const TIME_MODES: readonly (readonly [TimeMode, string])[] = [
  ['slot', 'Free slots'],
  ['now', 'Walk-in now'],
  ['other', 'Other time'],
];

/** One numbered group of the booking form: the number in a disc, then its title. */
const Step = ({
  number,
  title,
  action,
  children,
}: {
  readonly number: number;
  readonly title: string;
  /** A small link at the right of the step's heading, such as "Add a new patient". */
  readonly action?: ReactNode | undefined;
  readonly children: ReactNode;
}) => (
  <section className="flex flex-col gap-3" aria-label={title}>
    <span className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className="grid size-6 place-items-center rounded-full bg-ink font-bold text-[0.6875rem] text-inverse"
      >
        {number}
      </span>
      <span className="font-semibold text-default text-sm">{title}</span>
      {action !== undefined && <span className="ml-auto">{action}</span>}
    </span>
    <div className="flex flex-col gap-4 pl-[34px]">{children}</div>
  </section>
);

/**
 * What has been chosen so far, beside the choices. A choice not made yet reads as a dash in the
 * subtle colour, so the gaps are as visible as the answers.
 */
const Summary = ({
  rows,
}: {
  readonly rows: readonly (readonly [string, string | undefined])[];
}) => (
  <aside
    aria-label="Booking summary"
    className="flex h-fit flex-col rounded-2xl bg-surface-muted p-4 md:sticky md:top-0"
  >
    <span className="mb-2 font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]">
      Summary
    </span>
    <dl className="m-0 flex flex-col">
      {rows.map(([label, value]) => (
        <div
          key={label}
          className="flex items-baseline justify-between gap-3 border-border border-b py-2.5 last:border-b-0"
        >
          <dt className="shrink-0 text-muted text-xs">{label}</dt>
          <dd
            className={cn(
              'm-0 min-w-0 break-words text-right text-xs',
              value === undefined ? 'text-subtle' : 'font-semibold text-default',
            )}
          >
            {value ?? '—'}
          </dd>
        </div>
      ))}
    </dl>
  </aside>
);
