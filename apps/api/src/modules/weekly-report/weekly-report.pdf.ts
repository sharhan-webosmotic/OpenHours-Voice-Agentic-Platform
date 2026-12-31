import PDFDocument from 'pdfkit';
import { BRAND_GRADIENT, COLOURS, SIGN_OFF } from '../../email/branded-email.js';
import { LOGO_ATTACHMENT } from '../../email/logo.js';
import {
  attentionLine,
  CLOSING,
  dayBars,
  dayKey,
  dayLine,
  FOOTNOTE,
  greeting,
  openingOf,
  resultsOf,
  type Result,
  SECTIONS,
  splitsOf,
  summary,
  TITLE,
  WEEK_LABEL,
  weekLabel,
} from './weekly-report.email.js';
import type { WeeklyReport } from './weekly-report.figures.js';

/**
 * The weekly report as a one-page PDF (D-048): the email's own week, opening words, main figure and
 * cards, then the detail the email leaves out: the summary, the week before's numbers, calls to follow
 * up, calls by day, and both totals by source. To save, print or forward. Built whole in memory,
 * returned as one buffer (D-007).
 *
 * The built-in Helvetica has no rupee sign, so money is "Rs 84,000" as on the other report PDFs.
 * Totals only: no patient is named.
 */

const MARGIN = 48;
const FONT = 'Helvetica';
const BOLD = 'Helvetica-Bold';
const HEADER_HEIGHT = 92;
const MAIN_HEIGHT = 96;
const CARD_HEIGHT = 92;
const BAR_HEIGHT = 32;

const plain = (text: string): string => text.replaceAll('₹', 'Rs ');

