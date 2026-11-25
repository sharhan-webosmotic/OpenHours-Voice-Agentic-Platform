import { useState } from 'react';
import {
  PRESCRIPTION_FILE_MAX_BYTES,
  PRESCRIPTION_FILE_TYPES,
  type PrescriptionFileType,
} from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { TextAreaField } from '../../components/ui/Input';
import { errorMessage } from '../../lib/problem';
import { useCompleteVisitMutation, useUploadPrescriptionMutation } from './api';
import { PrescriptionPicker } from './PrescriptionPicker';

/**
 * "Mark as visited" (D-024): the prescription the doctor wrote, as a photo or PDF, required,
 * and a follow-up date, optional. Anyone at the clinic may record it; the front desk usually
 * does, from a phone photo of the page.
 *
 * TWO REQUESTS, ONE ACTION. The file is uploaded first and the visit then closed with it. If
 * the second fails, the upload is kept in state, so trying again does not upload twice.
 */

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

  return file.size > PRESCRIPTION_FILE_MAX_BYTES ? 'The file must be 10 MB or smaller.' : undefined;
};

export const VisitForm = ({
  appointmentId,
  today,
  onDone,
  onCancel,
}: {
  readonly appointmentId: string;
  /** The clinic's today, `YYYY-MM-DD`: a follow-up cannot be set before it. */
  readonly today: string;
  readonly onDone: () => void;
  readonly onCancel: () => void;
}) => {
  const [upload, uploading] = useUploadPrescriptionMutation();
  const [complete, completing] = useCompleteVisitMutation();

  const [file, setFile] = useState<File | undefined>(undefined);
  const [dueOn, setDueOn] = useState('');
  const [note, setNote] = useState('');
  const [prescriptionId, setPrescriptionId] = useState<string | undefined>(undefined);
  const [fileError, setFileError] = useState<string | undefined>(undefined);
  const [dueError, setDueError] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  const busy = uploading.isLoading || completing.isLoading;

  const submit = async (): Promise<void> => {
    setProblem(undefined);
    const chosen = prescriptionId === undefined ? fileProblem(file) : undefined;
    const lateDue = dueOn !== '' && dueOn < today ? 'Choose today or a later day.' : undefined;
    setFileError(chosen);
    setDueError(lateDue);

    if (chosen !== undefined || lateDue !== undefined) {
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

      await complete({
        appointmentId,
        input: {
          prescriptionId: id,
          followUp: dueOn === '' ? null : { dueOn, notes: note.trim() === '' ? null : note.trim() },
        },
      }).unwrap();

      onDone();
    } catch (error) {
      setProblem(errorMessage(error, 'The visit was not recorded. Try again.'));
    }
  };

  return (
    <section
      aria-labelledby="mark-visited"
      className="mt-5 flex flex-col gap-4 rounded-2xl border border-success/30 bg-success-surface p-5"
    >
      <h3 id="mark-visited" className="m-0 font-semibold text-default text-sm">
        Mark as visited
      </h3>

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
        <Field
          label="Follow-up date"
          hint="Optional. When the patient should come back or be called."
          type="date"
          min={today}
          value={dueOn}
          disabled={busy}
          error={dueError}
          onChange={(event) => {
            setDueOn(event.target.value);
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

      {problem !== undefined && <Alert kind="danger">{problem}</Alert>}

      <div className="flex justify-end gap-2.5">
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
      </div>
    </section>
  );
};
