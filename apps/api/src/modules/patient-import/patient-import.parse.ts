import ExcelJS from 'exceljs';
import {
  PATIENT_IMPORT_COLUMNS,
  PATIENT_IMPORT_MAX_ROWS,
  isClinicDay,
  patientSchema,
  type PatientImportField,
  type PatientInput,
} from '@clinicai/shared';
import { ValidationError } from '../../common/errors.js';

/**
 * Reading a patient spreadsheet (D-030). Pure apart from exceljs: bytes in, rows out, each row
 * either a valid `PatientInput` or the fields that are wrong with it.
 *
 * NO VALUE EVER LEAVES THIS FILE IN AN ERROR. A problem names the row number and the column,
 * never what was in the cell, because the cell is a patient's name or number (rule 4).
 */

export type ParsedRow =
  | { readonly row: number; readonly ok: true; readonly input: PatientInput }
  | {
      readonly row: number;
      readonly ok: false;
      readonly errors: readonly { readonly field: string; readonly message: string }[];
    };

/** A trailing `*` is the template's mark for a required column, not part of the heading. */
const normaliseHeader = (value: string): string =>
  value
    .trim()
    .replace(/\s*\*+$/, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');

/**
 * How far down the heading row is looked for. The template puts its guidance above the
 * headings, and a file in the older layout has them in row 1; both are well inside this.
 */
export const HEADING_SEARCH_ROWS = 20;

/** Which patient field a heading names, matched without regard to case or spacing. */
const fieldForHeader = (heading: string): PatientImportField | undefined => {
  const wanted = normaliseHeader(heading);
  return PATIENT_IMPORT_COLUMNS.find(
    (column) =>
      normaliseHeader(column.header) === wanted ||
      column.aliases.some((alias) => normaliseHeader(alias) === wanted),
  )?.field;
};

const isoDay = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * A cell as text. Excel hands back far more than strings: numbers (a phone typed without a
 * plus), dates, hyperlinks (an email Excel turned into a link), rich text and formulas.
 */
const cellText = (value: ExcelJS.CellValue): string => {
  if (value === null || value === undefined) {
    return '';
  }
  if (value instanceof Date) {
    return isoDay(value);
  }
  if (typeof value === 'number') {
    // Whole numbers without a decimal point or an exponent: 9876543210, not 9.87e9.
    return Number.isInteger(value) ? value.toFixed(0) : String(value);
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }
  if ('richText' in value) {
    return value.richText.map((part) => part.text).join('');
  }
  if ('text' in value && typeof value.text === 'string') {
    return value.text;
  }
  if ('result' in value) {
    return cellText(value.result);
  }
  return '';
};

/** "14/05/1990" and "14-05-1990" (day first, as India writes it) and "1990-05-14". */
const dayOf = (text: string): string => {
  const trimmed = text.trim();
  if (trimmed === '' || isClinicDay(trimmed)) {
    return trimmed;
  }
  const dayFirst = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(trimmed);
  if (dayFirst !== null) {
    const [, day = '', month = '', year = ''] = dayFirst;
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  // Left as typed, so the schema refuses it with its own message.
  return trimmed;
};

/** "F", "female", "Male" and so on, as the form's two values. Anything else is refused. */
const sexOf = (text: string): string => {
  const value = text.trim().toLowerCase();
  if (value === '') {
    return '';
  }
  if (value === 'f' || value === 'female') {
    return 'FEMALE';
  }
  if (value === 'm' || value === 'male') {
    return 'MALE';
  }
  return text.trim();
};

/**
 * The form's messages, reworded for a spreadsheet where the form's own wording would mislead:
 * the form's date field always sends `yyyy-MM-dd`, but a person filling in Excel types a date
 * however they like, and the sex column takes words rather than the form's two buttons.
 */
const SPREADSHEET_MESSAGES: Readonly<Record<string, string>> = {
  dateOfBirth: 'must be a real date in the past, such as 14/05/1990 or 1990-05-14',
  sex: 'must be Female or Male (F or M), or left blank',
};

/** One row's cells, by field, through the same schema the Add Patient form uses. */
export const parseRow = (
  row: number,
  cells: Readonly<Partial<Record<PatientImportField, string>>>,
): ParsedRow => {
  const candidate = {
    fullName: cells.fullName ?? '',
    phone: cells.phone ?? '',
    contactPhone: cells.contactPhone ?? '',
    dateOfBirth: dayOf(cells.dateOfBirth ?? ''),
    sex: sexOf(cells.sex ?? ''),
    email: cells.email ?? '',
    notes: cells.notes ?? '',
  };

  const parsed = patientSchema.safeParse(candidate);
  if (parsed.success) {
    return { row, ok: true, input: parsed.data };
  }

  return {
    row,
    ok: false,
    errors: parsed.error.issues.map((issue) => {
      const field = String(issue.path[0] ?? 'row');
      return { field, message: SPREADSHEET_MESSAGES[field] ?? issue.message };
    }),
  };
};

const refuse = (internal: string, detail: string): never => {
  throw new ValidationError(internal, detail, [{ field: 'body', message: detail }]);
};

/** Which column holds which field, by the headings in one row. The first of a repeat wins. */
const columnsOfRow = (row: ExcelJS.Row): Map<number, PatientImportField> => {
  const columns = new Map<number, PatientImportField>();
  row.eachCell((cell, columnNumber) => {
    const field = fieldForHeader(cellText(cell.value));
    if (field !== undefined && ![...columns.values()].includes(field)) {
      columns.set(columnNumber, field);
    }
  });
  return columns;
};

const missingRequired = (columns: ReadonlyMap<number, PatientImportField>): string[] =>
  PATIENT_IMPORT_COLUMNS.filter(
    (column) => column.required && ![...columns.values()].includes(column.field),
  ).map((column) => column.header);

/**
 * The heading row: the first of the top rows that names every required column. Rows above it
 * are the template's guidance and example, and are never read as patients. When no row
 * qualifies, the one closest to qualifying is returned, so the refusal names what is missing.
 */
const findHeadings = (
  sheet: ExcelJS.Worksheet,
): { readonly rowNumber: number; readonly columns: Map<number, PatientImportField> } => {
  let best = { rowNumber: 1, columns: columnsOfRow(sheet.getRow(1)) };
  for (let rowNumber = 1; rowNumber <= HEADING_SEARCH_ROWS; rowNumber += 1) {
    const columns = columnsOfRow(sheet.getRow(rowNumber));
    if (missingRequired(columns).length === 0) {
      return { rowNumber, columns };
    }
    if (missingRequired(columns).length < missingRequired(best.columns).length) {
      best = { rowNumber, columns };
    }
  }
  return best;
};

/**
 * The first sheet's patients: every row below the heading row, with the headings deciding the
 * columns. Row numbers are the sheet's own, so a problem points at the row a person sees.
 */
export const parseWorkbook = async (bytes: Uint8Array): Promise<readonly ParsedRow[]> => {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);
  } catch {
    // The parser's own message can quote the file, so it is not passed on.
    refuse('patient import is not a readable .xlsx', 'The file is not an Excel workbook (.xlsx).');
  }

  const sheet = workbook.worksheets[0];
  if (sheet === undefined) {
    return refuse('patient import has no sheet', 'The workbook has no sheet to read.');
  }

  const headings = findHeadings(sheet);
  const { columns } = headings;

  const missing = missingRequired(columns);
  if (missing.length > 0) {
    refuse(
      `patient import is missing required columns: ${missing.join(', ')}`,
      `The sheet needs a row of column headings with ${missing.map((name) => `"${name}"`).join(' and ')}. Download the template to see the layout.`,
    );
  }

  const rows: ParsedRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= headings.rowNumber) {
      return;
    }
    const cells: Partial<Record<PatientImportField, string>> = {};
    let empty = true;
    for (const [columnNumber, field] of columns) {
      const text = cellText(row.getCell(columnNumber).value).trim();
      cells[field] = text;
      empty &&= text === '';
    }
    if (!empty) {
      rows.push(parseRow(rowNumber, cells));
    }
  });

  if (rows.length === 0) {
    refuse('patient import has no rows', 'The sheet has headings but no patients under them.');
  }
  if (rows.length > PATIENT_IMPORT_MAX_ROWS) {
    refuse(
      `patient import of ${String(rows.length)} rows`,
      `One import takes up to ${String(PATIENT_IMPORT_MAX_ROWS)} patients. Split the file and import it in parts.`,
    );
  }

  return rows;
};

