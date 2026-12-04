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

/**
 * A heading as compared. Only its first non-empty line counts, because the older template put
 * an example on a second line of the heading cell. A trailing `*` (the mark for a required
 * column) and a trailing hint in brackets, such as "Date of birth (DD/MM/YYYY)" in the current
 * template, are not part of the heading.
 */
const normaliseHeader = (value: string): string =>
  (value.split(/\r?\n/).find((line) => line.trim() !== '') ?? '')
    .trim()
    .replace(/(\s*(\*+|\([^()]*\)))+$/, '')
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

const PHONE_PROBLEM =
  'is not a valid phone number. Check that no digit is missing or extra, for example 98765 43210 or +91 98765 43210.';

/**
 * What each column's problem is called, in plain words that say how to put it right. Each is
 * read after the column's heading ("Contact number is not a real phone number…"), and none
 * repeats what was in the cell (rule 4). The form's own messages are written for the form: its
 * date field always sends `yyyy-MM-dd` and its sex field is two buttons, while a person filling
 * in Excel types whatever they like.
 *
 * `empty` is for a required column left blank, `tooLong` for a length limit, and `wrong` for
 * everything else the schema refuses.
 */
const SPREADSHEET_MESSAGES: Readonly<
  Record<
    PatientImportField,
    { readonly empty?: string; readonly tooLong?: string; readonly wrong: string }
  >
> = {
  fullName: {
    empty: 'is empty. Type the patient’s name.',
    tooLong: 'is too long. Use at most 200 letters.',
    wrong: 'is empty. Type the patient’s name.',
  },
  phone: { empty: 'is empty. Type the patient’s phone number.', wrong: PHONE_PROBLEM },
  contactPhone: { wrong: `${PHONE_PROBLEM} Or leave it empty.` },
  dateOfBirth: {
    wrong:
      'is not a date that can be read, or is in the future. Type it like 14/05/1990 or 1990-05-14.',
  },
  sex: { wrong: 'must be Female or Male (F or M also work), or left empty.' },
  email: {
    tooLong: 'is too long.',
    wrong: 'is not an email address. Type it like asha@example.com, or leave it empty.',
  },
  notes: { tooLong: 'is too long. Use at most 2,000 letters.', wrong: 'could not be read.' },
};

const isImportField = (field: string): field is PatientImportField =>
  PATIENT_IMPORT_COLUMNS.some((column) => column.field === field);

/** The plain message for one schema problem on one column. */
const messageFor = (field: string, code: string, cell: string): string => {
  if (!isImportField(field)) {
    return 'could not be read.';
  }
  const messages = SPREADSHEET_MESSAGES[field];
  if (cell.trim() === '' && messages.empty !== undefined) {
    return messages.empty;
  }
  if (code === 'too_big' && messages.tooLong !== undefined) {
    return messages.tooLong;
  }
  return messages.wrong;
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

  // One problem per column: a cell the schema refuses twice is still one thing to fix.
  const errors = new Map<string, string>();
  for (const issue of parsed.error.issues) {
    const field = String(issue.path[0] ?? 'row');
    if (!errors.has(field)) {
      const cell = isImportField(field) ? (cells[field] ?? '') : '';
      errors.set(field, messageFor(field, issue.code, cell));
    }
  }

  return {
    row,
    ok: false,
    errors: [...errors].map(([field, message]) => ({ field, message })),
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
 * The template's example row, recognised by its name alone (2026-12-04). A clinic that types a
 * real patient over the name has made it a real row, whatever is left of the example beside it.
 */
const isTemplateSample = (cells: Partial<Record<PatientImportField, string>>): boolean =>
  (cells.fullName ?? '').toLowerCase() === TEMPLATE_SAMPLE_NAME.toLowerCase();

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
    refuse(
      'patient import is not a readable .xlsx',
      'This file cannot be opened. Save it from Excel as an .xlsx file and try again.',
    );
  }

  const sheet = workbook.worksheets[0];
  if (sheet === undefined) {
    return refuse(
      'patient import has no sheet',
      'This file has no sheet in it. Download the template and fill that in.',
    );
  }

  const headings = findHeadings(sheet);
  const { columns } = headings;

  const missing = missingRequired(columns);
  if (missing.length > 0) {
    refuse(
      `patient import is missing required columns: ${missing.join(', ')}`,
      `This file does not match the template: the ${missing.map((name) => `"${name}"`).join(' and ')} ${missing.length === 1 ? 'column was' : 'columns were'} not found. Download the template and copy your patients into it.`,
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
    if (!empty && !isTemplateSample(cells)) {
      rows.push(parseRow(rowNumber, cells));
    }
  });

  if (rows.length === 0) {
    refuse(
      'patient import has no rows',
      'There are no patients in this file. Type them under the headings, one in each row.',
    );
  }
  if (rows.length > PATIENT_IMPORT_MAX_ROWS) {
    refuse(
      `patient import of ${String(rows.length)} rows`,
      `One file can hold up to ${PATIENT_IMPORT_MAX_ROWS.toLocaleString('en-IN')} patients. Split the file and import it in parts.`,
    );
  }

  return rows;
};

