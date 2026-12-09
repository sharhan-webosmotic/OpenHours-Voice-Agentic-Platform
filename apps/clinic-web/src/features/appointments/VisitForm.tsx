import { useState } from 'react';
import type { AppointmentView } from '@clinicai/api-client';
import {
  PRESCRIPTION_FILE_MAX_BYTES,
  PRESCRIPTION_FILE_TYPES,
  type PrescriptionFileType,
} from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { DateField } from '../../components/ui/DatePicker';
import { Overlay } from '../../components/ui/Overlay';
import { TextAreaField } from '../../components/ui/Input';
import { errorMessage } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import { useCan } from '../../lib/useCan';
import { useClinic } from '../clinic/api';
import { useCompleteVisitMutation, useUploadPrescriptionMutation } from './api';
import {
  ChargesEditor,
  chargesInput,
  chargesProblem,
  startingCharges,
  type ChargesValue,
} from './Charges';
import { PrescriptionPicker } from './PrescriptionPicker';

/**
 * "Mark as visited" (D-024): the prescription the doctor wrote, as a photo or PDF, required,
 * and a follow-up date, optional. Anyone at the clinic may record it; the front desk usually
 * does, from a phone photo of the page.
 *
 * THE BILL (D-031) is closed with the visit, in the same request: the booked service is already
 * on it, other services can be added, and an amount is entered where the price is decided at the
 * visit. Shown only to a role that records charges; a doctor closes the visit without one.
 *
 * TWO REQUESTS, ONE ACTION. The file is uploaded first and the visit then closed with it. If
 * the second fails, the upload is kept in state, so trying again does not upload twice.
 */

/** The follow-up a saved visit asked for: its day, and whether the server booked it. */
export type FollowUpOutcome = { readonly day: string; readonly booked: boolean };

const isAccepted = (type: string): type is PrescriptionFileType =>
  (PRESCRIPTION_FILE_TYPES as readonly string[]).includes(type);

/** Why a chosen file cannot be used, or undefined. The server checks the bytes as well. */
const fileProblem = (file: File | undefined): string | undefined => {
  if (file === undefined) {
    return 'Add the prescription: a photo or a PDF of what the doctor wrote.';
  }

  if (!isAccepted(file.type)) {
    return 'Choose a photo (JPEG or PNG) or a PDF.';
  }

  if (file.size === 0) {
    return 'The file is empty. Choose the prescription again.';
  }

  return file.size > PRESCRIPTION_FILE_MAX_BYTES ? 'The file must be 10 MB or smaller.' : undefined;
};

export const VisitForm = ({
  appointment,
  today,
  onDone,
  onCancel,
}: {
  readonly appointment: AppointmentView;
  /** The clinic's today, `YYYY-MM-DD`: a follow-up cannot be set before it. */
  readonly today: string;
  /** Called once the visit is saved, with the follow-up's day when one was set. */
  readonly onDone: (followUp: FollowUpOutcome | undefined) => void;
  readonly onCancel: () => void;
}) => {
  const [upload, uploading] = useUploadPrescriptionMutation();
  const [complete, completing] = useCompleteVisitMutation();
  const appointmentId = appointment.id;
  const canCharge = useCan('visit_charges', 'write');
  const services = useClinic().data?.services ?? [];
  const [charges, setCharges] = useState<ChargesValue | undefined>(undefined);
  /** Started once the clinic's services are known, with the booked service on it. */
  const bill = charges ?? startingCharges(services, appointment);

  const [file, setFile] = useState<File | undefined>(undefined);
  const [dueOn, setDueOn] = useState('');
  const [note, setNote] = useState('');
  const [prescriptionId, setPrescriptionId] = useState<string | undefined>(undefined);
  const [fileError, setFileError] = useState<string | undefined>(undefined);
  const [dueError, setDueError] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const toast = useToast();
  const [billError, setBillError] = useState<string | undefined>(undefined);

  const busy = uploading.isLoading || completing.isLoading;

  const submit = async (): Promise<void> => {
    setProblem(undefined);
    const chosen = prescriptionId === undefined ? fileProblem(file) : undefined;
    const lateDue = dueOn !== '' && dueOn < today ? 'Choose today or a later day.' : undefined;
    const billProblem = canCharge ? chargesProblem(bill, services, appointment) : undefined;
    setFileError(chosen);
    setDueError(lateDue);
    setBillError(billProblem);

    if (chosen !== undefined || lateDue !== undefined || billProblem !== undefined) {
      return;
    }

    try {
      const id =
        prescriptionId ??
        (file === undefined
          ? undefined
          : (await upload({ appointmentId, file }).unwrap()).prescriptionId);

      if (id === undefined) {
        return;
      }

      setPrescriptionId(id);

      const result = await complete({
        appointmentId,
        input: {
          prescriptionId: id,
          followUp: dueOn === '' ? null : { dueOn, notes: note.trim() === '' ? null : note.trim() },
          charges: canCharge ? [...chargesInput(bill, services, appointment)] : [],
          paymentMode: canCharge && bill.lines.length > 0 ? bill.paymentMode : null,
        },
      }).unwrap();

      toast.success(
        result.followUpAppointment === null ? 'Visit closed' : 'Visit closed and follow-up booked',
      );
      onDone(
        dueOn === '' ? undefined : { day: dueOn, booked: result.followUpAppointment !== null },
      );
    } catch (error) {
      toast.error(errorMessage(error, 'The visit was not recorded. Try again.'));
    }
  };

  return (
    /*
     * ITS OWN MODAL (2026-11-30), opened from the appointment drawer's "Mark as visited", so
     * the prescription and the follow-up have the room they need. It sits over the drawer, and
     * Escape closes only it.
     */
    <Overlay
      eyebrow="VISIT OUTCOME"
      title="Mark as visited"
      onClose={onCancel}
      footer={
        <>
          <Button kind="secondary" disabled={busy} onClick={onCancel}>
            Not now
          </Button>
          <Button
            loading={busy}
            onClick={() => {
              void submit();
            }}
          >
            Save visit
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <PrescriptionPicker
          file={file}
          uploaded={prescriptionId !== undefined}
          disabled={busy}
          error={fileError}
          onChoose={(chosen) => {
            setFile(chosen);
            setFileError(undefined);
          }}
        />

        <div className="sm:max-w-[260px]">
          <DateField
            label="Follow-up date"
            hint="Optional. Saving books the first free time that day, with the same doctor."
            today={today}
            min={today}
            value={dueOn}
            disabled={busy}
            error={dueError}
            onChange={(next) => {
              setDueOn(next);
              setDueError(undefined);
            }}
          />
        </div>

        {dueOn !== '' && (
          <TextAreaField
            label="Follow-up note"
            hint="Optional. What the follow-up is for."
            rows={2}
            value={note}
            disabled={busy}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        )}

        {canCharge && (
          <div className="flex flex-col gap-2 border-border-chrome border-t pt-5">
            <ChargesEditor
              appointment={appointment}
              services={services}
              value={bill}
              disabled={busy}
              onChange={(next) => {
                setCharges(next);
                setBillError(undefined);
              }}
            />
            {billError !== undefined && (
              <p role="alert" className="m-0 font-medium text-danger text-xs">
                {billError}
              </p>
            )}
          </div>
        )}

        {problem !== undefined && <Alert kind="danger">{problem}</Alert>}
      </div>
    </Overlay>
  );
};
