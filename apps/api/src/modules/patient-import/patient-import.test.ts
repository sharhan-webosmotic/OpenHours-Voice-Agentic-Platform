import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { PATIENT_IMPORT_COLUMNS, PATIENT_IMPORT_MAX_ROWS } from '@clinicai/shared';
import { ValidationError } from '../../common/errors.js';
import {
  HEADING_SEARCH_ROWS,
  TEMPLATE_HEADING_ROW,
  buildTemplate,
  parseWorkbook,
} from './patient-import.parse.js';

/**
 * Reading a patient spreadsheet (D-030), from real .xlsx bytes made here. The duplicates and
 * the creates, which need a database, are covered in tests/patient-import.test.ts.
 */

const workbook = async (
  headings: readonly string[],
  rows: readonly (readonly ExcelJS.CellValue[])[],
): Promise<Uint8Array> => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Patients');
  sheet.addRow([...headings]);
  for (const row of rows) {
    sheet.addRow([...row]);
  }
  return new Uint8Array(await book.xlsx.writeBuffer());
};

const okRows = async (bytes: Uint8Array) => {
  const rows = await parseWorkbook(bytes);
  return rows.flatMap((row) => (row.ok ? [{ row: row.row, ...row.input }] : []));
};

describe('reading the columns', () => {
  it('imports a filled-in template from the first row under its headings', async () => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await buildTemplate()) as unknown as ExcelJS.Buffer);
    const [sheet] = book.worksheets;
    if (sheet === undefined) {
      throw new Error('the template has no sheet');
    }
    sheet.getRow(TEMPLATE_HEADING_ROW + 1).values = [
      'Synthetic Patient',
      '9876543210',
      '14/05/1990',
      'Female',
      '',
      '+91 9876543211',
      '',
    ];
    sheet.getRow(TEMPLATE_HEADING_ROW + 2).values = ['Second Synthetic', '98765 43212'];
    const bytes = new Uint8Array(await book.xlsx.writeBuffer());

    expect(await parseWorkbook(bytes)).toHaveLength(2);
    expect(await okRows(bytes)).toEqual([
      expect.objectContaining({
        row: 3,
        fullName: 'Synthetic Patient',
        phone: '+919876543210',
        contactPhone: '+919876543211',
        dateOfBirth: '1990-05-14',
        sex: 'FEMALE',
      }),
      expect.objectContaining({ row: 4, phone: '+919876543212' }),
    ]);
  });

  it('reads only the first line of a heading cell, so an example under it is ignored', async () => {
    const bytes = await workbook(
      ['Full name *\ne.g. Example Name', 'Phone *\r\ne.g. 9876543210'],
      [['Synthetic Patient', '9876543210']],
    );

    expect(await okRows(bytes)).toEqual([
      expect.objectContaining({ row: 2, fullName: 'Synthetic Patient' }),
    ]);
  });

  it('still imports a file made from the old two-sheet template', async () => {
    const book = new ExcelJS.Workbook();
    const patients = book.addWorksheet('Patients');
    patients.addRow(['Full name', 'Phone', 'Date of birth', 'Sex']);
    patients.addRow(['Synthetic Patient', '9876543210', '', 'M']);
    const help = book.addWorksheet('How to fill this in');
    help.addRow(['Column', 'What to enter']);
    help.addRow(['Full name', 'Required.']);
    const bytes = new Uint8Array(await book.xlsx.writeBuffer());

    expect(await okRows(bytes)).toEqual([
      expect.objectContaining({ row: 2, fullName: 'Synthetic Patient', sex: 'MALE' }),
    ]);
  });

  it('matches headings without regard to case, spacing or the common other names', async () => {
    const bytes = await workbook(
      ['  NAME ', 'Mobile Number', 'DOB', 'gender'],
      [['Synthetic Patient', '98765 43210', '14/05/1990', 'male']],
    );

    expect(await okRows(bytes)).toEqual([
      expect.objectContaining({
        fullName: 'Synthetic Patient',
        dateOfBirth: '1990-05-14',
        sex: 'MALE',
      }),
    ]);
  });

  it('finds headings below guidance rows and never reads those rows as patients', async () => {
    const bytes = await workbook(
      ['Guidance that is not a heading'],
      [
        ['Required', 'Required', 'Optional'],
        ['e.g. Example Name', 'e.g. 98765 43210', 'e.g. Female'],
        ['Full name *', 'Phone *', 'Sex'],
        ['Synthetic Patient', '9876543210', 'F'],
      ],
    );

    const rows = await parseWorkbook(bytes);
    expect(rows).toHaveLength(1);
    expect(await okRows(bytes)).toEqual([
      expect.objectContaining({ row: 5, fullName: 'Synthetic Patient', sex: 'FEMALE' }),
    ]);
  });

  it(`refuses headings further down than row ${String(HEADING_SEARCH_ROWS)}`, async () => {
    const filler = Array.from({ length: HEADING_SEARCH_ROWS }, () => ['Guidance']);
    const bytes = await workbook(
      ['Guidance'],
      [...filler, ['Full name', 'Phone'], ['Synthetic Patient', '9876543210']],
    );

    await expect(parseWorkbook(bytes)).rejects.toMatchObject({
      detail: expect.stringContaining('"Full name" and "Phone"') as string,
    });
  });

  it('names only the heading still missing when a row has the other one', async () => {
    const bytes = await workbook(['Full name', 'Email'], [['Synthetic Patient', '']]);

    await expect(parseWorkbook(bytes)).rejects.toMatchObject({
      detail: expect.stringMatching(/the "Phone" column was not found\./) as string,
    });
  });

  it('refuses a sheet without the name and phone headings, naming the missing ones', async () => {
    const bytes = await workbook(['Email'], [['someone@example.test']]);

    await expect(parseWorkbook(bytes)).rejects.toThrow(ValidationError);
    await expect(parseWorkbook(bytes)).rejects.toMatchObject({
      detail: expect.stringContaining('"Full name" and "Phone"') as string,
    });
  });
});

