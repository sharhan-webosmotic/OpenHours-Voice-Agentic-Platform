import ExcelJS from 'exceljs';
import { OPEN_COLUMN } from './reports.documents.js';
import type { ReportDocument } from './reports.schemas.js';

/**
 * A report as an Excel workbook (D-029), drawn from the SAME document the preview and the PDF
 * show, so the three cannot disagree on a value.
 *
 * ONE VALUE PER COLUMN. The preview and the PDF put related values in one cell, the second
 * under the first (a time under its date, a phone under its name). A spreadsheet is sorted and
 * filtered by column, so here every value gets a column of its own, each with its own heading.
 * The appointments report's doctor headings become a Doctor column for the same reason.
 *
 * NO ACTION COLUMN (2026-12-16, at the clinic's request): the preview's View button and the
 * PDF's link open an appointment in the dashboard, but a spreadsheet is for the data alone.
 *
 * Text cells are written as text, never as formulas: a name that starts with "=" (a caller can
 * say anything) is stored as the characters it is, so the file cannot run anything.
 */

/**
 * The heading of a value that shares a cell on screen, where the cell's own heading names the
 * pair rather than the value ("Gender and age" over the gender and the date of birth).
 */
const SPLIT_LABELS: Readonly<Record<string, string>> = {
  // Patients.
  name: 'Patient',
  contactPhone: 'Contact number',
  email: 'Email',
  sex: 'Gender',
  dateOfBirth: 'Date of birth (age)',
  // Appointments and calls.
  date: 'Date',
  time: 'Time',
  patient: 'Patient',
  phone: 'Phone',
  service: 'Consultation',
  visitType: 'Visit type',
  bookedBy: 'Booked by',
  bookedOn: 'Booked on',
  amount: 'Amount (Rs)',
  paidBy: 'Paid by',
  contact: 'Patient / contact',
  caller: 'Caller',
  direction: 'Direction',
  status: 'Status',
  outcome: 'Outcome',
};

/** The values written as numbers, so the clinic can add them up. */
const COUNTS = new Set(['bookings', 'visits']);
const RUPEES = new Set(['amount']);

const DOCTOR = 'doctor';

/** Column widths in characters, by the share the PDF gives each column. */
const WIDTH_PER_SHARE = 14;
const MIN_WIDTH = 10;

const HEADER_FILL = 'FF0B4F8A';
const HEADER_TEXT = 'FFFFFFFF';
const MUTED_TEXT = 'FF64748B';

export type SheetColumn = {
  readonly key: string;
  readonly label: string;
  readonly width: number;
};

const widthOf = (share: number): number => Math.max(MIN_WIDTH, Math.round(share * WIDTH_PER_SHARE));

/**
 * The spreadsheet's columns: each of the document's columns, and each value it holds under
 * its own, as a column of its own, with the doctor first when the rows are grouped by doctor.
 * The column that opens an appointment is left out.
 */
export const sheetColumns = (document: ReportDocument): readonly SheetColumn[] => {
  const columns: SheetColumn[] =
    document.groups === undefined ? [] : [{ key: DOCTOR, label: 'Doctor', width: widthOf(1.4) }];

  for (const column of document.columns) {
    if (column.key === OPEN_COLUMN) {
      continue;
    }

    if (column.secondary === undefined) {
      columns.push({ key: column.key, label: column.label, width: widthOf(column.width) });
      continue;
    }

    columns.push(
      {
        key: column.key,
        label: SPLIT_LABELS[column.key] ?? column.label,
        width: widthOf(column.width * 0.6),
      },
      {
        key: column.secondary,
        label: SPLIT_LABELS[column.secondary] ?? column.secondary,
        width: widthOf(column.width * 0.6),
      },
    );
  }

  return columns;
};

/** "1,234" as 1234. A value that is not a number stays as it was printed. */
const asCount = (text: string): number | string => {
  const value = Number(text.replaceAll(',', ''));
  return text === '' || Number.isNaN(value) ? text : value;
};

