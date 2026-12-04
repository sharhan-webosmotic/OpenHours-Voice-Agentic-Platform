import { lazy, Suspense, useCallback, useState, type KeyboardEvent, type ReactNode } from 'react';
import { FileWarning } from 'lucide-react';
import { Button } from '../ui/Button';
import { Overlay } from '../ui/Overlay';
import { ImagePage } from './ImagePage';
import type { PageJump } from './PdfPages';
import { ViewerLoading } from './ViewerLoading';
import { ViewerToolbar } from './ViewerToolbar';
import { turnClockwise, zoomIn, zoomOut, type FitMode } from './zoom';

/**
 * Opens a prescription or a report inside the dashboard rather than in a new tab
 * (2026-12-04, at the clinic's request).
 *
 * A PDF is drawn by pdf.js, which is loaded only when a PDF is first opened, with page
 * thumbnails, page buttons and a page box to go straight to a page. A photo is a plain image.
 * Both zoom and rotate. The controls sit in the
 * header row beside the title, so the file gets every other pixel.
 *
 * THE FALLBACK IS THE NEW TAB. A file that cannot be drawn here (damaged, or a PDF the bucket
 * will not hand to this origin because its CORS rule is missing) says so and offers the
 * browser's own viewer, so nobody is left without the file.
 *
 * The title and subtitle are what the file is ("Prescription", a date), never a patient's
 * name: the viewer is a dialog, and its name is read aloud and can be captured in a
 * screenshot shared for support.
 */

const PdfPages = lazy(() => import('./PdfPages').then((module) => ({ default: module.PdfPages })));

export type DocumentKind = 'pdf' | 'image';

/** What the API's stored content type means here. Anything not a PDF was accepted as a photo. */
export const documentKind = (contentType: string | null): DocumentKind =>
  contentType === 'application/pdf' ? 'pdf' : 'image';

const openInNewTab = (url: string): void => {
  window.open(url, '_blank', 'noopener,noreferrer');
};

const Unavailable = ({ url }: { readonly url: string }) => (
  <div className="grid flex-1 place-items-center bg-surface-sunken p-6">
    <div role="alert" className="flex max-w-sm flex-col items-center gap-3 text-center">
      <span
        aria-hidden="true"
        className="grid size-12 place-items-center rounded-2xl bg-warning-surface text-warning"
      >
        <FileWarning size={22} />
      </span>
      <strong className="font-semibold text-default text-sm">
        This file could not be shown here
      </strong>
      <p className="m-0 text-muted text-xs">
        Open it in a new tab instead, or close this and try again in a moment.
      </p>
      <Button
        kind="secondary"
        size="sm"
        onClick={() => {
          openInNewTab(url);
        }}
      >
        Open in a new tab
      </Button>
    </div>
  </div>
);

export const DocumentViewer = ({
  url,
  kind,
  title,
  subtitle,
  onClose,
}: {
  /** A short-lived signed link, fetched at the click. */
  readonly url: string;
  readonly kind: DocumentKind;
  readonly title: string;
  readonly subtitle?: ReactNode | undefined;
  readonly onClose: () => void;
}) => {
  const [zoom, setZoom] = useState(1);
  /**
   * What 100% is, fixed by the kind of file rather than chosen (2026-12-04, at the clinic's
   * request: two fit buttons were more than the desk needed). A document is read across its
   * width, and a photographed sheet is first seen whole.
   */
  const fitMode: FitMode = kind === 'pdf' ? 'width' : 'page';
  const [rotation, setRotation] = useState(0);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState<number>();
  const [thumbnails, setThumbnails] = useState(true);
  const [jump, setJump] = useState<PageJump>();
  const [failed, setFailed] = useState(false);

  // Stable, because the PDF loader's effect depends on them and must not reload the file.
  const onLoaded = useCallback((count: number) => {
    setPageCount(count);
  }, []);
  const onFailed = useCallback((value: true) => {
    setFailed(value);
  }, []);
  const goToPage = useCallback((target: number) => {
    // A sequence number, so asking for the page already in view still scrolls to its top.
    setJump((previous) => ({ page: target, seq: (previous?.seq ?? 0) + 1 }));
  }, []);

  /** + and - zoom, 0 resets, r rotates, as in a browser's own viewer. Not while typing. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target instanceof HTMLInputElement || event.ctrlKey || event.metaKey) {
      return;
    }
    if (event.key === '+' || event.key === '=') {
      setZoom(zoomIn);
    } else if (event.key === '-') {
      setZoom(zoomOut);
    } else if (event.key === '0') {
      setZoom(1);
    } else if (event.key === 'r') {
      setRotation(turnClockwise);
    } else {
      return;
    }
    event.preventDefault();
  };

  const multiPage = pageCount !== undefined && pageCount > 1;

  return (
    <Overlay
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      size="full"
      actions={
        failed ? undefined : (
          // The shortcuts answer from the controls as well as from the pages.
          <div className="contents" onKeyDown={onKeyDown}>
            <ViewerToolbar
              zoom={zoom}
              onZoom={setZoom}
              onRotate={() => {
                setRotation(turnClockwise);
              }}
              page={page}
              pageCount={kind === 'pdf' ? pageCount : undefined}
              onPage={goToPage}
              thumbnails={kind === 'pdf' && multiPage ? thumbnails : undefined}
              onThumbnails={setThumbnails}
            />
          </div>
        )
      }
    >
      {failed ? (
        <Unavailable url={url} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
          {kind === 'pdf' ? (
            <Suspense fallback={<ViewerLoading />}>
              <PdfPages
                url={url}
                zoom={zoom}
                fitMode={fitMode}
                rotation={rotation}
                page={page}
                showThumbnails={thumbnails}
                jump={jump}
                onLoaded={onLoaded}
                onPageChange={setPage}
                onJump={goToPage}
                onFailed={onFailed}
              />
            </Suspense>
          ) : (
            <ImagePage
              url={url}
              title={title}
              zoom={zoom}
              fitMode={fitMode}
              rotation={rotation}
              onFailed={onFailed}
            />
          )}
        </div>
      )}
    </Overlay>
  );
};
