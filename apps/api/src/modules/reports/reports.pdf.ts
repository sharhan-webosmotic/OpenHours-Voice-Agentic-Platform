import PDFDocument from 'pdfkit';
import { groupReportSummary, type ReportKpiCard, type ReportKpiTone } from '@clinicai/shared';
import {
  FIRST_VISIT,
  FOLLOW_UP,
  KNOWN_CALLER,
  NEW_CALLER,
  OPEN_COLUMN,
} from './reports.documents.js';
import type { ReportDocument } from './reports.schemas.js';

/**
 * A report as a PDF (D-029): A4 landscape, the clinic, the report, the period and when it was
 * made at the top, the summary cards under it, then the table, with its header repeated on every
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
const LINK_COLOUR = HEADER_FILL;

/** The summary dots, in the colours the dashboard gives each status. */
const TONE_COLOURS: Readonly<Record<ReportKpiTone, string>> = {
  success: '#047857',
  warning: '#b45309',
  danger: '#b91c1c',
};

/** The columns whose value is a tag, printed bold in its colour. */
const TAGGED = new Set(['visitType', 'caller']);

/**
 * The dashboard address that opens one appointment: `<dashboard>/appointments?open=<id>`, the
 * link the dashboard's own search uses. The id is the only thing in it, never a name or a
 * number, and the dashboard asks whoever opens it to sign in and answers another clinic's id
 * as not found.
 */
export const appointmentLink = (dashboardUrl: string, appointmentId: string): string => {
  const url = new URL(
    'appointments',
    dashboardUrl.endsWith('/') ? dashboardUrl : `${dashboardUrl}/`,
  );
  url.searchParams.set('open', appointmentId);
  return url.toString();
};

/** Builds a row's link from its id, or none when the report has no ids. */
export type RowLink = (rowId: string) => string;

/** Each column's width in points, shared out by its relative weight. */
const columnWidths = (document: ReportDocument, total: number): number[] => {
  const weight = document.columns.reduce((sum, column) => sum + column.width, 0);
  return document.columns.map((column) => (column.width / weight) * total);
};

const KPI_GAP = 10;
const KPI_PAD = 10;
const KPI_ROW = 13;
/** The card's heading and the space under it. */
const KPI_HEADING = 16;
/** The headline figure and its label, which sit to the left of the rows. */
const KPI_HEADLINE_HEIGHT = 32;

/**
 * The summary as the preview's cards: one per group from the shared table, a third of the
 * page each (half when there are two). The headline figure sits beside the figures that break
 * it down, as on the screen, so the cards stay short and the table starts high on the page.
 */
const drawKpis = (pdf: PDFKit.PDFDocument, document: ReportDocument): void => {
  const cards = groupReportSummary(document.type, document.summary);
  const perRow = cards.length === 2 ? 2 : 3;
  const width = (pdf.page.width - MARGIN * 2 - KPI_GAP * (perRow - 1)) / perRow;
  let top = pdf.y;

  for (let start = 0; start < cards.length; start += perRow) {
    const row = cards.slice(start, start + perRow);
    const body = Math.max(KPI_HEADLINE_HEIGHT, ...row.map((card) => card.items.length * KPI_ROW));
    const height = KPI_PAD * 2 + KPI_HEADING + body;
    row.forEach((card, index) => {
      drawKpiCard(pdf, card, MARGIN + index * (width + KPI_GAP), top, width, height);
    });
    top += height + KPI_GAP;
  }

  pdf.x = MARGIN;
  pdf.y = top + 6;
};

