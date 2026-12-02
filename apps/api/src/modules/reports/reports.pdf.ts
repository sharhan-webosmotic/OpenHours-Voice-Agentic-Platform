import PDFDocument from 'pdfkit';
import { FIRST_VISIT, FOLLOW_UP, KNOWN_CALLER, NEW_CALLER } from './reports.documents.js';
import type { ReportDocument } from './reports.schemas.js';

/**
 * A report as a PDF (D-029): A4 landscape, the clinic, the report, the period and when it was
 * made at the top, the summary under it, then the table, with its header repeated on every
 * page and "Page n of m" at the foot.
 *
 * Drawn from the SAME document the preview shows, so the two cannot disagree. Built whole in
 * memory and returned as one buffer: nothing streams (D-007), and a report is bounded at
 * REPORT_MAX_ROWS rows, which keeps the file to a few megabytes at most.
 *
 * The built-in Helvetica is used rather than an embedded font, so there is no font file to
 * ship. It covers Latin text, which is what the platform stores names in today.
 */

const MARGIN = 32;
const FONT = 'Helvetica';
const BOLD = 'Helvetica-Bold';
const BODY_SIZE = 7.5;
const CELL_PAD_X = 4;
const CELL_PAD_Y = 3.5;

const INK = '#0f172a';
const MUTED = '#64748b';
const RULE = '#e2e8f0';
const HEADER_FILL = '#0b4f8a';
const STRIPE = '#f8fafc';
const FIRST_VISIT_COLOUR = '#047857';
const FOLLOW_UP_COLOUR = '#1d4ed8';
const NEW_CALLER_COLOUR = '#b45309';

/** The columns whose value is a tag, printed bold in its colour. */
const TAGGED = new Set(['visitType', 'caller']);

/** Each column's width in points, shared out by its relative weight. */
const columnWidths = (document: ReportDocument, total: number): number[] => {
  const weight = document.columns.reduce((sum, column) => sum + column.width, 0);
  return document.columns.map((column) => (column.width / weight) * total);
};

const drawHeading = (pdf: PDFKit.PDFDocument, document: ReportDocument): void => {
  const width = pdf.page.width - MARGIN * 2;

  pdf
    .font(BOLD)
    .fontSize(16)
    .fillColor(INK)
    .text(document.clinicName || 'Clinic', MARGIN, MARGIN, {
      width,
    });
  pdf.font(BOLD).fontSize(12).fillColor(HEADER_FILL).text(document.title, { width });
  pdf.moveDown(0.3);
  pdf
    .font(FONT)
    .fontSize(9)
    .fillColor(MUTED)
    .text(`Period: ${document.rangeLabel}   |   Generated: ${document.generatedAtLabel}`, {
      width,
    });
  pdf.text(`Times are in ${document.timeZone}. ${String(document.rowCount)} rows.`, { width });

  if (document.truncated) {
    pdf
      .fillColor('#b45309')
      .text('This report was cut short: the period holds more rows than one report takes.', {
        width,
      });
  }

  pdf.moveDown(0.6);

  // The summary, as a row of label and value pairs that wraps onto a second line if needed.
  const pairs = document.summary.filter((item) => item.value !== '');
  let x = MARGIN;
  let y = pdf.y;
  for (const item of pairs) {
    const label = `${item.label}: `;
    pdf.font(FONT).fontSize(9);
    const labelWidth = pdf.widthOfString(label);
    pdf.font(BOLD);
    const valueWidth = pdf.widthOfString(item.value);
    const pairWidth = labelWidth + valueWidth + 18;

    if (x + pairWidth > pdf.page.width - MARGIN) {
      x = MARGIN;
      y += 14;
    }
    pdf.font(FONT).fillColor(MUTED).text(label, x, y, { lineBreak: false });
    pdf
      .font(BOLD)
      .fillColor(INK)
      .text(item.value, x + labelWidth, y, { lineBreak: false });
    x += pairWidth;
  }

  pdf.x = MARGIN;
  pdf.y = y + 22;
};

const drawTableHeader = (
  pdf: PDFKit.PDFDocument,
  document: ReportDocument,
  widths: number[],
): void => {
  pdf.font(BOLD).fontSize(BODY_SIZE);
  const height =
    Math.max(
      ...document.columns.map((column, index) =>
        pdf.heightOfString(column.label, { width: (widths[index] ?? 0) - CELL_PAD_X * 2 }),
      ),
    ) +
    CELL_PAD_Y * 2;

  const top = pdf.y;
  pdf.rect(MARGIN, top, pdf.page.width - MARGIN * 2, height).fill(HEADER_FILL);

  let x = MARGIN;
  document.columns.forEach((column, index) => {
    const width = widths[index] ?? 0;
    pdf
      .fillColor('#ffffff')
      .text(column.label, x + CELL_PAD_X, top + CELL_PAD_Y, { width: width - CELL_PAD_X * 2 });
    x += width;
  });

  pdf.y = top + height;
};

