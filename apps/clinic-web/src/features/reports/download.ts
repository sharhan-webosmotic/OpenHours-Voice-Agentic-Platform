import type { ReportFile } from '@clinicai/api-client';
import { saveBase64File } from '../../lib/saveFile';

export const PDF_TYPE = 'application/pdf';
export const EXCEL_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Hands an exported report, the PDF or the Excel file, to the browser as a download (D-029).
 *
 * The API answers in one of two ways and this hides which: a short-lived link when it stores
 * reports in object storage, or the file itself when no storage is set up. Either way the
 * person gets the same file, named by the report and its period.
 */
export const saveReportFile = (file: ReportFile, contentType: string): void => {
  if (file.delivery === 'url') {
    window.open(file.url, '_blank', 'noopener,noreferrer');
    return;
  }

  saveBase64File(file.fileName, file.contentBase64, contentType);
};