describe('reading the cells', () => {
  it('takes a phone Excel stored as a number, a real date, and an email Excel made a link', async () => {
    const bytes = await workbook(
      ['Full name', 'Phone', 'Date of birth', 'Email'],
      [
        [
          'Synthetic Patient',
          9876543210,
          new Date(Date.UTC(1988, 5, 14)),
          { text: 'Synthetic@Example.test', hyperlink: 'mailto:synthetic@example.test' },
        ],
      ],
    );

    expect(await okRows(bytes)).toEqual([
      expect.objectContaining({
        phone: '+919876543210',
        dateOfBirth: '1988-06-14',
        email: 'synthetic@example.test',
      }),
    ]);
  });

  it('skips empty rows and keeps the sheet’s own row numbers', async () => {
    const bytes = await workbook(
      ['Full name', 'Phone'],
      [
        ['First Synthetic', '9876543210'],
        ['', ''],
        ['Second Synthetic', '9876543211'],
      ],
    );

    expect((await okRows(bytes)).map((row) => row.row)).toEqual([2, 4]);
  });

  it('reports what is wrong with a row by column, never by what was in it', async () => {
    const bytes = await workbook(
      ['Full name', 'Phone', 'Sex', 'Email'],
      [['', '12345', 'unknown', 'not-an-address']],
    );

    const [row] = await parseWorkbook(bytes);
    expect(row?.ok).toBe(false);
    const errors = row !== undefined && !row.ok ? row.errors : [];
    expect(errors.map((error) => error.field).sort()).toEqual([
      'email',
      'fullName',
      'phone',
      'sex',
    ]);
    expect(JSON.stringify(errors)).not.toContain('12345');
    expect(JSON.stringify(errors)).not.toContain('not-an-address');
  });

  it('says in plain words what is wrong and how to put it right', async () => {
    const bytes = await workbook(
      ['Full name', 'Phone', 'Date of birth', 'Sex', 'Email'],
      [['', '12345', '31/02/1990', 'unknown', 'not-an-address']],
    );

    const [row] = await parseWorkbook(bytes);
    const errors = row !== undefined && !row.ok ? row.errors : [];
    expect(Object.fromEntries(errors.map((error) => [error.field, error.message]))).toEqual({
      fullName: 'is empty. Type the patient’s name.',
      phone:
        'is not a valid phone number. Check that no digit is missing or extra, for example 98765 43210 or +91 98765 43210.',
      dateOfBirth:
        'is not a date that can be read, or is in the future. Type it like 14/05/1990 or 1990-05-14.',
      sex: 'must be Female or Male (F or M also work), or left empty.',
      email: 'is not an email address. Type it like asha@example.com, or leave it empty.',
    });
  });

  it('refuses a contact number no phone could have, saying why, and an empty phone as empty', async () => {
    // A ten-digit number starting with 4 is neither an Indian mobile nor a landline.
    const bytes = await workbook(
      ['Full name', 'Phone', 'Contact number'],
      [
        ['Synthetic Patient', '9583435454', '4758366934'],
        ['Second Synthetic', '', ''],
      ],
    );

    const rows = await parseWorkbook(bytes);
    expect(rows.map((row) => (row.ok ? [] : row.errors))).toEqual([
      [
        {
          field: 'contactPhone',
          message:
            'is not a valid phone number. Check that no digit is missing or extra, for example 98765 43210 or +91 98765 43210. Or leave it empty.',
        },
      ],
      [{ field: 'phone', message: 'is empty. Type the patient’s phone number.' }],
    ]);
  });

  it('reads a ten-digit phone with or without a space or +91 as the same number', async () => {
    const bytes = await workbook(
      ['Full name', 'Phone'],
      [
        ['First Synthetic', '9583435454'],
        ['Second Synthetic', '95834 35454'],
        ['Third Synthetic', '+91 9583435454'],
        ['Fourth Synthetic', 9583435454],
      ],
    );

    expect((await okRows(bytes)).map((row) => row.phone)).toEqual(
      Array.from({ length: 4 }, () => '+919583435454'),
    );
  });
});