/** The template: the headings in row 1, and a second sheet saying how to fill them in. */
export const buildTemplate = async (): Promise<Buffer> => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ClinicAI';

  const sheet = workbook.addWorksheet('Patients');
  sheet.columns = PATIENT_IMPORT_COLUMNS.map((column) => ({
    header: column.header,
    key: column.field,
    width: column.field === 'notes' ? 40 : 22,
  }));
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  // Phone columns as text, so Excel keeps a leading + and never shows 9.88E+09.
  for (const key of ['phone', 'contactPhone']) {
    sheet.getColumn(key).numFmt = '@';
  }

  const help = workbook.addWorksheet('How to fill this in');
  help.columns = [
    { header: 'Column', key: 'column', width: 18 },
    { header: 'What to enter', key: 'what', width: 90 },
  ];
  help.getRow(1).font = { bold: true };
  help.addRows([
    { column: 'Full name', what: 'Required.' },
    {
      column: 'Phone',
      what: 'Required. A ten-digit Indian mobile, or a number with its country code (+91 98765 43210).',
    },
    { column: 'Date of birth', what: 'Optional. 14/05/1990 or 1990-05-14, or an Excel date.' },
    {
      column: 'Sex',
      what: 'Optional. Female or Male (F or M also work). Blank means not recorded.',
    },
    { column: 'Email', what: 'Optional.' },
    { column: 'Contact number', what: 'Optional. A second number to reach the patient on.' },
    { column: 'Notes', what: 'Optional. Up to 2,000 characters.' },
    {
      column: 'Duplicates',
      what: 'A row with the same name and phone as a patient already registered, or as an earlier row, is skipped. People who share a phone but have different names are each added.',
    },
    {
      column: 'Limits',
      what: 'Up to 1,000 patients in one file, and the file up to 2 MB. Only the first sheet is read.',
    },
  ]);

  return Buffer.from(await workbook.xlsx.writeBuffer());
};
