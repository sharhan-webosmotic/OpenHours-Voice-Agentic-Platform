import ExcelJS from 'exceljs';
import {
  PATIENT_IMPORT_COLUMNS,
  PATIENT_IMPORT_MAX_BYTES,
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

/** The template's heading row. Rows above it are guidance, and patients go below it. */
export const TEMPLATE_HEADING_ROW = 6;

/**
 * What the template says about each column, from the rules a row is actually held to:
 * `patientSchema`, `phoneSchema`, and `dayOf` and `sexOf` above. `text` columns are formatted
 * as text, so Excel keeps a phone's leading + and never shows 9.88E+09, and a typed date
 * stays as typed and is read day first, whatever the computer's own date setting is.
 */
const TEMPLATE_GUIDE: Readonly<
  Record<
    PatientImportField,
    {
      readonly width: number;
      readonly rule: string;
      readonly example: string;
      readonly text: boolean;
    }
  >
> = {
  fullName: {
    width: 26,
    rule: 'As the patient writes it. Up to 200 characters.',
    example: 'e.g. Asha Rao',
    text: false,
  },
  phone: {
    width: 26,
    rule: 'A 10-digit Indian mobile (98765 43210), or the number with its country code (+91 98765 43210).',
    example: 'e.g. 98765 43210',
    text: true,
  },
  dateOfBirth: {
    width: 22,
    rule: 'Day first: 14/05/1990, or 1990-05-14. Must be in the past.',
    example: 'e.g. 14/05/1990',
    text: true,
  },
  sex: {
    width: 16,
    rule: 'Female or Male, from the list. Blank means not recorded.',
    example: 'e.g. Female',
    text: false,
  },
  email: {
    width: 28,
    rule: 'A valid email address.',
    example: 'e.g. asha@example.com',
    text: false,
  },
  contactPhone: {
    width: 26,
    rule: 'A second number to reach the patient on, written like Phone.',
    example: 'e.g. +91 98765 43211',
    text: true,
  },
  notes: {
    width: 40,
    rule: 'Anything the desk should know. Up to 2,000 characters.',
    example: 'e.g. Prefers morning visits',
    text: false,
  },
};

const GUIDANCE_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF3F4F6' },
};
const HEADING_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1F2937' },
};
const MUTED = { argb: 'FF6B7280' };

const MISSING_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  bgColor: { argb: 'FFFDE2E2' },
};
const REPEAT_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  bgColor: { argb: 'FFFEF3C7' },
};

/**
 * Highlights, while the sheet is filled in, the two mistakes the import would refuse or skip.
 *
 * Red: a row with something in it but a required column blank, which the import refuses. This
 * is the import's own rule exactly. Amber: a row whose name and phone repeat an earlier row,
 * which the import skips. That one is a hint, not the rule: Excel compares the text as typed
 * (ignoring case), while the import also ignores spacing and reads 98765 43210 and
 * +91 98765 43210 as one number, so the import can skip a row Excel did not colour.
 * Red has the higher priority, so a row that matches both shows red.
 */
const addRowChecks = (sheet: ExcelJS.Worksheet, firstRow: number, lastRow: number): void => {
  const letterOf = (field: PatientImportField): string =>
    sheet.getColumn(PATIENT_IMPORT_COLUMNS.findIndex((column) => column.field === field) + 1)
      .letter;
  const first = sheet.getColumn(1).letter;
  const last = sheet.getColumn(PATIENT_IMPORT_COLUMNS.length).letter;
  const name = letterOf('fullName');
  const phone = letterOf('phone');
  const row = String(firstRow);

  const cell = (letter: string): string => `$${letter}${row}`;
  const blank = (letter: string): string => `LEN(TRIM(${cell(letter)}))=0`;
  const filled = (letter: string): string => `LEN(TRIM(${cell(letter)}))>0`;
  const required = PATIENT_IMPORT_COLUMNS.filter((column) => column.required).map((column) =>
    blank(letterOf(column.field)),
  );
  const upToHere = (letter: string): string => `$${letter}$${row}:${cell(letter)}`;

  sheet.addConditionalFormatting({
    ref: `${first}${row}:${last}${String(lastRow)}`,
    rules: [
      {
        type: 'expression',
        priority: 1,
        formulae: [
          `AND(SUMPRODUCT(LEN(TRIM(${cell(first)}:${cell(last)})))>0,OR(${required.join(',')}))`,
        ],
        style: { fill: MISSING_FILL },
      },
      {
        type: 'expression',
        priority: 2,
        formulae: [
          `AND(${filled(name)},${filled(phone)},COUNTIFS(${upToHere(name)},${cell(name)},${upToHere(phone)},${cell(phone)})>1)`,
        ],
        style: { fill: REPEAT_FILL },
      },
    ],
  });
};

