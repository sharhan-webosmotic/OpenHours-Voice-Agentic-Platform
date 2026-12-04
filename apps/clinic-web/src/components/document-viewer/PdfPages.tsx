import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { cn } from '../ui/cn';
import { openPdf, type PDFPageProxy } from './pdf';
import { useElementSize } from './useElementSize';
import { ViewerLoading } from './ViewerLoading';
import {
  canvasPixelRatio,
  fitScale,
  rotatedSize,
  VIEW_PADDING,
  type FitMode,
  type Size,
} from './zoom';

/**
 * A PDF's pages, one under the other, drawn by pdf.js onto canvases, with a column of page
 * thumbnails beside them from md up.
 *
 * Only the pages near the visible area are drawn, so a long report opens as fast as a short
 * one and zooming redraws a handful of canvases rather than all of them. Each page keeps its
 * full size from the start, so the scrollbar and the page numbers are right before anything
 * is drawn.
 *
 * Text is not selectable: the files are photographed or scanned paper far more often than
 * typed documents, and a text layer is a second rendering path to keep correct for little.
 */

export type PageJump = { readonly page: number; readonly seq: number };

type LoadedPage = { readonly proxy: PDFPageProxy; readonly size: Size };

/** "Fit width" stops at this width, so 100% on a wide monitor is still a readable page. */
const MAX_FIT_WIDTH = 920;

/** A thumbnail's width, in CSS pixels. */
const THUMB_WIDTH = 92;

/** pdf.js rejects a render it was told to cancel. That is a zoom or a close, not a failure. */
const isCancelled = (error: unknown): boolean =>
  error instanceof Error && error.name === 'RenderingCancelledException';

/**
 * One page drawn on a canvas, once it comes within a screen of `root`'s visible area, and
 * redrawn when the scale or the rotation changes.
 */
const PageCanvas = ({
  page,
  scale,
  rotation,
  root,
  onFailed,
}: {
  readonly page: LoadedPage;
  readonly scale: number;
  readonly rotation: number;
  readonly root: RefObject<HTMLElement | null>;
  readonly onFailed: (failed: true) => void;
}) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const element = canvas.current;
    if (element === null || near) {
      return undefined;
    }
    // Drawn once it is near, and kept: scrolling back up does not draw it again.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
        }
      },
      { root: root.current, rootMargin: '100% 0px' },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [near, root]);

  useEffect(() => {
    const target = canvas.current;
    if (!near || target === null) {
      return undefined;
    }
    const shown = rotatedSize(page.size, rotation);
    const density = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const viewport = page.proxy.getViewport({
      scale: scale * canvasPixelRatio(shown.width * scale, shown.height * scale, density),
      rotation: (page.proxy.rotate + rotation) % 360,
    });
    target.width = Math.floor(viewport.width);
    target.height = Math.floor(viewport.height);

    const task = page.proxy.render({ canvas: target, viewport });
    task.promise.catch((error: unknown) => {
      if (!isCancelled(error)) {
        onFailed(true);
      }
    });
    return () => {
      task.cancel();
    };
  }, [near, page, scale, rotation, onFailed]);

  return <canvas ref={canvas} className="block size-full" />;
};

