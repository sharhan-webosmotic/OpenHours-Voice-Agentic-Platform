import type { ReportPdf } from '@clinicai/api-client';
import { saveBase64File } from '../../lib/saveFile';

/**
 * Hands a report PDF to the browser as a download (D-029).
 *
 * The API answers in one of two ways and this hides which: a short-lived link when it stores
 * reports in object storage, or the file itself when no storage is set up. Either way the
 * person gets the same file, named by the report and its period.
 */
export const saveReportPdf = (pdf: ReportPdf): void => {
  if (pdf.delivery === 'url') {
    window.open(pdf.url, '_blank', 'noopener,noreferrer');
    return;
  }

  saveBase64File(pdf.fileName, pdf.contentBase64, 'application/pdf');
};
