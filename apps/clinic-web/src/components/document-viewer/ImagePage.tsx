import { useRef, useState } from 'react';
import { cn } from '../ui/cn';
import { useElementSize } from './useElementSize';
import { ViewerLoading } from './ViewerLoading';
import { fitScale, rotatedSize, type FitMode, type Size } from './zoom';

/**
 * A photo, zoomable, rotatable and scrollable.
 *
 * "Whole page" shows the whole photo, never enlarged past its own size: a phone photo of a
 * prescription is several times larger than the screen, and the first thing wanted is the
 * whole sheet. "Fit width" fills the width, for reading the writing. Loaded as a plain image,
 * so unlike a PDF it needs nothing from the bucket's CORS rule.
 *
 * Rotation turns the image inside a box sized to the turned photo, so the scrollbars match
 * what is seen rather than the photo as it was taken.
 */
export const ImagePage = ({
  url,
  title,
  zoom,
  fitMode,
  rotation,
  onFailed,
}: {
  readonly url: string;
  readonly title: string;
  readonly zoom: number;
  readonly fitMode: FitMode;
  readonly rotation: number;
  readonly onFailed: (failed: true) => void;
}) => {
  const scroller = useRef<HTMLDivElement>(null);
  const area = useElementSize(scroller);
  const [natural, setNatural] = useState<Size>();

  const fit =
    natural === undefined
      ? undefined
      : fitScale({ area, size: rotatedSize(natural, rotation), mode: fitMode });
  const scale =
    fit === undefined ? undefined : (fitMode === 'page' ? Math.min(1, fit) : fit) * zoom;
  const box =
    natural === undefined || scale === undefined ? undefined : rotatedSize(natural, rotation);

  return (
    <div
      ref={scroller}
      // Focusable so the arrow keys scroll a zoomed photo.
      tabIndex={0}
      aria-label="Document pages"
      className="relative min-h-0 flex-1 overflow-auto bg-surface-sunken outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
    >
      {box === undefined && (
        <div className="absolute inset-0">
          <ViewerLoading />
        </div>
      )}
      <div className="flex min-h-full w-max min-w-full items-center justify-center p-4">
        <div
          className={cn('relative shrink-0', box === undefined && 'invisible')}
          // Computed from the photo, the panel, the zoom and the rotation: no token can hold it.
          style={
            box === undefined || scale === undefined
              ? undefined
              : { width: box.width * scale, height: box.height * scale }
          }
        >
          <img
            src={url}
            alt={title}
            referrerPolicy="no-referrer"
            draggable={false}
            onLoad={(event) => {
              setNatural({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              });
            }}
            onError={() => {
              onFailed(true);
            }}
            className="absolute top-1/2 left-1/2 block max-w-none rounded-[4px] bg-surface shadow-card"
            style={
              natural === undefined || scale === undefined
                ? undefined
                : {
                    width: natural.width * scale,
                    height: natural.height * scale,
                    transform: `translate(-50%, -50%) rotate(${String(rotation)}deg)`,
                  }
            }
          />
        </div>
      </div>
    </div>
  );
};
