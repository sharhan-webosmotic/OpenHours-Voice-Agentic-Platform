import type { ReportPdf } from '@clinicai/api-client';

/**
 * Hands a report PDF to the browser as a download (D-029).
 *
 * The API answers in one of two ways and this hides which: a short-lived link when it stores
 * reports in object storage, or the file itself when no storage is set up. Either way the
 * person gets the same file, named by the report and its period. The object URL made for the
 * inline case is released straight after the click, so the file is not left in memory.
 */
export const saveReportPdf = (pdf: ReportPdf): void => {
  if (pdf.delivery === 'url') {
    window.open(pdf.url, '_blank', 'noopener,noreferrer');
    return;
  }

  const binary = atob(pdf.contentBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = pdf.fileName;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};
