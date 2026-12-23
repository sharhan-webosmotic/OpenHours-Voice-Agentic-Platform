import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Bot, ChevronRight, FileText, PencilLine, UserRound } from 'lucide-react';
import type { AppointmentView } from '@clinicai/api-client';
import { CallRecording } from '../calls/CallRecording';
import { canTransition } from '@clinicai/shared';
import { Button } from '../../components/ui/Button';
import { DocumentViewer, documentKind } from '../../components/document-viewer/DocumentViewer';
import { Overlay } from '../../components/ui/Overlay';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { TextAreaField } from '../../components/ui/Input';
import { useCan } from '../../lib/useCan';
import { errorMessage } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import { formatIsoDay, formatLongDate, formatTime } from '../../lib/clinicTime';
import { formatPhone } from '../../lib/phone';
import { useCancelMutation, useChangeStatusMutation, usePrescriptionFileUrlMutation } from './api';
import { sourceLabel, statusBadge, statusLabel } from './status';
import { VisitBill } from './VisitBill';
import { CorrectionForm } from './CorrectionForm';
import { useClinic } from '../clinic/api';
import { DoctorStatusBadge } from '../clinic/DoctorStatusBadge';
import { GuardianPanel, useGuardian } from './GuardianPanel';

/**
 * The booked doctor with their status chip (2026-12-04), looked up in the clinic data the
 * screen already holds. No chip while that is loading, or for a role it is not returned to.
 */
const AssignedDoctor = ({
  doctor,
}: {
  readonly doctor: { readonly id: string; readonly fullName: string };
}) => {
  const active = useClinic().data?.doctors.find(({ id }) => id === doctor.id)?.active;
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      {doctor.fullName}
      {active !== undefined && <DoctorStatusBadge active={active} />}
    </span>
  );
};

/**
 * One appointment, in a wide modal (the 2026-11-25 redesign; it was the drawer from
 * `docs/prototype/state-34-appointment-detail.png`).
 *
 * The patient's name is the title. The record sits on the left: a highlighted card with the
 * date tile, service and status, then the detail rows and the note. What can be done with it
 * sits on the right: confirming, the visit's outcome and its record.
 *
 * ─── A DEVIATION, FROM SOMETHING THE SCHEMA DOES NOT HAVE ───────────────────────
 *
 * NO EMAIL under "Patient contact". There is no email column on `patients`.
 *
 * The notes row the capture shows is here: the column was added with the clinic's approval
 * on 2026-11-03. It appears only when a note was written, so an appointment booked without
 * one does not carry a row saying "no notes".
 *
 * ─── WHICH ACTIONS APPEAR, AND WHY IT IS THE SHARED TABLE THAT DECIDES ──────────
 *
 * `canTransition` comes from `@clinicai/shared`, the same table the API enforces. A screen
 * that offered "Mark as completed" on a cancelled appointment would be asking the server a
 * question it is going to refuse, and the user would read the refusal as a bug. The buttons
 * are what the table permits, and nothing here restates the rules.
 *
 * ─── EACH ACTION WHERE IT BELONGS, AND ONLY WHEN IT MAKES SENSE ─────────────────
 *
 * The first version stacked every permitted move as an identical full-width button, so a
 * routine reschedule, a one-off confirmation and an irreversible cancellation all looked
 * the same, and "Mark as completed" was offered for a visit next week. Now:
 *
 *   - the footer holds the two everyday actions, Edit or reschedule as the primary on the
 *     right and Cancel as a quieter red text button on the left, set apart from the safe one
 *   - confirming is a callout in the body, shown only while the booking awaits it
 *   - the visit's outcome, completed or no-show, is a compact pair shown only once the
 *     visit's start time has passed. The shared table would allow it earlier, but recording
 *     that a patient attended an appointment that has not happened is not a thing to offer
 */