const TAG_COLOURS: Readonly<Record<string, string>> = {
  [FIRST_VISIT]: FIRST_VISIT_COLOUR,
  [FOLLOW_UP]: FOLLOW_UP_COLOUR,
  [KNOWN_CALLER]: FOLLOW_UP_COLOUR,
  [NEW_CALLER]: NEW_CALLER_COLOUR,
};

const cellColour = (key: string, value: string): string =>
  (TAGGED.has(key) ? TAG_COLOURS[value] : undefined) ?? INK;

const drawRows = (pdf: PDFKit.PDFDocument, document: ReportDocument, widths: number[]): void => {
  const bottom = pdf.page.height - MARGIN - 16;

  document.rows.forEach((row, rowIndex) => {
    pdf.font(FONT).fontSize(BODY_SIZE);
    const height =
      Math.max(
        ...document.columns.map((column, index) =>
          pdf.heightOfString(row[column.key] ?? '', {
            width: (widths[index] ?? 0) - CELL_PAD_X * 2,
          }),
        ),
      ) +
      CELL_PAD_Y * 2;

    if (pdf.y + height > bottom) {
      pdf.addPage();
      pdf.y = MARGIN;
      drawTableHeader(pdf, document, widths);
    }

    const top = pdf.y;
    if (rowIndex % 2 === 1) {
      pdf.rect(MARGIN, top, pdf.page.width - MARGIN * 2, height).fill(STRIPE);
    }

    let x = MARGIN;
    document.columns.forEach((column, index) => {
      const width = widths[index] ?? 0;
      const value = row[column.key] ?? '';
      const highlighted = TAGGED.has(column.key) && value !== '';
      pdf
        .font(highlighted ? BOLD : FONT)
        .fontSize(BODY_SIZE)
        .fillColor(cellColour(column.key, value))
        .text(value, x + CELL_PAD_X, top + CELL_PAD_Y, { width: width - CELL_PAD_X * 2 });
      x += width;
    });

    pdf
      .moveTo(MARGIN, top + height)
      .lineTo(pdf.page.width - MARGIN, top + height)
      .lineWidth(0.4)
      .strokeColor(RULE)
      .stroke();
    pdf.y = top + height;
  });

  if (document.rows.length === 0) {
    pdf.moveDown(1);
    pdf
      .font(FONT)
      .fontSize(10)
      .fillColor(MUTED)
      .text('Nothing in this period.', MARGIN, pdf.y, { width: pdf.page.width - MARGIN * 2 });
  }
};

const drawFooters = (pdf: PDFKit.PDFDocument, document: ReportDocument): void => {
  const range = pdf.bufferedPageRange();
  for (let index = 0; index < range.count; index += 1) {
    pdf.switchToPage(range.start + index);
    /**
     * The footer sits inside the bottom margin, and text drawn past the margin makes pdfkit
     * start a new page. Lifted for the footer only, then put back: without this every page
     * grew two blank ones behind it.
     */
    const bottomMargin = pdf.page.margins.bottom;
    pdf.page.margins.bottom = 0;
    const y = pdf.page.height - MARGIN;
    pdf
      .font(FONT)
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(`${document.clinicName} · ${document.title} · ${document.rangeLabel}`, MARGIN, y, {
        width: (pdf.page.width - MARGIN * 2) / 2,
        lineBreak: false,
      })
      .text(
        `Confidential: contains patient data.   Page ${String(index + 1)} of ${String(range.count)}`,
        pdf.page.width / 2,
        y,
        { width: (pdf.page.width - MARGIN * 2) / 2, align: 'right', lineBreak: false },
      );
    pdf.page.margins.bottom = bottomMargin;
  }
};

export const renderReportPdf = async (document: ReportDocument): Promise<Buffer> => {
  const pdf = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: MARGIN,
    bufferPages: true,
    info: {
      Title: `${document.title}, ${document.rangeLabel}`,
      Author: document.clinicName,
      Creator: 'ClinicAI',
    },
  });

  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    pdf.on('error', reject);
  });

  const widths = columnWidths(document, pdf.page.width - MARGIN * 2);
  drawHeading(pdf, document);
  drawTableHeader(pdf, document, widths);
  drawRows(pdf, document, widths);
  drawFooters(pdf, document);
  pdf.end();

  return done;
};
