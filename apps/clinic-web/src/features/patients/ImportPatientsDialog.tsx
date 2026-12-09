import { useId, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import type { PatientImportSummary } from '@clinicai/api-client';
import {
  PATIENT_IMPORT_COLUMNS,
  PATIENT_IMPORT_CONTENT_TYPE,
  PATIENT_IMPORT_MAX_BYTES,
  PATIENT_IMPORT_MAX_ROWS,
} from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Overlay } from '../../components/ui/Overlay';
import { cn } from '../../components/ui/cn';
import { errorMessage } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import { saveBase64File } from '../../lib/saveFile';
import { useImportPatientsMutation, usePatientImportTemplateMutation } from './api';

/**
 * Importing patients from Excel (D-030), in three steps a person can see: get the template,
 * check the file, import it.
 *
 * CHECK FIRST, ALWAYS. "Check file" sends the workbook as a dry run and shows, by row number,
 * what would be added, what is skipped as a duplicate and what is wrong. Only then is "Import"
 * offered, and it sends the same file again: the API trusts nothing from the check and repeats
 * every rule. Choosing another file throws the check away.
 *
 * The file's own name is shown here and never sent: only its bytes go to the API.
 */

const HEADERS: Readonly<Record<string, string>> = Object.fromEntries(
  PATIENT_IMPORT_COLUMNS.map((column) => [column.field, column.header]),
);

