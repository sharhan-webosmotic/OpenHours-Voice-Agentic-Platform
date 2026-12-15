import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Pencil, Plus } from 'lucide-react';
import { Alert } from '../../components/ui/Alert';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { SexIcon } from '../../components/ui/SexIcon';
import { PageSkeleton } from '../../components/ui/Skeleton';
import { cn } from '../../components/ui/cn';
import type { PatientSex } from '@clinicai/shared';
import { useCan } from '../../lib/useCan';
import { errorMessage, isNotFound } from '../../lib/problem';
import { ageOn, clinicToday, formatDateOfBirth, formatDateTime } from '../../lib/clinicTime';
import { formatPhone } from '../../lib/phone';
import { useClinic } from '../clinic/api';
import { useBooking } from '../appointments/BookingProvider';
import { PatientForm } from './PatientForm';
import { PatientReportsCard } from './PatientReportsCard';
import { usePatientQuery } from './api';
import { AppointmentOverlay, NextAppointmentCard, VisitSummaryCard } from './profile';
import { PatientTimeline } from './timeline';

/**
 * One patient (the 2026-11-25 redesign): a back link, the person and their facts as a page
 * header, then three cards (next appointment, visit record, notes) over the timeline.
 *
 * ─── THREE DEVIATIONS, ALL RECORDED IN THE FEATURE DOC ──────────────────────────
 *
 * 1. NO EMAIL FIELD. `patients` has no email column. The capture shows one, and showing an
 *    empty row under every patient would be worse than not showing it.
 * 2. NO "Patient #1" LINE. The prototype numbers patients sequentially; real ids are uuids,
 *    and putting one on screen is noise a receptionist cannot use. The record is identified
 *    by name and number, which is what a clinic identifies a person by.
 * 3. AN EDIT BUTTON, WHICH THE PROTOTYPE DOES NOT HAVE. Its "Add Patient" opens the same
 *    modal with empty fields and there is no path to edit an existing record anywhere in it.
 *    The feature brief requires patients to be editable, so the entry point sits under the
 *    name, beside "Create appointment".
 * 4. AGE WHERE THE REFERENCE SHOWS SEX. Sex is not stored; the age is, through the date of
 *    birth, and it is the thing a receptionist checks a caller against.
 *
 * Follow-ups, documents and uploads are not on the timeline: see `profile.tsx`.
 */

/** A recorded sex, in words. Shown on the profile only, where the record is read in full. */
const SEX_LABELS: Record<PatientSex, string> = { FEMALE: 'Female', MALE: 'Male' };

