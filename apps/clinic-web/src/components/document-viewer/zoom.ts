/**
 * The document viewer's arithmetic: zoom steps, page numbers and canvas size.
 *
 * Kept apart from the components so each rule is tested on its own, without a PDF.
 */

/** Zoom is relative to "fit": 1 shows the whole width of a page, or the whole of a photo. */
export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;

export const MIN_ZOOM = ZOOM_STEPS[0];
export const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1] ?? 1;

// Steps are compared with a tolerance so a zoom reached by arithmetic still finds its neighbour.
const EPSILON = 1e-6;

export const zoomIn = (zoom: number): number =>
  ZOOM_STEPS.find((step) => step > zoom + EPSILON) ?? zoom;

export const zoomOut = (zoom: number): number =>
  [...ZOOM_STEPS].reverse().find((step) => step < zoom - EPSILON) ?? zoom;

export const zoomLabel = (zoom: number): string => `${String(Math.round(zoom * 100))}%`;

/**
 * The page a typed number means, or undefined when it means none.
 *
 * Out-of-range numbers are pulled to the nearest page rather than refused: someone who types
 * 40 into a 12-page report wants the end of it.
 */
export const pageFromInput = (value: string, pageCount: number): number | undefined => {
  const parsed = Number.parseInt(value.trim(), 10);
  if (Number.isNaN(parsed) || pageCount < 1) {
    return undefined;
  }
  return Math.min(Math.max(parsed, 1), pageCount);
};

/**
 * What 100% means. `width`: the page fills the width, the usual way to read a document.
 * `page`: the whole page is in view, the usual way to look at a photographed sheet.
 */
export type FitMode = 'width' | 'page';

/** The space kept around the pages, in CSS pixels (`p-4`). */
export const VIEW_PADDING = 16;

export type Size = { readonly width: number; readonly height: number };

/**
 * The scale at which a page of `size` fits the `area` at 100%, or undefined before the area
 * has been measured. `maxWidth` stops a page at a readable width on a wide monitor.
 */
export const fitScale = ({
  area,
  size,
  mode,
  maxWidth = Number.POSITIVE_INFINITY,
}: {
  readonly area: Size;
  readonly size: Size;
  readonly mode: FitMode;
  readonly maxWidth?: number;
}): number | undefined => {
  const width = area.width - VIEW_PADDING * 2;
  const height = area.height - VIEW_PADDING * 2;
  if (width <= 0 || size.width <= 0 || size.height <= 0) {
    return undefined;
  }
  const byWidth = Math.min(width, maxWidth) / size.width;
  return mode === 'width' || height <= 0 ? byWidth : Math.min(byWidth, height / size.height);
};

/** A quarter turn clockwise, in degrees. */
export const turnClockwise = (rotation: number): number => (rotation + 90) % 360;

/** The size after a rotation: a quarter turn swaps the sides. */
export const rotatedSize = (size: Size, rotation: number): Size =>
  rotation % 180 === 0 ? size : { width: size.height, height: size.width };

/**
 * Browsers refuse a canvas over about 16.7 million pixels (Safari on iOS fails silently, as a
 * blank page). A page zoomed to 400% on a high-density screen passes that, so the pixel ratio
 * is lowered until it fits: slightly softer at extreme zoom, never blank.
 */
const MAX_CANVAS_PIXELS = 16_777_216;

export const canvasPixelRatio = (
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
): number => {
  const area = cssWidth * cssHeight;
  if (area <= 0) {
    return 1;
  }
  return Math.min(devicePixelRatio, Math.sqrt(MAX_CANVAS_PIXELS / area));
};
