import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, Minus, PanelLeft, Plus, RotateCw } from 'lucide-react';
import { cn } from '../ui/cn';
import { MAX_ZOOM, MIN_ZOOM, pageFromInput, zoomIn, zoomLabel, zoomOut } from './zoom';

/**
 * The viewer's controls, in the dialog's header row beside the title.
 *
 * Grouped into pills (pages, zoom, rotate) on the muted surface, as the dashboard's segmented
 * controls are, with the accent marking what is switched on. 40px targets below 768px, as
 * every control there is, and 32px inside a pill from md up.
 */

const Group = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <div
    role="group"
    aria-label={label}
    className="flex items-center gap-0.5 rounded-full border border-border-chrome bg-surface-muted p-0.5"
  >
    {children}
  </div>
);

const IconButton = ({
  label,
  disabled = false,
  pressed,
  onClick,
  children,
}: {
  readonly label: string;
  readonly disabled?: boolean;
  /** Set for a switch, which then shows and announces whether it is on. */
  readonly pressed?: boolean | undefined;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) => (
  <button
    type="button"
    aria-label={label}
    aria-pressed={pressed}
    title={label}
    disabled={disabled}
    onClick={onClick}
    className={cn(
      'grid size-10 shrink-0 place-items-center rounded-full text-muted outline-none hover:bg-surface hover:text-default focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-40 md:size-8',
      pressed === true && 'bg-surface text-accent shadow-control hover:text-accent',
    )}
  >
    {children}
  </button>
);

/**
 * The page number box: shows the page in view, and takes a number to go to.
 *
 * What is typed is held as a draft until Enter or leaving the box, so the page in view
 * scrolling past does not overwrite a number half typed.
 */
const PageField = ({
  page,
  pageCount,
  onPage,
}: {
  readonly page: number;
  readonly pageCount: number;
  readonly onPage: (page: number) => void;
}) => {
  const [draft, setDraft] = useState<string>();

  const commit = (): void => {
    if (draft === undefined) {
      return;
    }
    const target = pageFromInput(draft, pageCount);
    if (target !== undefined) {
      onPage(target);
    }
    setDraft(undefined);
  };

  return (
    <span className="flex items-center gap-1.5 pr-2.5 pl-1 text-muted text-xs">
      <input
        type="text"
        inputMode="numeric"
        aria-label={`Page number, of ${String(pageCount)}`}
        value={draft ?? String(page)}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onFocus={(event) => {
          event.target.select();
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          }
        }}
        className="h-8 w-10 rounded-full border border-border-chrome bg-surface text-center font-semibold text-default text-xs tabular-nums outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/30 md:h-7"
      />
      <span aria-hidden="true" className="whitespace-nowrap tabular-nums">
        of {pageCount}
      </span>
    </span>
  );
};

export type ViewerToolbarProps = {
  readonly zoom: number;
  readonly onZoom: (zoom: number) => void;
  readonly onRotate: () => void;
  readonly page: number;
  /** Undefined for a photo, or for a PDF still loading: the page controls are not shown. */
  readonly pageCount: number | undefined;
  readonly onPage: (page: number) => void;
  /** Undefined when there is nothing to show thumbnails of: a photo, or a one-page PDF. */
  readonly thumbnails: boolean | undefined;
  readonly onThumbnails: (shown: boolean) => void;
};

export const ViewerToolbar = ({
  zoom,
  onZoom,
  onRotate,
  page,
  pageCount,
  onPage,
  thumbnails,
  onThumbnails,
}: ViewerToolbarProps) => (
  <div
    role="toolbar"
    aria-label="Document controls"
    className="flex flex-wrap items-center justify-end gap-2"
  >
    {pageCount !== undefined && (
      <Group label="Pages">
        {thumbnails !== undefined && (
          <span className="hidden md:contents">
            <IconButton
              label="Page thumbnails"
              pressed={thumbnails}
              onClick={() => {
                onThumbnails(!thumbnails);
              }}
            >
              <PanelLeft size={15} aria-hidden="true" />
            </IconButton>
          </span>
        )}
        <IconButton
          label="Previous page"
          disabled={page <= 1}
          onClick={() => {
            onPage(page - 1);
          }}
        >
          <ChevronUp size={15} aria-hidden="true" />
        </IconButton>
        <IconButton
          label="Next page"
          disabled={page >= pageCount}
          onClick={() => {
            onPage(page + 1);
          }}
        >
          <ChevronDown size={15} aria-hidden="true" />
        </IconButton>
        <PageField page={page} pageCount={pageCount} onPage={onPage} />
      </Group>
    )}

    <Group label="Zoom">
      <IconButton
        label="Zoom out"
        disabled={zoom <= MIN_ZOOM}
        onClick={() => {
          onZoom(zoomOut(zoom));
        }}
      >
        <Minus size={15} aria-hidden="true" />
      </IconButton>
      <button
        type="button"
        aria-label={`Zoom ${zoomLabel(zoom)}, reset`}
        title="Reset zoom"
        onClick={() => {
          onZoom(1);
        }}
        className="h-10 min-w-13 rounded-full px-1.5 font-semibold text-default text-xs tabular-nums outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-accent md:h-8"
      >
        {zoomLabel(zoom)}
      </button>
      <IconButton
        label="Zoom in"
        disabled={zoom >= MAX_ZOOM}
        onClick={() => {
          onZoom(zoomIn(zoom));
        }}
      >
        <Plus size={15} aria-hidden="true" />
      </IconButton>
    </Group>

    <Group label="View">
      <IconButton label="Rotate clockwise" onClick={onRotate}>
        <RotateCw size={15} aria-hidden="true" />
      </IconButton>
    </Group>
  </div>
);
