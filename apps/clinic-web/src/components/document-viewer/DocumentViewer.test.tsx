import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PDFDocumentLoadingTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { DocumentViewer, documentKind } from './DocumentViewer';
import { openPdf } from './pdf';
import {
  canvasPixelRatio,
  fitScale,
  pageFromInput,
  rotatedSize,
  turnClockwise,
  zoomIn,
  zoomOut,
} from './zoom';

/**
 * pdf.js is replaced at the one module that imports it: jsdom has no canvas to draw on, and
 * what is under test is the viewer around the drawing, not Mozilla's renderer.
 */
vi.mock('./pdf', () => ({ openPdf: vi.fn() }));

const FILE_URL = 'https://storage.test/file?signature=stub';

const fakePage = () => ({
  rotate: 0,
  getViewport: vi.fn(({ scale }: { scale: number; rotation?: number }) => ({
    width: 600 * scale,
    height: 800 * scale,
  })),
  render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
});

const loadingTask = (outcome: Promise<unknown>) => {
  const task = { promise: outcome, destroy: vi.fn(() => Promise.resolve()) };
  // The stand-in has only what the viewer touches, which is all a test of the viewer needs.
  return task as unknown as PDFDocumentLoadingTask;
};

const pdfWithPages = (count: number) => {
  const page = fakePage();
  vi.mocked(openPdf).mockReturnValue(
    loadingTask(Promise.resolve({ numPages: count, getPage: vi.fn(() => Promise.resolve(page)) })),
  );
  return page;
};

const zoomButton = () => screen.getByRole('button', { name: /^Zoom \d+%, reset$/ });

afterEach(() => {
  vi.mocked(openPdf).mockReset();
});

