import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

export type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';

/**
 * pdf.js, the only place it is imported.
 *
 * THE LEGACY BUILD, NOT THE STANDARD ONE (2026-12-04). pdf.js 6's standard build calls
 * JavaScript that browsers have not shipped yet (`Map.prototype.getOrInsertComputed`,
 * `Uint8Array.prototype.toHex`, `Math.sumPrecise`), so in Chrome every PDF failed to open and
 * the viewer fell back to "could not be shown here". The legacy build carries polyfills for
 * them; it was checked to parse a two-page PDF where the standard build threw. It costs about
 * 60 KB more, in a chunk that is only fetched when a PDF is opened.
 *
 * Reached only through a lazy import from the viewer, so its weight (with the worker) is
 * downloaded the first time somebody opens a PDF, never on the dashboard's first load. The
 * worker is served from this application's own origin, which is what keeps parsing off the
 * main thread without loading code from anywhere else.
 */
GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * Starts loading a PDF from a short-lived signed link.
 *
 * THE WHOLE FILE IN ONE REQUEST. Range and streamed loading are off: files are at most 10 MB
 * (D-024, D-028), and the link expires after five minutes, so a viewer that fetched pages on
 * demand would start failing on a page scrolled to after the link had lapsed. One plain GET
 * is also the simplest request to allow through the bucket's CORS rule.
 *
 * XFA forms are off (the default, stated so it stays): they are a scripting-heavy format a
 * prescription or test report has no need of.
 */
export const openPdf = (url: string): PDFDocumentLoadingTask =>
  getDocument({
    url,
    disableRange: true,
    disableStream: true,
    disableAutoFetch: true,
    enableXfa: false,
    withCredentials: false,
  });
