import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { PATIENT_IMPORT_MAX_ROWS } from '@clinicai/shared';
import { ValidationError } from '../../common/errors.js';
import { HEADING_SEARCH_ROWS, buildTemplate, parseWorkbook } from './patient-import.parse.js';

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
  it('reads the template’s own headings', async () => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await buildTemplate()) as unknown as ExcelJS.Buffer);
    const sheet = book.worksheets[0];
    sheet?.addRow(['Synthetic Patient', '9876543210', '', 'F', '', '', '']);
    const bytes = new Uint8Array(await book.xlsx.writeBuffer());

    expect(await okRows(bytes)).toEqual([
      expect.objectContaining({
        row: 2,
        fullName: 'Synthetic Patient',
        phone: '+919876543210',
        sex: 'FEMALE',
      }),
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
      detail: expect.stringMatching(/with "Phone"\./) as string,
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
});

describe('what it refuses whole', () => {
  it('refuses a file that is not a workbook', async () => {
    await expect(parseWorkbook(new TextEncoder().encode('name,phone\n'))).rejects.toMatchObject({
      detail: 'The file is not an Excel workbook (.xlsx).',
    });
  });

  it('refuses headings with nothing under them', async () => {
    await expect(parseWorkbook(await workbook(['Full name', 'Phone'], []))).rejects.toMatchObject({
      detail: 'The sheet has headings but no patients under them.',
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