/** The template's heading row. Row 1 is one line of guidance. */
export const TEMPLATE_HEADING_ROW = 2;

/** The example under the headings, never imported. Patients start on the row after it. */
export const TEMPLATE_SAMPLE_ROW = TEMPLATE_HEADING_ROW + 1;

/** The example's name, which is what marks the row as the example when a file comes back. */
export const TEMPLATE_SAMPLE_NAME = 'Example: Asha Sharma';

/**
 * What the template shows for each column. Kept short on purpose: the people filling it in
 * should not have to read a paragraph. Each column's `sample` is its cell in the example row
 * under the headings, which shows how to fill it in at a glance instead of a tip on every cell
 * (2026-12-04). The samples follow the rules a row is actually held to: `patientSchema`,
 * `phoneSchema`, and `dayOf` and `sexOf` above.
 *
 * `numFmt` is the column's cell format.
 *
 * PHONES ARE WHOLE NUMBERS (`0`), not text. A ten-digit number typed into a text cell gets
 * Excel's green "number stored as text" warning on every row, which reads as an error to the
 * people filling it in. As a whole number it shows in full, never as 9.88E+09, and the parser
 * reads it back as its digits. A number typed with a + or spaces stays as typed, as text.
 *
 * THE DATE IS TEXT (`@`), so a typed date stays as typed and is read day first, whatever the
 * computer's own date setting is. A date cell would read 05/04/2001 as 4 May on a computer set
 * to American dates.
 */
const TEMPLATE_GUIDE: Readonly<
  Record<
    PatientImportField,
    {
      readonly width: number;
      /** The format, in brackets after the heading, only where the value has one to follow. */
      readonly hint?: string;
      /** This column's cell in the example row. Synthetic, as all template data must be. */
      readonly sample: string;
      readonly numFmt?: string;
    }
  >
> = {
  fullName: {
    width: 26,
    sample: TEMPLATE_SAMPLE_NAME,
  },
  phone: {
    width: 18,
    sample: '98765 43210',
    numFmt: '0',
  },
  dateOfBirth: {
    width: 28,
    hint: 'DD/MM/YYYY',
    sample: '14/05/1990',
    numFmt: '@',
  },
  sex: {
    width: 26,
    hint: 'Female/Male or F/M',
    sample: 'Female',
  },
  email: {
    width: 28,
    sample: 'asha@example.com',
  },
  contactPhone: {
    width: 18,
    sample: '98765 43211',
    numFmt: '0',
  },
  notes: {
    width: 36,
    sample: 'Prefers morning visits',
  },
};

/** What a heading cell reads: the name, then its format hint, then `*` if it must be filled. */
export const templateHeading = (column: (typeof PATIENT_IMPORT_COLUMNS)[number]): string => {
  const hint = TEMPLATE_GUIDE[column.field].hint;
  return [column.header, hint === undefined ? '' : `(${hint})`, column.required ? '*' : '']
    .filter((part) => part !== '')
    .join(' ');
};

/**
 * Required and optional headings are told apart two ways, never by colour alone: the fill
 * (light blue against light grey) and the `*`, which the key in row 1 explains. Light fills with
 * dark text (2026-12-04): the earlier navy and slate blocks read as heavy, and the grey example
 * text squeezed under each heading was hard to read on them.
 */