const REASONS = {
  ALREADY_REGISTERED: 'this patient is already added (same name and phone)',
  DUPLICATE_IN_FILE: 'same patient as an earlier row in this file',
} as const;

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${String(count)} ${count === 1 ? one : many}`;

const CheckResult = ({ summary }: { readonly summary: PatientImportSummary }) => (
  <section aria-label="Check result" className="flex flex-col gap-3">
    <dl className="m-0 grid grid-cols-3 gap-3">
      {[
        { label: 'New patients', value: summary.toCreate, tone: 'text-success' },
        { label: 'Already added', value: summary.skipped.length, tone: 'text-muted' },
        { label: 'Need fixing', value: summary.invalid.length, tone: 'text-danger' },
      ].map((item) => (
        <div
          key={item.label}
          className="flex flex-col gap-0.5 rounded-2xl bg-surface-muted px-4 py-3"
        >
          <dt className="text-muted text-xs">{item.label}</dt>
          <dd className={cn('m-0 font-bold text-xl', item.tone)}>{item.value}</dd>
        </div>
      ))}
    </dl>

    {summary.invalid.length > 0 && (
      <p className="m-0 text-default text-sm">
        Fix these rows in Excel, save the file, and choose it again.
        {summary.toCreate > 0 && ' Or import the new patients now and add these later.'}
      </p>
    )}

    {(summary.invalid.length > 0 || summary.skipped.length > 0) && (
      <div className="max-h-56 overflow-y-auto rounded-2xl border border-border-chrome/70">
        <ul className="m-0 flex list-none flex-col p-0" aria-label="Rows not imported">
          {summary.invalid.map((row) => (
            <li
              key={`invalid-${String(row.row)}`}
              className="border-border-chrome/70 border-b px-4 py-2.5 text-sm last:border-b-0"
            >
              <span className="font-semibold text-danger">Row {row.row}</span>
              <ul className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0 text-default">
                {row.errors.map((error) => (
                  <li key={error.field}>
                    <span className="font-semibold">{HEADERS[error.field] ?? error.field}</span>{' '}
                    {error.message}
                  </li>
                ))}
              </ul>
            </li>
          ))}
          {summary.skipped.map((row) => (
            <li
              key={`skipped-${String(row.row)}`}
              className="border-border-chrome/70 border-b px-4 py-2.5 text-sm last:border-b-0"
            >
              <span className="font-semibold text-muted">Row {row.row}: </span>
              <span className="text-default">skipped, {REASONS[row.reason]}</span>
            </li>
          ))}
        </ul>
      </div>
    )}
  </section>
);

export const ImportPatientsDialog = ({ onClose }: { readonly onClose: () => void }) => {
  const inputId = useId();
  const [file, setFile] = useState<File | undefined>(undefined);
  const [checked, setChecked] = useState<PatientImportSummary | undefined>(undefined);
  const [done, setDone] = useState<PatientImportSummary | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [sendImport, sending] = useImportPatientsMutation();
  const toast = useToast();
  const [fetchTemplate, fetchingTemplate] = usePatientImportTemplateMutation();

  /** The file with the workbook type set, since a browser may leave a file's type blank. */
  const body = (chosen: File): Blob => new Blob([chosen], { type: PATIENT_IMPORT_CONTENT_TYPE });

  const choose = (chosen: File | undefined): void => {
    setChecked(undefined);
    setDone(undefined);
    setProblem(undefined);
    if (chosen === undefined) {
      setFile(undefined);
      return;
    }
    if (!chosen.name.toLowerCase().endsWith('.xlsx')) {
      setFile(undefined);
      setProblem(
        'Choose an Excel workbook saved as .xlsx. An older .xls file can be saved as .xlsx from Excel.',
      );
      return;
    }
    if (chosen.size === 0) {
      setFile(undefined);
      setProblem('The file is empty. Choose the workbook again.');
      return;
    }
    if (chosen.size > PATIENT_IMPORT_MAX_BYTES) {
      setFile(undefined);
      setProblem('The file is larger than 2 MB. Split it and import it in parts.');
      return;
    }
    setFile(chosen);
  };

  const run = async (dryRun: boolean): Promise<void> => {
    if (file === undefined) {
      return;
    }
    setProblem(undefined);
    try {
      const summary = await sendImport({ file: body(file), dryRun }).unwrap();
      if (dryRun) {
        setChecked(summary);
      } else {
        setDone(summary);
        // A count, never a name: the toast outlives the dialog on a shared reception screen.
        toast.success(`${plural(summary.created, 'patient')} imported`);
      }
    } catch (error) {
      toast.error(errorMessage(error, 'The file could not be read. Check it and try again.'));
    }
  };

  const downloadTemplate = async (): Promise<void> => {
    setProblem(undefined);
    try {
      const template = await fetchTemplate().unwrap();
      saveBase64File(template.fileName, template.contentBase64, PATIENT_IMPORT_CONTENT_TYPE);
      toast.success('Template downloaded');
    } catch (error) {
      toast.error(errorMessage(error, 'The template could not be downloaded. Try again.'));
    }
  };

  const busy = sending.isLoading;

  return (
    <Overlay
      size="wide"
      eyebrow="PATIENTS"
      title="Import patients"
      onClose={onClose}
      footer={
        done !== undefined ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button kind="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            {checked === undefined ? (
              <Button disabled={file === undefined} loading={busy} onClick={() => void run(true)}>
                Check file
              </Button>
            ) : (
              <Button
                disabled={checked.toCreate === 0}
                loading={busy}
                onClick={() => void run(false)}
              >
                {checked.toCreate === 0
                  ? 'Nothing to import'
                  : `Import ${plural(checked.toCreate, 'patient')}`}
              </Button>
            )}
          </>
        )
      }
    >
      <div className="flex flex-col gap-5">
        {done !== undefined ? (
          <div role="status" className="flex flex-col items-center gap-3 py-6 text-center">
            <CheckCircle2 size={36} aria-hidden="true" className="text-success" />
            <p className="m-0 font-semibold text-default text-lg">
              {plural(done.created, 'patient')} imported
            </p>
            <p className="m-0 text-muted text-sm">
              {done.skipped.length + done.invalid.length === 0
                ? 'Every row in the file was added.'
                : `${plural(done.skipped.length + done.invalid.length, 'row')} not imported, as the check showed.`}
            </p>
          </div>
        ) : (
          <>
            <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 text-muted text-sm">
              <li>
                Download the template. Fill one patient in each row. Only Full name and Phone must
                be filled.
              </li>
              <li>Choose the filled file and press Check file. Nothing is saved yet.</li>
              <li>
                Press Import to add them. A patient with the same name and phone as one already
                added is skipped. Family members who share a phone are each added.
              </li>
            </ol>

            <div>
              <Button
                kind="secondary"
                size="sm"
                loading={fetchingTemplate.isLoading}
                onClick={() => void downloadTemplate()}
              >
                <Download size={16} aria-hidden="true" />
                Download template
              </Button>
            </div>

            <div className="flex flex-col gap-1.5">
              <input
                id={inputId}
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                disabled={busy}
                className="peer sr-only"
                onChange={(event) => {
                  choose(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
              <label
                htmlFor={inputId}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-2xl border border-border border-dashed bg-surface px-4 py-3.5 hover:border-accent',
                  'peer-focus-visible:outline-2 peer-focus-visible:outline-accent peer-focus-visible:outline-offset-2',
                )}
              >
                <span
                  aria-hidden="true"
                  className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-surface text-accent"
                >
                  {file === undefined ? <Upload size={18} /> : <FileSpreadsheet size={18} />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-semibold text-default text-sm">
                    {file === undefined ? 'Choose the Excel file' : file.name}
                  </span>
                  <span className="text-muted text-xs">
                    .xlsx, up to 2 MB and {PATIENT_IMPORT_MAX_ROWS.toLocaleString('en-IN')}{' '}
                    patients. Only the first sheet is read.
                  </span>
                </span>
                <span className="shrink-0 font-semibold text-accent text-xs">
                  {file === undefined ? 'Browse' : 'Change'}
                </span>
              </label>
            </div>

            {checked !== undefined && <CheckResult summary={checked} />}
          </>
        )}

        {problem !== undefined && <Alert kind="danger">{problem}</Alert>}
      </div>
    </Overlay>
  );
};