describe('what it refuses whole', () => {
  it('refuses a file that is not a workbook', async () => {
    await expect(parseWorkbook(new TextEncoder().encode('name,phone\n'))).rejects.toMatchObject({
      detail: 'This file cannot be opened. Save it from Excel as an .xlsx file and try again.',
    });
  });

  it('refuses headings with nothing under them', async () => {
    await expect(parseWorkbook(await workbook(['Full name', 'Phone'], []))).rejects.toMatchObject({
      detail: 'There are no patients in this file. Type them under the headings, one in each row.',
    });
  });

  it(`refuses more than ${String(PATIENT_IMPORT_MAX_ROWS)} patients in one file`, async () => {
    const rows = Array.from({ length: PATIENT_IMPORT_MAX_ROWS + 1 }, (_, index) => [
      `Synthetic ${String(index)}`,
      `98${String(index).padStart(8, '0')}`,
    ]);

    await expect(parseWorkbook(await workbook(['Full name', 'Phone'], rows))).rejects.toMatchObject(
      {
        detail: expect.stringContaining('Split the file') as string,
      },
    );
  });
});

describe('the template', () => {
  const template = async (): Promise<ExcelJS.Worksheet> => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await buildTemplate()) as unknown as ExcelJS.Buffer);
    expect(book.worksheets.map((sheet) => sheet.name)).toEqual(['Patients']);
    const [sheet] = book.worksheets;
    if (sheet === undefined) {
      throw new Error('the template has no sheet');
    }
    return sheet;
  };

  it('is one short line of guidance, then headings with an example under each', async () => {
    const sheet = await template();

    expect(TEMPLATE_HEADING_ROW).toBe(2);
    expect(sheet.getCell(1, 1).text).toBe(
      'Type one patient in each row, from row 3.   Blue heading with * = must fill.   ' +
        'Red row = name or phone missing.   Yellow row = same patient twice.',
    );
    const headings = PATIENT_IMPORT_COLUMNS.map(
      (_, index) => sheet.getCell(TEMPLATE_HEADING_ROW, index + 1).text,
    );
    expect(headings.map((text) => text.split('\n')[0])).toEqual(
      PATIENT_IMPORT_COLUMNS.map((column) =>
        column.required ? `${column.header} *` : column.header,
      ),
    );
    expect(headings[1]).toBe('Phone *\ne.g. 9876543210');
    expect(headings[2]).toBe('Date of birth\ne.g. 14/05/1990 or 1990-05-14');
  });

  it('fills required headings blue and optional ones grey', async () => {
    const sheet = await template();

    for (const [index, column] of PATIENT_IMPORT_COLUMNS.entries()) {
      expect(sheet.getCell(TEMPLATE_HEADING_ROW, index + 1).fill).toMatchObject({
        fgColor: { argb: column.required ? 'FF1E3A8A' : 'FF4B5563' },
      });
    }
  });

  it('keeps the headings in view and starts the cursor on the first patient row', async () => {
    const sheet = await template();

    expect(sheet.views[0]).toMatchObject({
      state: 'frozen',
      ySplit: TEMPLATE_HEADING_ROW,
      topLeftCell: 'A3',
    });
  });

  it('shows one short tip when a patient cell is clicked, and nothing more', async () => {
    const sheet = await template();

    const tips = PATIENT_IMPORT_COLUMNS.map(
      (_, index) => sheet.getCell(TEMPLATE_HEADING_ROW + 1, index + 1).dataValidation.prompt,
    );
    expect(tips).toEqual([
      'The patient’s name.',
      'Like 98765 43210 or +91 98765 43210. Spaces are fine.',
      'Like 14/05/1990 (day/month/year) or 1990-05-14.',
      'Type Female or Male (F or M also work).',
      'Like asha@example.com.',
      'A second number to reach the patient on, written like Phone.',
      'Anything the desk should know, up to 2,000 letters.',
    ]);
    // The bold title line says whether the column must be filled.
    expect(
      PATIENT_IMPORT_COLUMNS.map(
        (_, index) => sheet.getCell(TEMPLATE_HEADING_ROW + 1, index + 1).dataValidation.promptTitle,
      ),
    ).toEqual([
      'Full name (REQUIRED)',
      'Phone (REQUIRED)',
      'Date of birth (optional)',
      'Sex (optional)',
      'Email (optional)',
      'Contact number (optional)',
      'Notes (optional)',
    ]);
    for (const [index, column] of PATIENT_IMPORT_COLUMNS.entries()) {
      const tip = sheet.getCell(
        TEMPLATE_HEADING_ROW + PATIENT_IMPORT_MAX_ROWS,
        index + 1,
      ).dataValidation;
      expect(tip).toMatchObject({ showInputMessage: true });
      expect(String(tip.promptTitle)).toContain(column.header);
      // Excel refuses an input message longer than 255 characters or a title over 32.
      expect(String(tip.prompt).length).toBeLessThanOrEqual(255);
      expect(String(tip.promptTitle).length).toBeLessThanOrEqual(32);
    }
  });

  it('holds phones as whole numbers and the date as text, and Sex is typed, not picked', async () => {
    const sheet = await template();
    const columnOf = (field: string): number =>
      PATIENT_IMPORT_COLUMNS.findIndex((column) => column.field === field) + 1;

    // Whole numbers, so Excel never marks a ten-digit phone "number stored as text".
    expect(sheet.getColumn(columnOf('phone')).numFmt).toBe('0');
    expect(sheet.getColumn(columnOf('contactPhone')).numFmt).toBe('0');
    expect(sheet.getColumn(columnOf('dateOfBirth')).numFmt).toBe('@');
    for (const row of [TEMPLATE_HEADING_ROW + 1, TEMPLATE_HEADING_ROW + PATIENT_IMPORT_MAX_ROWS]) {
      expect(sheet.getCell(row, columnOf('sex')).dataValidation.type).not.toBe('list');
    }
  });

  it('reads Female, Male, F and M typed into the template’s Sex column', async () => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await buildTemplate()) as unknown as ExcelJS.Buffer);
    const [sheet] = book.worksheets;
    if (sheet === undefined) {
      throw new Error('the template has no sheet');
    }
    sheet.getRow(3).values = ['First Synthetic', '9876543210', '', 'F'];
    sheet.getRow(4).values = ['Second Synthetic', '9876543211', '', 'm'];
    sheet.getRow(5).values = ['Third Synthetic', '9876543212', '', 'Female'];
    sheet.getRow(6).values = ['Fourth Synthetic', '9876543213', '', 'male'];
    const bytes = new Uint8Array(await book.xlsx.writeBuffer());

    expect((await okRows(bytes)).map((row) => row.sex)).toEqual([
      'FEMALE',
      'MALE',
      'FEMALE',
      'MALE',
    ]);
  });

  it('colours a row missing a required value red, and a repeated name and phone yellow', async () => {
    const sheet = await template();
    const lastRow = String(TEMPLATE_HEADING_ROW + PATIENT_IMPORT_MAX_ROWS);

    // exceljs reads the rules back but leaves this property out of its typings.
    const { conditionalFormattings } = sheet as unknown as { conditionalFormattings: unknown };
    expect(conditionalFormattings).toEqual([
      expect.objectContaining({
        ref: `A3:G${lastRow}`,
        rules: [
          expect.objectContaining({
            type: 'expression',
            formulae: [
              'AND(SUMPRODUCT(LEN(TRIM($A3:$G3)))>0,OR(LEN(TRIM($A3))=0,LEN(TRIM($B3))=0))',
            ],
          }),
          expect.objectContaining({
            type: 'expression',
            formulae: [
              'AND(LEN(TRIM($A3))>0,LEN(TRIM($B3))>0,COUNTIFS($A$3:$A3,$A3,$B$3:$B3,$B3)>1)',
            ],
          }),
        ],
      }),
    ]);
  });

  it('refuses the empty template as having no patients, never reading its guidance', async () => {
    await expect(parseWorkbook(new Uint8Array(await buildTemplate()))).rejects.toMatchObject({
      detail: 'There are no patients in this file. Type them under the headings, one in each row.',
    });
  });
});