const REQUIRED_HEADING = { fill: 'FFDBEAFE', text: 'FF1E3A8A', rule: 'FF1E3A8A' } as const;
const OPTIONAL_HEADING = { fill: 'FFF3F4F6', text: 'FF374151', rule: 'FF9CA3AF' } as const;

const MUTED_TEXT = 'FF6B7280';
const MISSING_TEXT = 'FFB91C1C';
const REPEAT_TEXT = 'FFB45309';
const SAMPLE_FILL = 'FFF9FAFB';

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
 * is the import's own rule exactly. Yellow: a row whose name and phone repeat an earlier row,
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
 * The template: one sheet, with as little to read as possible (reworked 2026-12-04). Row 1 is
 * a short key: what `*` means and what the two row colours mean, each colour word in its own
 * colour. Row 2 is the headings on one line, frozen so they stay in view, with the format in
 * brackets only where there is one to follow ("Date of birth (DD/MM/YYYY)"). Row 3 is one
 * example patient in grey italics, frozen with the headings, and patients go from row 4 down.
 * The parser ignores the bracketed hint and the `*` when matching a heading, reads only below
 * the heading row, and skips the example by its name, so neither row 1 nor row 3 is imported.
 */
export const buildTemplate = async (): Promise<Buffer> => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ClinicAI';

  const lastColumn = PATIENT_IMPORT_COLUMNS.length;
  const firstDataRow = TEMPLATE_SAMPLE_ROW + 1;
  const lastDataRow = TEMPLATE_SAMPLE_ROW + PATIENT_IMPORT_MAX_ROWS;
  const firstDataCell = `A${String(firstDataRow)}`;
  const sheet = workbook.addWorksheet('Patients', {
    views: [
      {
        state: 'frozen',
        ySplit: TEMPLATE_SAMPLE_ROW,
        topLeftCell: firstDataCell,
        activeCell: firstDataCell,
      },
    ],
  });

  sheet.mergeCells(1, 1, 1, lastColumn);
  const guidance = sheet.getCell(1, 1);
  const key = (text: string, color: string, bold = false): ExcelJS.RichText => ({
    text,
    font: { size: 10, bold, color: { argb: color } },
  });
  guidance.value = {
    richText: [
      key('* ', REQUIRED_HEADING.text, true),
      key('Required', MUTED_TEXT),
      key('      Red row ', MISSING_TEXT, true),
      key('Name or phone missing', MUTED_TEXT),
      key('      Yellow row ', REPEAT_TEXT, true),
      key('Patient already listed', MUTED_TEXT),
      key('      Grey row ', MUTED_TEXT, true),
      key('Example, not imported', MUTED_TEXT),
    ],
  };
  guidance.alignment = { vertical: 'middle', indent: 1 };
  sheet.getRow(1).height = 22;

  PATIENT_IMPORT_COLUMNS.forEach((column, index) => {
    const guide = TEMPLATE_GUIDE[column.field];
    const columnNumber = index + 1;

    const sheetColumn = sheet.getColumn(columnNumber);
    sheetColumn.width = guide.width;
    if (guide.numFmt !== undefined) {
      sheetColumn.numFmt = guide.numFmt;
    }

    const look = column.required ? REQUIRED_HEADING : OPTIONAL_HEADING;
    const heading = sheet.getCell(TEMPLATE_HEADING_ROW, columnNumber);
    heading.value = templateHeading(column);
    heading.font = { bold: true, size: 11, color: { argb: look.text } };
    heading.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: look.fill } };
    heading.border = { bottom: { style: 'medium', color: { argb: look.rule } } };
    heading.alignment = { vertical: 'middle', indent: 1 };

    const sample = sheet.getCell(TEMPLATE_SAMPLE_ROW, columnNumber);
    sample.value = guide.sample;
    sample.font = { italic: true, size: 10, color: { argb: MUTED_TEXT } };
    sample.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SAMPLE_FILL } };
    sample.alignment = { vertical: 'middle', indent: 1 };
  });
  sheet.getRow(TEMPLATE_HEADING_ROW).height = 26;
  sheet.getRow(TEMPLATE_SAMPLE_ROW).height = 20;

  addRowChecks(sheet, firstDataRow, lastDataRow);

  return Buffer.from(await workbook.xlsx.writeBuffer());
};