const Thumbnails = ({
  pages,
  rotation,
  current,
  onJump,
  onFailed,
}: {
  readonly pages: readonly LoadedPage[];
  readonly rotation: number;
  readonly current: number;
  readonly onJump: (page: number) => void;
  readonly onFailed: (failed: true) => void;
}) => {
  const list = useRef<HTMLElement>(null);

  // The current page's thumbnail is kept in view as the reader scrolls the document.
  useEffect(() => {
    const element = list.current;
    const item = element?.querySelector<HTMLElement>(`[data-thumb="${String(current)}"]`);
    if (element === null || element === undefined || item === null || item === undefined) {
      return;
    }
    const above = item.offsetTop < element.scrollTop;
    const below = item.offsetTop + item.offsetHeight > element.scrollTop + element.clientHeight;
    if (above || below) {
      element.scrollTop = item.offsetTop - VIEW_PADDING;
    }
  }, [current]);

  return (
    <nav
      ref={list}
      aria-label="Page thumbnails"
      className="relative hidden w-36 shrink-0 overflow-y-auto border-border-chrome border-r bg-surface md:block"
    >
      <ol className="m-0 flex list-none flex-col gap-1 p-2">
        {pages.map((page, index) => {
          const number = index + 1;
          const active = number === current;
          const shown = rotatedSize(page.size, rotation);
          const scale = THUMB_WIDTH / shown.width;
          return (
            <li key={number}>
              <button
                type="button"
                data-thumb={number}
                aria-label={`Go to page ${String(number)}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  onJump(number);
                }}
                className={cn(
                  'flex w-full flex-col items-center gap-1.5 rounded-xl px-2 pt-2.5 pb-1.5 outline-none hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-accent',
                  active && 'bg-accent-surface hover:bg-accent-surface',
                )}
              >
                <span
                  className={cn(
                    'block overflow-hidden rounded-[4px] bg-surface shadow-card',
                    active ? 'ring-2 ring-accent' : 'ring-1 ring-border',
                  )}
                  // Computed from the page: no token can hold it.
                  style={{ width: THUMB_WIDTH, height: shown.height * scale }}
                >
                  <PageCanvas
                    page={page}
                    scale={scale}
                    rotation={rotation}
                    root={list}
                    onFailed={onFailed}
                  />
                </span>
                <span
                  className={cn(
                    'text-xs tabular-nums',
                    active ? 'font-semibold text-accent' : 'text-muted',
                  )}
                >
                  {number}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
};

export const PdfPages = ({
  url,
  zoom,
  fitMode,
  rotation,
  page,
  showThumbnails,
  jump,
  onLoaded,
  onPageChange,
  onJump,
  onFailed,
}: {
  readonly url: string;
  readonly zoom: number;
  readonly fitMode: FitMode;
  readonly rotation: number;
  readonly page: number;
  readonly showThumbnails: boolean;
  readonly jump: PageJump | undefined;
  readonly onLoaded: (pageCount: number) => void;
  readonly onPageChange: (page: number) => void;
  readonly onJump: (page: number) => void;
  readonly onFailed: (failed: true) => void;
}) => {
  const scroller = useRef<HTMLDivElement>(null);
  const area = useElementSize(scroller);
  const [pages, setPages] = useState<readonly LoadedPage[]>();
  // Where the reader is, as a share of the whole, so a zoom keeps them on the same passage.
  const position = useRef(0);

  useEffect(() => {
    let live = true;
    const task = openPdf(url);
    const load = async (): Promise<void> => {
      const document = await task.promise;
      const proxies = await Promise.all(
        Array.from({ length: document.numPages }, (_, index) => document.getPage(index + 1)),
      );
      if (!live) {
        return;
      }
      setPages(
        proxies.map((proxy) => {
          const { width, height } = proxy.getViewport({ scale: 1 });
          return { proxy, size: { width, height } };
        }),
      );
      onLoaded(document.numPages);
    };
    // A file that cannot be fetched or parsed is shown as such, with a way to open it instead.
    load().catch(() => {
      if (live) {
        onFailed(true);
      }
    });
    return () => {
      live = false;
      void task.destroy();
    };
  }, [url, onLoaded, onFailed]);

  const first = pages?.[0];
  const fit =
    first === undefined
      ? undefined
      : fitScale({
          area,
          size: rotatedSize(first.size, rotation),
          mode: fitMode,
          maxWidth: MAX_FIT_WIDTH,
        });
  const scale = (fit ?? 1) * zoom;

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) {
      return;
    }
    element.scrollTop = position.current * element.scrollHeight;
    element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2;
  }, [scale, rotation]);

  useEffect(() => {
    const element = scroller.current;
    if (jump === undefined || element === null) {
      return;
    }
    const target = element.querySelector<HTMLElement>(`[data-page="${String(jump.page)}"]`);
    if (target === null) {
      return;
    }
    element.scrollTop = target.offsetTop - VIEW_PADDING;
    onPageChange(jump.page);
  }, [jump, onPageChange]);

  /** The current page is the last one whose top has passed 40% of the way down the view. */
  const track = (): void => {
    const element = scroller.current;
    if (element === null) {
      return;
    }
    position.current = element.scrollHeight > 0 ? element.scrollTop / element.scrollHeight : 0;
    const line = element.scrollTop + element.clientHeight * 0.4;
    let current = 1;
    for (const node of element.querySelectorAll<HTMLElement>('[data-page]')) {
      if (node.offsetTop <= line) {
        current = Number(node.dataset.page);
      }
    }
    onPageChange(current);
  };

  return (
    <div className="flex min-h-0 flex-1">
      {pages !== undefined && showThumbnails && pages.length > 1 && (
        <Thumbnails
          pages={pages}
          rotation={rotation}
          current={page}
          onJump={onJump}
          onFailed={onFailed}
        />
      )}
      <div
        ref={scroller}
        onScroll={track}
        // Focusable so the arrow keys and Page Down scroll the document.
        tabIndex={0}
        aria-label="Document pages"
        className="relative min-h-0 min-w-0 flex-1 overflow-auto bg-surface-sunken outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
      >
        {pages === undefined ? (
          <ViewerLoading />
        ) : (
          <div className="flex w-max min-w-full flex-col gap-4 p-4">
            {pages.map((loaded, index) => {
              const shown = rotatedSize(loaded.size, rotation);
              return (
                <div
                  key={index}
                  data-page={index + 1}
                  role="img"
                  aria-label={`Page ${String(index + 1)} of ${String(pages.length)}`}
                  className="mx-auto shrink-0 overflow-hidden rounded-[4px] bg-surface shadow-card"
                  // Computed from the page and the zoom: no token can hold it.
                  style={{ width: shown.width * scale, height: shown.height * scale }}
                >
                  <PageCanvas
                    page={loaded}
                    scale={scale}
                    rotation={rotation}
                    root={scroller}
                    onFailed={onFailed}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