describe('DocumentViewer, a PDF', () => {
  it('opens in a dialog named for the file, loads from the link and draws its pages', async () => {
    const page = pdfWithPages(3);
    render(<DocumentViewer url={FILE_URL} kind="pdf" title="Prescription" onClose={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: 'Prescription' });
    expect(await within(dialog).findByRole('img', { name: 'Page 1 of 3' })).toBeInTheDocument();
    expect(within(dialog).getByRole('img', { name: 'Page 3 of 3' })).toBeInTheDocument();
    expect(openPdf).toHaveBeenCalledWith(FILE_URL);
    await waitFor(() => {
      // Each page once in the document and once as its thumbnail.
      expect(page.render).toHaveBeenCalledTimes(6);
    });
  });

  it('goes to a page from the buttons and from a typed number, kept within the document', async () => {
    pdfWithPages(3);
    render(<DocumentViewer url={FILE_URL} kind="pdf" title="PDF report" onClose={vi.fn()} />);

    const box = await screen.findByRole('textbox', { name: 'Page number, of 3' });
    expect(box).toHaveValue('1');
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(box).toHaveValue('2');

    await userEvent.clear(box);
    await userEvent.type(box, '40{Enter}');
    expect(box).toHaveValue('3');
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();

    await userEvent.clear(box);
    await userEvent.type(box, 'abc{Enter}');
    expect(box).toHaveValue('3');
  });

  it('zooms in and out in steps, resets to fit, and answers + - and 0', async () => {
    pdfWithPages(1);
    render(<DocumentViewer url={FILE_URL} kind="pdf" title="Prescription" onClose={vi.fn()} />);
    await screen.findByRole('img', { name: 'Page 1 of 1' });

    expect(zoomButton()).toHaveTextContent('100%');
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(zoomButton()).toHaveTextContent('125%');
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(zoomButton()).toHaveTextContent('50%');
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();

    await userEvent.click(zoomButton());
    expect(zoomButton()).toHaveTextContent('100%');

    const pages = screen.getByLabelText('Document pages');
    fireEvent.keyDown(pages, { key: '+' });
    fireEvent.keyDown(pages, { key: '+' });
    expect(zoomButton()).toHaveTextContent('150%');
    fireEvent.keyDown(pages, { key: '-' });
    expect(zoomButton()).toHaveTextContent('125%');
    fireEvent.keyDown(pages, { key: '0' });
    expect(zoomButton()).toHaveTextContent('100%');
  });

  it('offers the new tab when the file cannot be loaded here', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    vi.mocked(openPdf).mockReturnValue(loadingTask(Promise.reject(new Error('CORS refused'))));
    render(<DocumentViewer url={FILE_URL} kind="pdf" title="Prescription" onClose={vi.fn()} />);

    expect(await screen.findByText(/could not be shown here/)).toBeInTheDocument();
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Open in a new tab' }));
    expect(open).toHaveBeenCalledWith(FILE_URL, '_blank', 'noopener,noreferrer');
    open.mockRestore();
  });

  it('closes on Escape and from the close button', async () => {
    pdfWithPages(1);
    const onClose = vi.fn();
    render(<DocumentViewer url={FILE_URL} kind="pdf" title="Prescription" onClose={onClose} />);
    await screen.findByRole('img', { name: 'Page 1 of 1' });

    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('DocumentViewer, page tools', () => {
  it('lists a thumbnail per page, marks the one in view, and goes to the one clicked', async () => {
    pdfWithPages(3);
    render(<DocumentViewer url={FILE_URL} kind="pdf" title="PDF report" onClose={vi.fn()} />);

    const strip = await screen.findByRole('navigation', { name: 'Page thumbnails' });
    expect(within(strip).getAllByRole('button')).toHaveLength(3);
    expect(within(strip).getByRole('button', { name: 'Go to page 1' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await userEvent.click(within(strip).getByRole('button', { name: 'Go to page 3' }));
    expect(screen.getByRole('textbox', { name: 'Page number, of 3' })).toHaveValue('3');
    expect(within(strip).getByRole('button', { name: 'Go to page 3' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Page thumbnails' }));
    expect(screen.queryByRole('navigation', { name: 'Page thumbnails' })).not.toBeInTheDocument();
  });

  it('shows no thumbnails for a one-page PDF', async () => {
    pdfWithPages(1);
    render(<DocumentViewer url={FILE_URL} kind="pdf" title="Prescription" onClose={vi.fn()} />);

    await screen.findByRole('img', { name: 'Page 1 of 1' });
    expect(screen.queryByRole('navigation', { name: 'Page thumbnails' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Page thumbnails' })).not.toBeInTheDocument();
  });

  it('offers rotation but no fit choice: a PDF always fits its width', async () => {
    pdfWithPages(1);
    render(<DocumentViewer url={FILE_URL} kind="pdf" title="Prescription" onClose={vi.fn()} />);
    await screen.findByRole('img', { name: 'Page 1 of 1' });

    expect(screen.getByRole('button', { name: 'Rotate clockwise' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Fit/ })).not.toBeInTheDocument();
  });

  it('rotates the pages a quarter turn at a time, from the button and from r', async () => {
    const page = pdfWithPages(1);
    render(<DocumentViewer url={FILE_URL} kind="pdf" title="Prescription" onClose={vi.fn()} />);
    const drawn = await screen.findByRole('img', { name: 'Page 1 of 1' });

    await userEvent.click(screen.getByRole('button', { name: 'Rotate clockwise' }));
    // A quarter turn swaps the sides of the page box.
    expect(drawn).toHaveStyle({ width: '800px', height: '600px' });
    await waitFor(() => {
      const rotations = page.getViewport.mock.calls.map(([options]) => options.rotation);
      expect(rotations).toContain(90);
    });

    fireEvent.keyDown(screen.getByLabelText('Document pages'), { key: 'r' });
    expect(drawn).toHaveStyle({ width: '600px', height: '800px' });
  });
});

describe('DocumentViewer, a photo', () => {
  it('shows the photo with zoom and no page controls, and never asks pdf.js', () => {
    render(<DocumentViewer url={FILE_URL} kind="image" title="Photo report" onClose={vi.fn()} />);

    expect(screen.getByRole('img', { name: 'Photo report' })).toHaveAttribute('src', FILE_URL);
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /Page number/ })).not.toBeInTheDocument();
    expect(openPdf).not.toHaveBeenCalled();
  });

  it('offers the new tab when the photo will not load', async () => {
    render(<DocumentViewer url={FILE_URL} kind="image" title="Photo report" onClose={vi.fn()} />);

    fireEvent.error(screen.getByRole('img', { name: 'Photo report' }));
    expect(await screen.findByRole('button', { name: 'Open in a new tab' })).toBeInTheDocument();
  });
});

describe('document viewer arithmetic', () => {
  it('treats only a stored PDF type as a PDF', () => {
    expect(documentKind('application/pdf')).toBe('pdf');
    expect(documentKind('image/jpeg')).toBe('image');
    expect(documentKind(null)).toBe('image');
  });

  it('steps zoom between its limits, and holds at them', () => {
    expect(zoomIn(1)).toBe(1.25);
    expect(zoomOut(1)).toBe(0.75);
    expect(zoomIn(4)).toBe(4);
    expect(zoomOut(0.5)).toBe(0.5);
    expect(zoomIn(1.1)).toBe(1.25);
  });

  it('reads a typed page number, pulled into the document', () => {
    expect(pageFromInput(' 2 ', 5)).toBe(2);
    expect(pageFromInput('0', 5)).toBe(1);
    expect(pageFromInput('99', 5)).toBe(5);
    expect(pageFromInput('', 5)).toBeUndefined();
    expect(pageFromInput('two', 5)).toBeUndefined();
  });

  it('fits a page to the width, or whole into the view, and waits for a measured area', () => {
    const area = { width: 632, height: 432 };
    const size = { width: 600, height: 800 };
    expect(fitScale({ area, size, mode: 'width' })).toBe(1);
    expect(fitScale({ area, size, mode: 'page' })).toBe(0.5);
    expect(fitScale({ area, size, mode: 'width', maxWidth: 300 })).toBe(0.5);
    expect(fitScale({ area: { width: 0, height: 0 }, size, mode: 'width' })).toBeUndefined();
  });

  it('turns a quarter at a time and swaps the sides when on its side', () => {
    expect(turnClockwise(0)).toBe(90);
    expect(turnClockwise(270)).toBe(0);
    expect(rotatedSize({ width: 6, height: 8 }, 90)).toEqual({ width: 8, height: 6 });
    expect(rotatedSize({ width: 6, height: 8 }, 180)).toEqual({ width: 6, height: 8 });
  });

  it('lowers the pixel ratio so a canvas never passes the browser limit', () => {
    expect(canvasPixelRatio(800, 1000, 2)).toBe(2);
    const ratio = canvasPixelRatio(4000, 5000, 3);
    expect(4000 * 5000 * ratio * ratio).toBeLessThanOrEqual(16_777_216 + 1);
    expect(canvasPixelRatio(0, 0, 2)).toBe(1);
  });
});