/** "Rs 1,250.50" as 1250.5. Blank for a visit not billed, never a made-up zero. */
const asRupees = (text: string): number | string => {
  const value = Number(text.replace(/^Rs\s*/, '').replaceAll(',', ''));
  return text === '' || Number.isNaN(value) ? text : value;
};

/** Each row's doctor, in the rows' order, from the groups that cover them. */
const doctorsOf = (document: ReportDocument): readonly string[] =>
  (document.groups ?? []).flatMap((group) =>
    Array.from({ length: group.rowCount }, () => group.label),
  );

const cellValue = (
  key: string,
  row: Readonly<Record<string, string>>,
  index: number,
  doctors: readonly string[],
): ExcelJS.CellValue => {
  if (key === DOCTOR) {
    return doctors[index] ?? '';
  }
  const text = row[key] ?? '';
  if (COUNTS.has(key)) {
    return asCount(text);
  }
  return RUPEES.has(key) ? asRupees(text) : text;
};

/** The report's title, clinic, period and when it was made, above the table. */
const writeHeading = (sheet: ExcelJS.Worksheet, document: ReportDocument): void => {
  sheet.getCell(1, 1).value = `${document.title}: ${document.clinicName}`;
  sheet.getCell(1, 1).font = { bold: true, size: 14 };
  const lines = [
    `Period: ${document.rangeLabel}`,
    `Generated: ${document.generatedAtLabel} (${document.timeZone})`,
    ...(document.truncated
      ? [`Only the first ${String(document.rowCount)} rows of this period are included.`]
      : []),
  ];
  lines.forEach((line, index) => {
    const cell = sheet.getCell(index + 2, 1);
    cell.value = line;
    cell.font = { size: 10, color: { argb: MUTED_TEXT } };
  });
};

const writeSummary = (workbook: ExcelJS.Workbook, document: ReportDocument): void => {
  const sheet = workbook.addWorksheet('Summary');
  sheet.columns = [{ width: 34 }, { width: 18 }];
  sheet.getCell(1, 1).value = `${document.title}: ${document.clinicName}`;
  sheet.getCell(1, 1).font = { bold: true, size: 14 };
  sheet.getCell(2, 1).value = `Period: ${document.rangeLabel}`;
  sheet.getCell(2, 1).font = { size: 10, color: { argb: MUTED_TEXT } };
  document.summary.forEach((item, index) => {
    sheet.getCell(index + 4, 1).value = item.label;
    sheet.getCell(index + 4, 2).value = item.value;
  });
};

/**
 * Renders the report. The rows go on the first sheet under a frozen, filterable heading row,
 * and the summary figures on a second.
 */
export const renderReportXlsx = async (document: ReportDocument): Promise<Buffer> => {
  const columns = sheetColumns(document);
  const doctors = doctorsOf(document);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ClinicAI';

  const sheet = workbook.addWorksheet('Report');
  writeHeading(sheet, document);

  const headingRow = document.truncated ? 6 : 5;
  sheet.views = [{ state: 'frozen', ySplit: headingRow }];

  columns.forEach((column, index) => {
    sheet.getColumn(index + 1).width = column.width;
    if (RUPEES.has(column.key)) {
      sheet.getColumn(index + 1).numFmt = '#,##0.00';
    }
    const heading = sheet.getCell(headingRow, index + 1);
    heading.value = column.label;
    heading.font = { bold: true, color: { argb: HEADER_TEXT } };
    heading.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    heading.alignment = { vertical: 'middle', wrapText: true };
  });
  sheet.getRow(headingRow).height = 22;

  document.rows.forEach((row, index) => {
    const written = sheet.getRow(headingRow + 1 + index);
    columns.forEach((column, columnIndex) => {
      written.getCell(columnIndex + 1).value = cellValue(column.key, row, index, doctors);
    });
  });

  if (columns.length > 0) {
    sheet.autoFilter = {
      from: { row: headingRow, column: 1 },
      to: { row: headingRow + Math.max(document.rows.length, 1), column: columns.length },
    };
  }

  writeSummary(workbook, document);

  return Buffer.from(await workbook.xlsx.writeBuffer());
};