/**
 * The template: one sheet, with how to fill it in above the headings, so a receptionist never
 * has to find a second sheet. Rows 1 to 5 are guidance and an example, row 6 is the headings
 * (frozen, so they stay in view), and patients go from row 7 down. The parser finds the heading
 * row and reads only below it, so nothing above it is ever imported.
 */
export const buildTemplate = async (): Promise<Buffer> => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ClinicAI';

  const lastColumn = PATIENT_IMPORT_COLUMNS.length;
  const firstDataRow = TEMPLATE_HEADING_ROW + 1;
  const firstDataCell = `A${String(firstDataRow)}`;
  const sheet = workbook.addWorksheet('Patients', {
    views: [
      {
        state: 'frozen',
        ySplit: TEMPLATE_HEADING_ROW,
        topLeftCell: firstDataCell,
        activeCell: firstDataCell,
      },
    ],
  });

  PATIENT_IMPORT_COLUMNS.forEach((column, index) => {
    const guide = TEMPLATE_GUIDE[column.field];
    const sheetColumn = sheet.getColumn(index + 1);
    sheetColumn.width = guide.width;
    if (guide.text) {
      sheetColumn.numFmt = '@';
    }
  });

  sheet.mergeCells(1, 1, 1, lastColumn);
  sheet.getCell(1, 1).value = 'Patient import template';
  sheet.getCell(1, 1).font = { bold: true, size: 14 };
  sheet.getRow(1).height = 24;

  sheet.mergeCells(2, 1, 2, lastColumn);
  sheet.getCell(2, 1).value =
    `Fill in one patient per row, from row ${String(firstDataRow)} down. Rows 1 to ${String(TEMPLATE_HEADING_ROW)} ` +
    'are guidance and headings and are never imported, so leave them in place. Columns marked * are required. ' +
    'A row with the same name and phone as a patient already registered, or as an earlier row, is skipped. ' +
    'People who share a phone but have different names are each added. ' +
    'While you type, a row turns red if Full name or Phone is missing, and amber if its name and phone repeat an earlier row. ' +
    `Up to ${PATIENT_IMPORT_MAX_ROWS.toLocaleString('en-IN')} patients and ${String(PATIENT_IMPORT_MAX_BYTES / (1024 * 1024))} MB in one file.`;
  sheet.getCell(2, 1).alignment = { wrapText: true, vertical: 'top' };
  sheet.getRow(2).height = 64;

  PATIENT_IMPORT_COLUMNS.forEach((column, index) => {
    const guide = TEMPLATE_GUIDE[column.field];
    const columnNumber = index + 1;

    const need = sheet.getCell(3, columnNumber);
    need.value = column.required ? 'Required' : 'Optional';
    need.font = column.required ? { bold: true, color: { argb: 'FF9B1C1C' } } : { color: MUTED };

    const rule = sheet.getCell(4, columnNumber);
    rule.value = guide.rule;
    rule.alignment = { wrapText: true, vertical: 'top' };
    rule.font = { size: 10 };

    const example = sheet.getCell(5, columnNumber);
    example.value = guide.example;
    example.font = { italic: true, color: MUTED };

    const heading = sheet.getCell(TEMPLATE_HEADING_ROW, columnNumber);
    heading.value = column.required ? `${column.header} *` : column.header;
    heading.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    heading.fill = HEADING_FILL;
    heading.border = { bottom: { style: 'medium', color: { argb: 'FF000000' } } };
    heading.alignment = { vertical: 'middle' };
  });
  sheet.getRow(4).height = 64;
  sheet.getRow(TEMPLATE_HEADING_ROW).height = 20;

  for (let row = 1; row < TEMPLATE_HEADING_ROW; row += 1) {
    for (let columnNumber = 1; columnNumber <= lastColumn; columnNumber += 1) {
      sheet.getCell(row, columnNumber).fill = GUIDANCE_FILL;
    }
  }

  // A dropdown where the column has fixed values. Blank stays allowed: sex is optional.
  const sexColumn = PATIENT_IMPORT_COLUMNS.findIndex((column) => column.field === 'sex') + 1;
  for (let row = firstDataRow; row < firstDataRow + PATIENT_IMPORT_MAX_ROWS; row += 1) {
    sheet.getCell(row, sexColumn).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['"Female,Male"'],
      showErrorMessage: true,
      errorStyle: 'stop',
      errorTitle: 'Sex',
      error: 'Choose Female or Male from the list, or leave it blank.',
    };
  }

  addRowChecks(sheet, firstDataRow, firstDataRow + PATIENT_IMPORT_MAX_ROWS - 1);

  return Buffer.from(await workbook.xlsx.writeBuffer());
};