export const AppointmentDetail = ({
  appointment,
  timeZone,
  onClose,
  onReschedule,
  playRecording = false,
}: {
  readonly appointment: AppointmentView;
  readonly timeZone: string;
  readonly onClose: () => void;
  readonly onReschedule: () => void;
  /** Opened from a row's play button: start the booking call's recording at once. */
  readonly playRecording?: boolean | undefined;
}) => {
  const canWrite = useCan('appointments', 'write');
  const canReadCharges = useCan('visit_charges', 'read');
  // The owner's correction after the fact (D-046, amended). Cosmetic: the API decides.
  const canCorrect = useCan('appointment_corrections', 'write');
  const [correcting, setCorrecting] = useState(false);
  const [cancel, cancelling] = useCancelMutation();
  const [changeStatus, changing] = useChangeStatusMutation();

  const [confirming, setConfirming] = useState(false);
  const [mintFileUrl, minting] = usePrescriptionFileUrlMutation();
  const [viewingUrl, setViewingUrl] = useState<string>();
  const [reason, setReason] = useState('');
  const toast = useToast();

  const busy = cancelling.isLoading || changing.isLoading;

  /**
   * Opens the prescription in the document viewer, over this drawer, from a link that expires
   * in minutes, fetched at the click so it is never stale and never cached.
   */
  const openPrescription = async (prescriptionId: string): Promise<void> => {
    try {
      const { url } = await mintFileUrl(prescriptionId).unwrap();
      setViewingUrl(url);
    } catch (error) {
      toast.error(errorMessage(error, 'The prescription could not be opened. Try again.'));
    }
  };

  const act = async (action: () => Promise<unknown>, done: string): Promise<void> => {
    try {
      await action();
      toast.success(done);
      onClose();
    } catch (error) {
      /**
       * The dialog stays OPEN on failure, and the toast says why.
       *
       * A 409 here means somebody else moved this appointment while it was on screen, and
       * closing the panel would leave the user with no idea what happened to their click.
       */
      toast.error(errorMessage(error, 'That did not work. Reload and try again.'));
    }
  };

  const offersCancel = canWrite && canTransition(appointment.status, 'CANCELLED');
  const offersCorrection = canCorrect && appointment.status !== 'CANCELLED';

  /**
   * The pinned footer: the everyday actions, the destructive one on the far side of the safe
   * one so a hurried click lands on the right thing. While a cancellation is being
   * confirmed, the footer IS that confirmation.
   */
  const footer = !offersCancel ? (
    offersCorrection ? (
      // The same look as "Edit charges" above it: a quiet outlined action, not a primary one.
      <Button
        kind="secondary"
        size="sm"
        onClick={() => {
          setCorrecting(true);
        }}
      >
        <PencilLine size={14} aria-hidden="true" />
        Correct this visit
      </Button>
    ) : undefined
  ) : confirming ? (
    <>
      <Button
        kind="secondary"
        disabled={busy}
        onClick={() => {
          setConfirming(false);
        }}
      >
        Keep appointment
      </Button>
      <Button
        kind="danger"
        loading={cancelling.isLoading}
        onClick={() => {
          void act(
            () =>
              cancel({
                appointmentId: appointment.id,
                input: { reason: reason.trim() === '' ? null : reason.trim() },
              }).unwrap(),
            'Appointment cancelled',
          );
        }}
      >
        Confirm cancellation
      </Button>
    </>
  ) : (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setConfirming(true);
        }}
        className="mr-auto h-10 rounded-full px-4 font-semibold text-danger text-sm hover:bg-danger-surface disabled:opacity-60"
      >
        Cancel appointment
      </button>
      {offersCorrection && (
        <Button
          kind="ghost"
          disabled={busy}
          onClick={() => {
            setCorrecting(true);
          }}
        >
          Change patient
        </Button>
      )}
      <Button kind="ghost" disabled={busy} onClick={onReschedule}>
        Edit or reschedule
      </Button>
    </>
  );

  const isoDay = formatIsoDay(appointment.startAt, timeZone);
  const dayOfMonth = Number(isoDay.slice(-2));
  const month = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone }).format(
    new Date(appointment.startAt),
  );

  const details: readonly (readonly [string, ReactNode])[] = [
    [
      'Patient contact',
      appointment.patient.phone === null ? 'Hidden' : formatPhone(appointment.patient.phone),
    ],
    ['Assigned doctor', <AssignedDoctor key="doctor" doctor={appointment.doctor} />],
    [
      'Duration',
      appointment.service === null ? '—' : `${String(appointment.service.durationMinutes)} minutes`,
    ],
    ['Booking source', sourceLabel(appointment.source)],
    /*
     * What the patient was asked when booking (client requirements, 2026-12-10). A row only
     * for what was asked, so an older booking does not carry three rows of "not asked".
     */
    ...(appointment.bloodReport === null
      ? []
      : [['Bringing a blood report', appointment.bloodReport ? 'Yes' : 'No'] as const]),
    ...(appointment.angiography === null
      ? []
      : [['Had an angiography', appointment.angiography ? 'Yes' : 'No'] as const]),
    ...(appointment.otherReports === null
      ? []
      : [['Other reports', appointment.otherReports] as const]),
    ...(appointment.cancellationReason === null
      ? []
      : [['Cancellation reason', appointment.cancellationReason] as const]),
    // The owner's last correction (D-046, amended): when, and why.
    ...(appointment.correction === null
      ? []
      : [
          [
            'Corrected',
            `${formatLongDate(appointment.correction.at, timeZone)}${
              appointment.correction.reason === null ? '' : `: ${appointment.correction.reason}`
            }`,
          ] as const,
        ]),
  ];

  const guardian = useGuardian(appointment);
  const completed = appointment.status === 'COMPLETED';
  const awaitsConfirmation =
    canWrite &&
    !confirming &&
    appointment.status === 'SCHEDULED' &&
    canTransition('SCHEDULED', 'CONFIRMED');

  return (
    <Overlay
      placement="drawer"
      eyebrow="APPOINTMENT DETAILS"
      footer={footer}
      title={appointment.patient.fullName ?? 'Name hidden'}
      /*
       * THE PATIENT'S PROFILE, UNDER THEIR NAME (2026-12-01). It replaced a card further down
       * that repeated the name and the doctor, both already in the drawer.
       */
      subtitle={
        <Link
          to={`/patients/${appointment.patient.id}`}
          className="inline-flex w-fit items-center gap-1 font-semibold text-accent text-xs hover:underline"
        >
          <UserRound size={13} aria-hidden="true" />
          View patient profile
          <ChevronRight size={13} aria-hidden="true" />
        </Link>
      }
      onClose={onClose}
    >
      {/*
       * A DRAWER, ONE COLUMN (2026-11-30). The appointment opens beside the list it came from:
       * the visit, its facts and the booking call, then who it is for and what can be done
       * with it. "Mark as visited" opens its own modal over the drawer.
       */}
      <div className="flex flex-col gap-5">
        <div className="flex min-w-0 flex-col gap-4">
          {/* The visit at a glance: the date tile, the service, the clinic's day and time. */}
          <div className="flex items-start gap-4 rounded-2xl bg-accent-surface p-4">
            <span
              className="flex size-[60px] shrink-0 flex-col items-center justify-center rounded-2xl bg-[image:var(--ca-gradient-brand)] text-inverse shadow-accent-strong"
              aria-hidden="true"
            >
              <span className="font-bold text-[1.5rem] leading-none">{dayOfMonth}</span>
              <span className="mt-1 font-semibold text-[0.6875rem] uppercase leading-none tracking-[0.6px]">
                {month}
              </span>
            </span>

            <span className="flex min-w-0 flex-1 flex-col gap-1.5">
              <strong className="font-semibold text-default text-md tracking-[-0.2px]">
                {appointment.service?.name ?? 'No service recorded'}
              </strong>
              <small className="font-medium text-muted text-sm tabular-nums">
                {formatLongDate(appointment.startAt, timeZone)} ·{' '}
                {formatTime(appointment.startAt, timeZone)}
              </small>
              <span>
                <Badge kind={statusBadge(appointment.status, appointment.source)}>
                  {statusLabel(appointment.status, appointment.source)}
                </Badge>
              </span>
              {/*
               * THE CALL IT WAS BOOKED ON, inside the visit's own card (2026-11-30): an AI
               * booking whose call the server matched, for a role that reads the clinic's
               * calls. Hearing it is checked again when the link is minted.
               */}
              {appointment.bookingCall !== undefined && appointment.bookingCall !== null && (
                <span className="flex flex-col gap-1.5 pt-1">
                  <span className="flex items-center gap-1.5 font-semibold text-muted text-xs">
                    <Bot size={13} aria-hidden="true" className="text-accent" />
                    Booked on a call with the AI receptionist
                  </span>
                  <CallRecording
                    callId={appointment.bookingCall.id}
                    hasRecording={appointment.bookingCall.hasRecording}
                    autoPlay={playRecording}
                    compact
                  />
                </span>
              )}
            </span>
          </div>

          <dl className="m-0 flex flex-col rounded-2xl border border-border-chrome px-4">
            {details.map(([label, value]) => (
              <div
                key={label}
                className="flex items-start justify-between gap-4 border-border-chrome border-b py-3 last:border-b-0"
              >
                <dt className="shrink-0 text-muted text-sm">{label}</dt>
                <dd className="m-0 whitespace-pre-line break-words text-right font-semibold text-default text-sm">
                  {value}
                </dd>
              </div>
            ))}
          </dl>

          {appointment.notes !== null && (
            <div className="flex flex-col gap-1.5 rounded-2xl bg-surface-muted px-4 py-3.5">
              <span className="font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]">
                Notes
              </span>
              <p className="m-0 whitespace-pre-line break-words text-default text-sm">
                {appointment.notes}
              </p>
            </div>
          )}
        </div>

        <aside className="flex min-w-0 flex-col gap-4" aria-label="Appointment actions">
          {awaitsConfirmation && (
            <div
              className={cn(
                'flex flex-col gap-3 rounded-2xl border p-4',
                appointment.source === 'VOICE_AGENT'
                  ? 'border-accent/20 bg-accent-surface'
                  : 'border-warning/25 bg-warning-surface',
              )}
            >
              <div className="flex flex-col gap-1">
                <strong className="font-semibold text-default text-sm">
                  Awaiting confirmation
                </strong>
                <span className="text-muted text-xs">
                  {guardian.missing
                    ? 'A minor’s booking is confirmed once their guardian has agreed. Record it below.'
                    : appointment.source === 'VOICE_AGENT'
                      ? 'Booked by the AI receptionist. Confirm once the clinic is happy with it.'
                      : 'Confirm once the time is agreed with the patient.'}
                </span>
              </div>
              {/*
               * Ink, not the accent: "Mark as visited" is this panel's primary action. Held for a
               * minor without a guardian's consent, which the server refuses too (2026-12-15).
               */}
              <Button
                kind="ink"
                fullWidth
                loading={changing.isLoading}
                disabled={busy || guardian.missing}
                onClick={() => {
                  void act(
                    () =>
                      changeStatus({ appointmentId: appointment.id, status: 'CONFIRMED' }).unwrap(),
                    'Appointment confirmed',
                  );
                }}
              >
                Confirm appointment
              </Button>
            </div>
          )}

          {guardian.shown && (
            <GuardianPanel
              // Remounted when the saved guardian changes, so the form starts from what is stored.
              key={`${guardian.name ?? ''}|${guardian.relationship ?? ''}|${guardian.consentAt ?? ''}`}
              appointment={appointment}
              guardian={guardian}
              timeZone={timeZone}
            />
          )}

          {(completed || appointment.prescription !== null || appointment.followUp !== null) && (
            <section
              className="flex flex-col gap-3 rounded-2xl border border-border-chrome p-4"
              aria-labelledby="visit-record"
            >
              <h3
                id="visit-record"
                className="m-0 font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]"
              >
                Visit record
              </h3>
              {appointment.prescription !== null && (
                <div className="flex flex-col gap-2.5">
                  <span className="flex items-center gap-2.5 text-default text-sm">
                    <span
                      aria-hidden="true"
                      className="grid size-8 shrink-0 place-items-center rounded-xl bg-accent-surface text-accent"
                    >
                      <FileText size={15} />
                    </span>
                    <span className="flex flex-col leading-tight">
                      <span className="font-semibold">Prescription</span>
                      {appointment.prescription.issuedAt !== null && (
                        <span className="text-muted text-xs">
                          {formatLongDate(appointment.prescription.issuedAt, timeZone)}
                        </span>
                      )}
                    </span>
                  </span>
                  <Button
                    kind="secondary"
                    size="sm"
                    fullWidth
                    loading={minting.isLoading}
                    onClick={() => {
                      if (appointment.prescription !== null) {
                        void openPrescription(appointment.prescription.id);
                      }
                    }}
                  >
                    View prescription
                  </Button>
                </div>
              )}
              {appointment.followUp !== null && (
                <div className="flex flex-col gap-1 rounded-xl bg-surface-muted px-3 py-2.5">
                  <span className="text-default text-sm">
                    Follow-up on{' '}
                    <strong className="font-semibold">
                      {formatLongDate(appointment.followUp.dueAt, timeZone)}
                    </strong>
                  </span>
                  {appointment.followUp.notes !== null && (
                    <span className="whitespace-pre-line text-muted text-xs">
                      {appointment.followUp.notes}
                    </span>
                  )}
                </div>
              )}
              {/* A closed visit says what it does not have, so an absence is not a gap. */}
              {completed && appointment.prescription === null && (
                <p className="m-0 text-muted text-xs">No prescription is on file for this visit.</p>
              )}
              {completed && appointment.followUp === null && (
                <p className="m-0 text-muted text-xs">No follow-up was set at this visit.</p>
              )}
            </section>
          )}

          {/* The bill (D-031): only for a closed visit, and only for a role that may read it. */}
          {completed && canReadCharges && (
            <VisitBill appointment={appointment} timeZone={timeZone} />
          )}
        </aside>
      </div>

      {confirming && (
        /**
         * THE CONFIRMATION IS INLINE, not a second dialog. A dialog on top of a dialog is two
         * overlays deep and a keyboard user has to escape twice. Its two buttons are in the
         * footer, where the action that opened it was.
         */
        <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-danger/30 bg-danger-surface p-4">
          <strong className="font-semibold text-danger text-sm">Cancel this appointment?</strong>
          <p className="m-0 text-muted text-xs">
            The record stays in the patient&apos;s history and the slot becomes available again.
          </p>
          <TextAreaField
            label="Reason"
            hint="Optional, and read by the clinic rather than the patient. Not a clinical note."
            rows={2}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        </div>
      )}

      {viewingUrl !== undefined && appointment.prescription !== null && (
        <DocumentViewer
          url={viewingUrl}
          kind={documentKind(appointment.prescription.contentType)}
          title="Prescription"
          subtitle={
            appointment.prescription.issuedAt !== null && (
              <span className="text-muted text-xs">
                {formatLongDate(appointment.prescription.issuedAt, timeZone)}
              </span>
            )
          }
          onClose={() => {
            setViewingUrl(undefined);
          }}
        />
      )}

      {correcting && (
        <CorrectionForm
          appointment={appointment}
          timeZone={timeZone}
          onClose={() => {
            setCorrecting(false);
          }}
        />
      )}
    </Overlay>
  );
};
