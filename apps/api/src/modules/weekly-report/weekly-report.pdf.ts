import PDFDocument from 'pdfkit';
import { change, headline, meaning, shareLine, weekLabel } from './weekly-report.email.js';
import type { WeeklyReport } from './weekly-report.figures.js';

/**
 * The weekly report as a one-page PDF (D-047): the email's headline, three numbers and who booked
 * the week's appointments, to save, print or forward. Built whole in memory, returned as one
 * buffer (D-007).
 *
 * The built-in Helvetica has no rupee sign and no arrows, so money is "Rs 84,000" as on the
 * other report PDFs, and a change is said in words. Totals only: no patient is named.
 */

const MARGIN = 40;
const FONT = 'Helvetica';
const BOLD = 'Helvetica-Bold';
const BLUE = '#0b5f9e';
const INK = '#0f1f33';
const MUTED = '#5b6b7f';
const GREEN = '#0b7a3e';
const RED = '#b3261e';
const TINT = '#f2f7fc';
const MINT = '#ecf8f1';

const rupees = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const rs = (minor: number): string => `Rs ${rupees.format(Math.round(minor / 100))}`;

/** The email's wording with the rupee sign and arrows spelled for Helvetica. */
const plain = (text: string): string => text.replaceAll('₹', 'Rs ').replace(/^[▲▼]\s*/u, '');
const colourOf = (up: boolean | null): string => (up === false ? RED : up ? GREEN : MUTED);

export const renderReportPdf = async (report: WeeklyReport): Promise<Buffer> => {
  const pdf = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    info: {
      Title: `Weekly report, ${weekLabel(report)}`,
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
  const now = report.current;
  const before = report.previous;

  // The header band.
  pdf.roundedRect(MARGIN, MARGIN, width, 86, 12).fill(BLUE);
  pdf
    .fillColor('#ffffff')
    .font(FONT)
    .fontSize(9)
    .text('WEEKLY REPORT', MARGIN + 20, MARGIN + 16, {
      characterSpacing: 1,
    });
  pdf
    .font(BOLD)
    .fontSize(19)
    .text(report.clinicName, MARGIN + 20, MARGIN + 31, { width: width - 40 });
  pdf
    .font(FONT)
    .fontSize(11)
    .text(weekLabel(report), MARGIN + 20, MARGIN + 58);

  // The headline and what it means.
  let y = MARGIN + 106;
  const top = plain(headline(now));
  const body = plain(meaning(now));
  const boxHeight =
    pdf
      .font(BOLD)
      .fontSize(16)
      .heightOfString(top, { width: width - 40 }) +
    pdf
      .font(FONT)
      .fontSize(12)
      .heightOfString(body, { width: width - 40 }) +
    44;
  pdf.roundedRect(MARGIN, y, width, boxHeight, 12).fill(MINT);
  pdf
    .fillColor(GREEN)
    .font(BOLD)
    .fontSize(16)
    .text(top, MARGIN + 20, y + 18, { width: width - 40 });
  pdf
    .fillColor(INK)
    .font(FONT)
    .fontSize(12)
    .text(body, MARGIN + 20, pdf.y + 8, { width: width - 40, lineGap: 2 });
  y += boxHeight + 18;

  // Three numbers against last week.
  const gap = 10;
  const cardWidth = (width - 2 * gap) / 3;
  const cards = [
    [
      'Calls answered by AI',
      String(now.callsAnswered),
      change(now.callsAnswered, before.callsAnswered),
      TINT,
      INK,
    ],
    [
      'Appointments booked by AI',
      String(now.aiBookings),
      change(now.aiBookings, before.aiBookings),
      TINT,
      INK,
    ],
    [
      'Money from AI bookings',
      rs(now.aiBilledMinor),
      change(now.aiBilledMinor, before.aiBilledMinor, rs, ['more', 'less']),
      MINT,
      GREEN,
    ],
  ] as const;
  cards.forEach(([label, value, note, tint, valueColour], index) => {
    const x = MARGIN + index * (cardWidth + gap);
    pdf.roundedRect(x, y, cardWidth, 84, 10).fill(tint);
    pdf
      .fillColor(MUTED)
      .font(FONT)
      .fontSize(9)
      .text(label, x + 12, y + 12, { width: cardWidth - 24 });
    pdf
      .fillColor(valueColour)
      .font(BOLD)
      .fontSize(20)
      .text(value, x + 12, y + 28, { width: cardWidth - 24 });
    pdf
      .fillColor(colourOf(note.up))
      .font(FONT)
      .fontSize(8.5)
      .text(plain(note.text), x + 12, y + 58, {
        width: cardWidth - 24,
      });
  });
  y += 84 + 26;

  // This week's appointments: who booked them.
  const booked = now.aiBookings + now.deskBookings;
  const aiShare = booked === 0 ? 0 : Math.round((now.aiBookings / booked) * 100);
  pdf
    .fillColor(INK)
    .font(BOLD)
    .fontSize(13)
    .text(`This week's appointments: ${String(booked)}`, MARGIN, y);
  pdf
    .fillColor(MUTED)
    .font(FONT)
    .fontSize(10)
    .text(shareLine(now), MARGIN, pdf.y + 4);
  y = pdf.y + 14;
  const barLeft = MARGIN + 120;
  const barRoom = width - 120 - 80;
  (
    [
      ['Front desk', now.deskBookings, booked === 0 ? 0 : 100 - aiShare, '#9fb3c8'],
      ['AI receptionist', now.aiBookings, aiShare, '#1488c9'],
    ] as const
  ).forEach(([label, count, share, colour]) => {
    pdf
      .fillColor(MUTED)
      .font(FONT)
      .fontSize(10)
      .text(label, MARGIN, y + 2);
    pdf.roundedRect(barLeft, y, Math.max((share / 100) * barRoom, 6), 14, 7).fill(colour);
    pdf
      .fillColor(INK)
      .font(BOLD)
      .fontSize(10)
      .text(`${String(count)} (${String(share)}%)`, MARGIN + width - 76, y + 2, {
        width: 76,
        align: 'right',
      });
    y += 24;
  });
  y += 22;

  pdf
    .fillColor('#7a8899')
    .font(FONT)
    .fontSize(8.5)
    .text(
      'Money from AI bookings is what the visits your AI receptionist booked were billed, once completed. No patient names or phone numbers are included. Sent every Monday at 9:00 AM by ClinicAI.',
      MARGIN,
      y,
      { width, lineGap: 2 },
    );

  pdf.end();
  return done;
};