export const PatientProfilePage = () => {
  const { patientId } = useParams<{ patientId: string }>();
  const openBooking = useBooking();
  /**
   * The clinic is read for its TIME ZONE, and the screen waits for it.
   *
   * `useClinicTimeZone` falls back to UTC while the query is in flight, which on this screen
   * meant the appointment history rendered 3:30 am for a 9:00 am appointment until the clinic
   * arrived, and kept it if the clinic query failed. A test caught it. Every screen that
   * renders a time now holds until it knows which clock it is rendering in.
   */
  const { data: clinic, isLoading: clinicLoading } = useClinic();
  const timeZone = clinic?.organisation.timezone ?? 'UTC';
  const canWrite = useCan('patients', 'write');
  /** Previous reports follow the prescription permission (D-028). */
  const canReadReports = useCan('prescriptions', 'read');
  const [editing, setEditing] = useState(false);
  const [openAppointmentId, setOpenAppointmentId] = useState<string | undefined>(undefined);

  const {
    data: patient,
    isLoading,
    isError,
    error,
    refetch,
  } = usePatientQuery(patientId ?? '', {
    skip: patientId === undefined,
  });

  if (isLoading || clinicLoading) {
    return <PageSkeleton label="Loading the patient" cards={3} />;
  }

  if (isError) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert kind="danger">
          {isNotFound(error)
            ? 'That patient was not found.'
            : errorMessage(error, 'The patient could not be loaded.')}
        </Alert>
        <div className="flex items-center gap-3">
          {!isNotFound(error) && (
            <Button
              kind="secondary"
              onClick={() => {
                void refetch();
              }}
            >
              Try again
            </Button>
          )}
          <Link to="/patients" className="text-muted text-xs hover:underline">
            Back to patients
          </Link>
        </div>
      </div>
    );
  }

  if (patient === undefined) {
    return <PageSkeleton label="Loading the patient" cards={3} />;
  }

  const facts: readonly { readonly label: string; readonly value: string }[] = [
    { label: 'Phone', value: patient.phone === null ? 'Hidden' : formatPhone(patient.phone) },
    {
      label: 'Contact number',
      // A masked read nulls both numbers, so the main phone says which null this is.
      value:
        patient.phone === null
          ? 'Hidden'
          : patient.contactPhone === null
            ? 'Not recorded'
            : formatPhone(patient.contactPhone),
    },
    { label: 'Date of birth', value: formatDateOfBirth(patient.dateOfBirth) },
    { label: 'Email', value: patient.email ?? 'Not recorded' },
    // A masked read nulls these as well, so the main phone says which null this is.
    {
      label: 'Area and city',
      value:
        patient.phone === null
          ? 'Hidden'
          : [patient.area, patient.city].filter((part) => part !== null).join(', ') ||
            'Not recorded',
    },
    /*
     * A minor's parent or guardian (2026-12-15), for a minor or anyone with one recorded. A
     * missing consent is said in words, as a minor's booking cannot be confirmed without it.
     */
    ...(patient.minor === true || patient.guardianName !== null
      ? [
          {
            label: 'Parent or guardian',
            value:
              patient.guardianName === null
                ? 'Not recorded: consent missing'
                : `${patient.guardianName}${
                    patient.guardianRelationship === null
                      ? ''
                      : ` (${patient.guardianRelationship})`
                  }${
                    patient.guardianConsentAt === null
                      ? ', consent missing'
                      : `, consent recorded ${formatDateTime(patient.guardianConsentAt, timeZone)}${
                          patient.guardianConsentRecordedBy === null
                            ? ''
                            : ` by ${patient.guardianConsentRecordedBy}`
                        }`
                  }`,
          },
        ]
      : []),
  ];

  return (
    <>
      <Link
        to="/patients"
        className="mb-5 inline-flex items-center gap-1.5 font-semibold text-muted text-xs hover:text-accent"
      >
        <ArrowLeft size={14} aria-hidden="true" />
        Back to patients
      </Link>

      {/*
       * The redesign's reference header: who, large, on the left with the actions under the
       * name, and the record's facts as label-over-value columns on the right. No card, so
       * the person reads as the page's subject and the cards below as what is known.
       */}
      <section className="mb-6 flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
        <div className="flex items-center gap-5">
          <Avatar name={patient.fullName} size="xl" />
          <div className="flex flex-col gap-1.5">
            <h2 className="m-0 font-bold text-[1.75rem] text-default leading-tight tracking-[-0.8px]">
              {patient.fullName ?? 'Name hidden'}
            </h2>
            {(patient.sex !== null || patient.dateOfBirth !== null) && (
              <span className="flex items-center gap-1.5 text-muted text-sm">
                {/* The sentence beside it says the same in words. */}
                <span aria-hidden="true" className="inline-flex">
                  <SexIcon sex={patient.sex} />
                </span>
                <span>
                  {[
                    patient.sex === null ? undefined : SEX_LABELS[patient.sex],
                    patient.dateOfBirth === null
                      ? undefined
                      : `${String(ageOn(patient.dateOfBirth, clinicToday(timeZone)))} years old`,
                  ]
                    .filter((part) => part !== undefined)
                    .join(' · ')}
                </span>
              </span>
            )}
            {canWrite && (
              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    // Over this profile, with the patient chosen (2026-11-30).
                    openBooking({ patientId: patient.id });
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-accent pr-[18px] pl-3.5 font-semibold text-inverse text-sm shadow-accent transition-colors hover:bg-accent-strong"
                >
                  <Plus size={16} aria-hidden="true" />
                  Create appointment
                </button>
                <Button
                  kind="secondary"
                  onClick={() => {
                    setEditing(true);
                  }}
                >
                  <Pencil size={14} aria-hidden="true" />
                  Edit patient
                </Button>
              </div>
            )}
          </div>
        </div>

        <dl className="m-0 grid grid-cols-2 gap-x-10 gap-y-4 md:grid-cols-4">
          {facts.map((fact) => (
            <div key={fact.label} className="flex min-w-0 flex-col gap-1">
              <dt className="text-muted text-xs">{fact.label}</dt>
              <dd className="m-0 max-w-[220px] truncate font-semibold text-default text-sm tabular-nums">
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-3">
        <NextAppointmentCard
          patient={patient}
          timeZone={timeZone}
          canBook={canWrite}
          onOpen={setOpenAppointmentId}
        />
        <VisitSummaryCard patient={patient} now={Date.now()} />
        <Card className="flex flex-col">
          <CardHeader title="Notes" />
          <p
            className={cn(
              'm-0 whitespace-pre-wrap text-sm leading-relaxed',
              patient.notes === null ? 'text-muted' : 'text-default',
            )}
          >
            {patient.notes ?? 'No notes recorded.'}
          </p>
        </Card>
        {canReadReports && (
          <div className="lg:col-span-3">
            <PatientReportsCard patientId={patient.id} timeZone={timeZone} />
          </div>
        )}
        <div className="lg:col-span-3">
          <PatientTimeline
            patient={patient}
            timeZone={timeZone}
            now={Date.now()}
            onOpen={setOpenAppointmentId}
          />
        </div>
      </div>

      {openAppointmentId !== undefined && (
        <AppointmentOverlay
          appointmentId={openAppointmentId}
          timeZone={timeZone}
          onClose={() => {
            setOpenAppointmentId(undefined);
          }}
        />
      )}

      {editing && (
        <PatientForm
          patient={patient}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </>
  );
};
