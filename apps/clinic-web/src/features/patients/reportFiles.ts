import { useState } from 'react';
import {
  PATIENT_REPORT_FILE_MAX_BYTES,
  PATIENT_REPORT_FILE_TYPES,
  PATIENT_REPORTS_PER_SELECTION,
} from '@clinicai/shared';
import { errorMessage } from '../../lib/problem';
import { useUploadPatientReportMutation } from './api';

/**
 * Previous medical reports (D-028): the checks the browser can make before sending, and the
 * upload itself, shared by the new-patient form and the profile's reports card.
 *
 * THE BROWSER'S CHECKS ARE A COURTESY. They save a 10 MB upload that would be refused; the API
 * checks the file's own bytes and is the control.
 */

export const ACCEPTED_REPORT_TYPES = PATIENT_REPORT_FILE_TYPES.join(',');

/** "820 KB", "2.4 MB": what a person checks against the 10 MB limit. */
export const readableSize = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${String(Math.max(1, Math.round(bytes / 1024)))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

const isAcceptedType = (type: string): boolean =>
  PATIENT_REPORT_FILE_TYPES.some((accepted) => accepted === type);

/**
 * Adds `incoming` to `current`, keeping only acceptable files, and says why any were left out.
 * The message names the file, which is shown on this screen only and never sent anywhere.
 */
export const addReportFiles = (
  current: readonly File[],
  incoming: readonly File[],
): { readonly files: readonly File[]; readonly problem: string | undefined } => {
  const files = [...current];
  const problems: string[] = [];

  for (const file of incoming) {
    if (!isAcceptedType(file.type)) {
      problems.push(`${file.name} is not a photo (JPEG or PNG) or a PDF.`);
    } else if (file.size === 0) {
      problems.push(`${file.name} is empty.`);
    } else if (file.size > PATIENT_REPORT_FILE_MAX_BYTES) {
      problems.push(`${file.name} is larger than 10 MB.`);
    } else if (files.length >= PATIENT_REPORTS_PER_SELECTION) {
      problems.push(`Up to ${String(PATIENT_REPORTS_PER_SELECTION)} reports at a time.`);
      break;
    } else {
      files.push(file);
    }
  }

  return { files, problem: problems.length === 0 ? undefined : problems.join(' ') };
};

export type UploadOutcome = {
  /** The files that did not reach the server, in the order they were given. */
  readonly failed: readonly File[];
  /** Why the first failure failed, in the API's words when it gave any. */
  readonly problem: string | undefined;
};

/**
 * Uploads each file in turn, one request per file, as a prescription is (D-024).
 *
 * IN TURN, NOT AT ONCE: five 10 MB uploads in parallel on a clinic's connection would each be
 * slow, and a progress line that says "2 of 5" is only true when they go one after another.
 */
export const useReportUploads = () => {
  const [upload] = useUploadPatientReportMutation();
  const [progress, setProgress] = useState<
    { readonly done: number; readonly total: number } | undefined
  >(undefined);

  const uploadAll = async (patientId: string, files: readonly File[]): Promise<UploadOutcome> => {
    const failed: File[] = [];
    let problem: string | undefined;

    for (const [index, file] of files.entries()) {
      setProgress({ done: index, total: files.length });
      try {
        await upload({ patientId, file }).unwrap();
      } catch (error) {
        failed.push(file);
        problem ??= errorMessage(error, 'The report could not be uploaded.');
      }
    }

    setProgress(undefined);
    return { failed, problem };
  };

  return { uploadAll, progress };
};