export const renderReportPdf = async (report: WeeklyReport): Promise<Buffer> => {
  const pdf = new PDFDocument({
    size: 'A4',
    margins: { top: MARGIN, left: MARGIN, right: MARGIN, bottom: 24 },
    info: {
      Title: `${TITLE}, ${weekLabel(report)}`,
      Author: report.clinicName,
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

  const width = pdf.page.width - MARGIN * 2;
  const write = (
    text: string,
    x: number,
    y: number,
    style: {
      readonly size: number;
      readonly bold?: boolean;
      readonly colour?: string;
      readonly width?: number;
      readonly align?: 'left' | 'center' | 'right';
    },
  ): void => {
    pdf
      .font(style.bold === true ? BOLD : FONT)
      .fontSize(style.size)
      .fillColor(style.colour ?? COLOURS.ink)
      .text(plain(text), x, y, {
        width: style.width ?? width,
        align: style.align ?? 'left',
        lineGap: 3,
      });
  };
  const heading = (title: string, line: string, y: number): number => {
    write(title, MARGIN, y, { size: 13, bold: true });
    if (line !== '') {
      write(line, MARGIN, y + 18, { size: 10.5, colour: COLOURS.muted });
    }
    return y + (line === '' ? 24 : 42);
  };

  // The header band, edge to edge.
  const gradient = pdf.linearGradient(0, 0, pdf.page.width, HEADER_HEIGHT);
  for (const [at, colour] of BRAND_GRADIENT) {
    gradient.stop(at, colour);
  }
  pdf.rect(0, 0, pdf.page.width, HEADER_HEIGHT).fill(gradient);
  const onBand = { colour: COLOURS.white };
  pdf.image(LOGO_ATTACHMENT.content, MARGIN, 26, { width: 38 });
  const beside = MARGIN + 50;
  write('ClinicAI', beside, 18, { ...onBand, size: 11, bold: true });
  write(TITLE, beside, 35, { ...onBand, size: 16, bold: true });

  // The week, highlighted in the band as in the email.
  const label = weekLabel(report);
  const labelWidth = pdf.font(BOLD).fontSize(11).widthOfString(label);
  const pill = pdf.page.width - MARGIN - labelWidth - 28;
  pdf.roundedRect(pill, 26, labelWidth + 28, 40, 6).fill(COLOURS.white);
  write(WEEK_LABEL, pill + 14, 32, { size: 8.5, width: labelWidth + 14 });
  write(label, pill + 14, 45, {
    size: 11,
    bold: true,
    colour: COLOURS.brand,
    width: labelWidth + 14,
  });
  // Beside the week, so a long name wraps rather than running under it.
  write(report.clinicName, beside, 58, { ...onBand, size: 10, width: pill - beside - 14 });

  write(greeting(report), MARGIN, HEADER_HEIGHT + 14, { size: 10.5 });
  write(openingOf(report), MARGIN, pdf.y + 5, { size: 14, bold: true });
  write(summary(report), MARGIN, pdf.y + 6, { size: 10 });

  /** A result in its box: whose it is, the number out of the clinic's total, and the change. */
  const box = (
    result: Result,
    x: number,
    top: number,
    size: { readonly width: number; readonly height: number; readonly number: number },
    main: boolean,
  ): void => {
    const left = x + 14;
    const inside = { width: size.width - 28 };
    pdf.roundedRect(x, top, size.width, size.height, 8);
    if (main) {
      pdf.fill(COLOURS.highlight);
    } else {
      pdf.fillAndStroke(COLOURS.white, COLOURS.border);
    }
    write(result.label, left, top + 10, { ...inside, size: 9.5, bold: true });
    write(result.value, left, top + 24, {
      ...inside,
      size: size.number,
      bold: true,
      colour: COLOURS.brand,
    });
    const after = left + pdf.widthOfString(plain(result.value)) + 6;
    // Set lower, so the smaller words sit on the same line as the number.
    const small = size.number * 0.55;
    write(result.outOf, after, top + 24 + (size.number - small) * 0.72, {
      size: small,
      bold: true,
    });
    const barTop = top + 30 + size.number;
    const barHeight = main ? 7 : 5;
    if (result.filled !== null) {
      const filled = (inside.width * result.filled) / 100;
      pdf
        .roundedRect(left, barTop, inside.width, barHeight, barHeight / 2)
        .fill(main ? COLOURS.white : COLOURS.highlight);
      pdf.roundedRect(left, barTop, filled, barHeight, barHeight / 2).fill(COLOURS.accent);
    }
    const quiet = main ? COLOURS.ink : COLOURS.muted;
    const at = barTop + barHeight + 5;
    write(result.context, left, at, { ...inside, size: 9, colour: quiet });
    if (result.direction !== 0) {
      const [tip, base] = result.direction > 0 ? [at + 14, at + 20] : [at + 20, at + 14];
      pdf.polygon([left, base], [left + 7, base], [left + 3.5, tip]).fill(COLOURS.accent);
    }
    write(
      `${result.change}  |  ${result.before}`,
      left + (result.direction === 0 ? 0 : 11),
      at + 13,
      { ...inside, size: 9 },
    );
  };

  let y = pdf.y + 8;
  const [main, ...cards] = resultsOf(report);
  box(main, MARGIN, y, { width, height: MAIN_HEIGHT, number: 26 }, true);
  y += MAIN_HEIGHT + 10;
  const cardWidth = (width - 12) / 2;
  cards.forEach((result, index) => {
    const size = { width: cardWidth, height: CARD_HEIGHT, number: 21 };
    box(result, MARGIN + index * (cardWidth + 12), y, size, false);
  });

  y += CARD_HEIGHT + 10;
  const line = plain(attentionLine(report));
  const lineHeight = pdf
    .font(FONT)
    .fontSize(10)
    .heightOfString(line, { width: width - 24, lineGap: 3 });
  pdf
    .roundedRect(MARGIN, y, width, lineHeight + 32, 8)
    .fillAndStroke(COLOURS.panel, COLOURS.border);
  write(SECTIONS.attention, MARGIN + 12, y + 9, { size: 11.5, bold: true });
  write(line, MARGIN + 12, y + 25, { size: 10, colour: COLOURS.muted, width: width - 24 });

  y = heading(SECTIONS.days, dayLine(report), y + lineHeight + 44);
  if (report.current.callsAnswered > 0) {
    const bars = dayBars(report);
    const column = width / bars.length;
    const floor = y + 14 + BAR_HEIGHT;
    bars.forEach((bar, index) => {
      const x = MARGIN + index * column;
      const barWidth = (column - 18) / 2;
      const height = Math.max(bar.height * BAR_HEIGHT, 1.5);
      const beforeHeight = Math.max(bar.beforeHeight * BAR_HEIGHT, 1.5);
      const centred = { width: column, align: 'center' } as const;
      pdf.rect(x + 8, floor - height, barWidth, height).fill(COLOURS.accent);
      pdf.rect(x + 10 + barWidth, floor - beforeHeight, barWidth, beforeHeight).fill(COLOURS.soft);
      const above = { width: barWidth, align: 'center', size: 9 } as const;
      write(String(bar.count), x + 8, floor - height - 12, { ...above, bold: true });
      write(String(bar.before), x + 10 + barWidth, floor - beforeHeight - 12, {
        ...above,
        colour: COLOURS.muted,
      });
      write(bar.day, x, floor + 6, { ...centred, size: 9.5, colour: COLOURS.muted });
    });
    const [thisWeek, weekBefore] = dayKey(report);
    let keyAt = MARGIN + 8;
    for (const [label, colour] of [
      [thisWeek, COLOURS.accent],
      [weekBefore, COLOURS.soft],
    ] as const) {
      pdf.rect(keyAt, floor + 25, 7, 7).fill(colour);
      write(label, keyAt + 12, floor + 24, { size: 9, colour: COLOURS.muted });
      keyAt += pdf.widthOfString(label) + 28;
    }
    y = floor + 48;
  }

  // The clinic's two totals side by side, each split between the AI receptionist and the desk.
  y = heading(SECTIONS.split, '', y);
  const half = (width - 24) / 2;
  splitsOf(report.current).forEach((split, index) => {
    const left = MARGIN + index * (half + 24);
    write(split.title, left, y, { size: 10.5, colour: COLOURS.muted, width: half });
    write(split.value, left, y, { size: 10.5, bold: true, width: half, align: 'right' });
    let x = left;
    for (const part of split.parts) {
      const length = split.total === 0 ? 0 : (part.count / split.total) * half;
      pdf.rect(x, y + 18, length, 10).fill(part.colour);
      x += length;
    }
    split.parts.forEach((part, row) => {
      const at = y + 37 + row * 17;
      pdf.rect(left, at, 8, 8).fill(part.colour);
      write(part.label, left + 14, at, { size: 10, width: half - 14 });
      write(split.total === 0 ? part.value : `${part.value} (${part.share})`, left, at, {
        size: 10,
        bold: true,
        width: half,
        align: 'right',
      });
    });
  });
  y += 71;

  write(CLOSING, MARGIN, y + 6, { size: 10.5 });
  y = pdf.y + 8;
  write(SIGN_OFF[0], MARGIN, y, { size: 9.5, colour: COLOURS.muted });
  write(SIGN_OFF[1], MARGIN, y + 13, { size: 11, bold: true });
  y += 36;
  pdf
    .moveTo(MARGIN, y)
    .lineTo(MARGIN + width, y)
    .lineWidth(0.75)
    .strokeColor(COLOURS.border);
  pdf.stroke();
  write(FOOTNOTE, MARGIN, y + 8, { size: 8.5, colour: COLOURS.muted });

  pdf.end();
  return done;
};