const drawKpiCard = (
  pdf: PDFKit.PDFDocument,
  card: ReportKpiCard,
  left: number,
  top: number,
  width: number,
  height: number,
): void => {
  const inner = width - KPI_PAD * 2;
  const x = left + KPI_PAD;
  const bodyTop = top + KPI_PAD + KPI_HEADING;
  const bodyHeight = height - KPI_PAD * 2 - KPI_HEADING;
  pdf.roundedRect(left, top, width, height, 6).lineWidth(0.6).fillAndStroke(STRIPE, RULE);

  pdf
    .font(BOLD)
    .fontSize(7.5)
    .fillColor(MUTED)
    .text(card.heading.toUpperCase(), x, top + KPI_PAD, { width: inner, lineBreak: false });

  // The headline takes only the width it needs, as on the screen, leaving the rest to the rows.
  const headlineWidth =
    card.headline === undefined
      ? 0
      : Math.max(
          pdf.font(BOLD).fontSize(16).widthOfString(card.headline.value),
          pdf.font(FONT).fontSize(7.5).widthOfString(card.headline.label),
        );
  // Centred in the body, which every card in the row shares, so the numbers line up.
  const headlineTop = bodyTop + (bodyHeight - KPI_HEADLINE_HEIGHT) / 2;
  if (card.headline !== undefined) {
    pdf
      .font(BOLD)
      .fontSize(16)
      .fillColor(INK)
      .text(card.headline.value, x, headlineTop, {
        width: headlineWidth + 1,
        lineBreak: false,
      });
    pdf
      .font(FONT)
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(card.headline.label, x, headlineTop + 21, {
        width: headlineWidth + 1,
        lineBreak: false,
      });
  }

  if (card.items.length === 0) {
    return;
  }
  const rule = card.headline === undefined ? x - 10 : x + headlineWidth + 10;
  const rowsX = rule + 10;
  const rowsWidth = x + inner - rowsX;
  if (card.headline !== undefined) {
    pdf
      .moveTo(rule, bodyTop)
      .lineTo(rule, bodyTop + bodyHeight)
      .lineWidth(0.4)
      .strokeColor(RULE)
      .stroke();
  }

  // From the top, so each card's first row lines up with its neighbours' however many it has.
  let y = bodyTop + 2;
  for (const item of card.items) {
    // The dot sits beside its label, never in place of it, as on the screen.
    const labelX = item.tone === undefined ? rowsX : rowsX + 8;
    if (item.tone !== undefined) {
      pdf.circle(rowsX + 2.5, y + 3.5, 2.5).fill(TONE_COLOURS[item.tone]);
    }
    const valueWidth = pdf.font(BOLD).fontSize(8.5).widthOfString(item.value);
    pdf
      .fillColor(INK)
      .text(item.value, rowsX, y, { width: rowsWidth, align: 'right', lineBreak: false });
    pdf
      .font(FONT)
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(item.label, labelX, y, {
        width: rowsX + rowsWidth - valueWidth - 6 - labelX,
        lineBreak: false,
      });
    y += KPI_ROW;
  }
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

  drawKpis(pdf, document);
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

const SECONDARY_SIZE = 7;
const SECONDARY_GAP = 1;
const GROUP_SIZE = 8.5;
const GROUP_PAD_Y = 5;

/** A cell's height: its value, and the second value under it when the column has one. */
const cellHeight = (
  pdf: PDFKit.PDFDocument,
  column: ReportDocument['columns'][number],
  row: Readonly<Record<string, string>>,
  width: number,
): number => {
  const value = row[column.key] ?? '';
  const second = column.secondary === undefined ? '' : (row[column.secondary] ?? '');
  const primary = pdf.font(FONT).fontSize(BODY_SIZE).heightOfString(value, { width });
  if (second === '') {
    return primary;
  }
  // Drawn at the top of the cell when the first value is blank, as drawRows does.
  const above = value === '' ? 0 : primary + SECONDARY_GAP;
  return above + pdf.font(FONT).fontSize(SECONDARY_SIZE).heightOfString(second, { width });
};

/** Which group each row is in, by index, or nothing for a report with no groups. */
const groupOfRows = (document: ReportDocument): readonly (number | undefined)[] =>
  (document.groups ?? []).flatMap((group, index) =>
    Array.from({ length: group.rowCount }, () => index),
  );

const groupBandHeight = (pdf: PDFKit.PDFDocument): number =>
  pdf.font(BOLD).fontSize(GROUP_SIZE).currentLineHeight() + GROUP_PAD_Y * 2;

/** A group's heading across the table: the doctor, and how many appointments are theirs. */
const drawGroupBand = (
  pdf: PDFKit.PDFDocument,
  group: NonNullable<ReportDocument['groups']>[number],
  continued: boolean,
): void => {
  const top = pdf.y;
  const height = groupBandHeight(pdf);
  const width = pdf.page.width - MARGIN * 2;
  pdf.rect(MARGIN, top, width, height).fill('#e8f0f8');
  pdf
    .font(BOLD)
    .fontSize(GROUP_SIZE)
    .fillColor(HEADER_FILL)
    .text(group.label, MARGIN + CELL_PAD_X, top + GROUP_PAD_Y, {
      width: width - CELL_PAD_X * 2,
      continued: true,
      lineBreak: false,
    })
    .font(FONT)
    .fillColor(MUTED)
    .text(`   ${group.detail}${continued ? ', continued' : ''}`, { lineBreak: false });
  pdf.y = top + height;
};

const drawRows = (
  pdf: PDFKit.PDFDocument,
  document: ReportDocument,
  widths: number[],
  rowLink: RowLink | undefined,
): void => {
  const bottom = pdf.page.height - MARGIN - 16;
  const groupOf = groupOfRows(document);
  let stripe = 0;

  document.rows.forEach((row, rowIndex) => {
    const height =
      Math.max(
        ...document.columns.map((column, index) =>
          cellHeight(pdf, column, row, (widths[index] ?? 0) - CELL_PAD_X * 2),
        ),
      ) +
      CELL_PAD_Y * 2;

    const groupIndex = groupOf[rowIndex];
    const group = groupIndex === undefined ? undefined : document.groups?.[groupIndex];
    const startsGroup = group !== undefined && groupOf[rowIndex - 1] !== groupIndex;
    // A group's heading is never left alone at the foot of a page, apart from its first row.
    const needed = height + (startsGroup ? groupBandHeight(pdf) : 0);

    if (pdf.y + needed > bottom) {
      pdf.addPage();
      pdf.y = MARGIN;
      drawTableHeader(pdf, document, widths);
      if (group !== undefined && !startsGroup) {
        drawGroupBand(pdf, group, true);
      }
    }

    if (startsGroup) {
      drawGroupBand(pdf, group, false);
      stripe = 0;
    }

    const top = pdf.y;
    if (stripe % 2 === 1) {
      pdf.rect(MARGIN, top, pdf.page.width - MARGIN * 2, height).fill(STRIPE);
    }
    stripe += 1;

    const rowId = document.rowIds?.[rowIndex];
    const link = rowId === undefined || rowLink === undefined ? undefined : rowLink(rowId);

    let x = MARGIN;
    document.columns.forEach((column, index) => {
      const width = widths[index] ?? 0;
      const inner = width - CELL_PAD_X * 2;
      const value = row[column.key] ?? '';
      const linked = column.key === OPEN_COLUMN && link !== undefined;
      const highlighted = (TAGGED.has(column.key) && value !== '') || linked;
      pdf
        .font(highlighted ? BOLD : FONT)
        .fontSize(BODY_SIZE)
        .fillColor(linked ? LINK_COLOUR : cellColour(column.key, value))
        .text(value, x + CELL_PAD_X, top + CELL_PAD_Y, { width: inner, underline: linked });

      const second = column.secondary === undefined ? '' : (row[column.secondary] ?? '');
      if (column.secondary !== undefined && second !== '') {
        const below =
          value === '' ? 0 : pdf.heightOfString(value, { width: inner }) + SECONDARY_GAP;
        const tagged = TAGGED.has(column.secondary);
        pdf
          .font(tagged ? BOLD : FONT)
          .fontSize(SECONDARY_SIZE)
          .fillColor(tagged ? cellColour(column.secondary, second) : MUTED)
          .text(second, x + CELL_PAD_X, top + CELL_PAD_Y + below, { width: inner });
      }

      if (linked) {
        // The whole cell is the link, not only the word, so it is easy to hit.
        pdf.link(x, top, width, height, link);
      }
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

/**
 * `rowLink` turns a row's id into the address its Open cell links to. Without it, or for a
 * report with no ids, the cells are printed and nothing is linked.
 */
export const renderReportPdf = async (
  document: ReportDocument,
  rowLink?: RowLink,
): Promise<Buffer> => {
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
  drawRows(pdf, document, widths, rowLink);
  drawFooters(pdf, document);
  pdf.end();

  return done;
};
