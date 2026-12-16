import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  OPEN_COLUMN,
  OPEN_LABEL,
  buildAppointments,
  buildCalls,
  buildPatients,
} from './reports.documents.js';
import type { ReportDocument } from './reports.schemas.js';
import { renderReportXlsx, sheetColumns } from './reports.xlsx.js';

/** The Excel export (D-029): one value per column, from the same document as the PDF. */

const ZONE = 'Asia/Kolkata';
const IDS = ['018f0000-0000-7000-8000-000000000001', '018f0000-0000-7000-8000-000000000002'];

const appointments = (): ReportDocument => ({
  type: 'appointments',
  title: 'Appointments report',
  clinicName: 'Synthetic Clinic',
  from: '2026-11-01',
  to: '2026-11-30',
  rangeLabel: '01 Nov 2026 to 30 Nov 2026',
  timeZone: ZONE,
  generatedAt: '2026-11-30T06:00:00.000Z',
  generatedAtLabel: '30 Nov 2026, 11:30 am',
  summary: [
    { label: 'Appointments', value: '2' },
    { label: 'Amount charged', value: 'Rs 1,250.50' },
  ],
  columns: [
    { key: 'date', label: 'Appointment', width: 1.3, secondary: 'time' },
    { key: 'patient', label: 'Patient', width: 2, secondary: 'phone' },
    { key: 'status', label: 'Status', width: 1.1 },
    { key: 'amount', label: 'Payment', width: 1.1, secondary: 'paidBy' },
    { key: OPEN_COLUMN, label: 'Action', width: 0.8 },
  ],
  rows: [
    {
      date: '29 Nov 2026',
      time: '10:00 am',
      patient: 'Synthetic Patient One',
      phone: '+91 98765 43210',
      status: 'Visited',
      amount: 'Rs 1,250.50',
      paidBy: 'UPI',
      [OPEN_COLUMN]: OPEN_LABEL,
    },
    {
      date: '30 Nov 2026',
      time: '2:30 pm',
      // A name the caller spoke, shaped like a formula: it must stay text.
      patient: '=HYPERLINK("http://evil.test")',
      phone: '+91 98765 43211',
      status: 'Pending',
      amount: '',
      paidBy: '',
      [OPEN_COLUMN]: OPEN_LABEL,
    },
  ],
  rowIds: IDS,
  groups: [
    { label: 'Dr Synthetic A', detail: '1 appointment', rowCount: 1 },
    { label: 'Dr Synthetic B', detail: '1 appointment', rowCount: 1 },
  ],
  rowCount: 2,
  truncated: false,
});

const read = async (file: Buffer): Promise<ExcelJS.Workbook> => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(new Uint8Array(file).buffer);
  return workbook;
};

/** The heading row, found by its first heading, and the rows under it. */
const table = (sheet: ExcelJS.Worksheet, first: string): ExcelJS.CellValue[][] => {
  let heading = 0;
  sheet.eachRow((row, number) => {
    if (heading === 0 && row.getCell(1).value === first) {
      heading = number;
    }
  });
  const rows: ExcelJS.CellValue[][] = [];
  for (let number = heading; number <= sheet.rowCount; number += 1) {
    const row = sheet.getRow(number);
    rows.push(
      Array.from({ length: sheet.columnCount }, (_, index) => row.getCell(index + 1).value),
    );
  }
  return rows;
};

describe('the Excel export', () => {
  it('gives every value a column of its own, with the doctor first and no action column', async () => {
    const workbook = await read(await renderReportXlsx(appointments()));
    const sheet = workbook.getWorksheet('Report');
    if (sheet === undefined) {
      throw new Error('no Report sheet');
    }
    const [heading, first, second] = table(sheet, 'Doctor');

    expect(heading).toEqual([
      'Doctor',
      'Date',
      'Time',
      'Patient',
      'Phone',
      'Status',
      'Amount (Rs)',
      'Paid by',
    ]);
    expect(first).toEqual([
      'Dr Synthetic A',
      '29 Nov 2026',
      '10:00 am',
      'Synthetic Patient One',
      '+91 98765 43210',
      'Visited',
      1250.5,
      'UPI',
    ]);
    expect(second?.[0]).toBe('Dr Synthetic B');
    // Not billed stays blank, never a made-up zero.
    expect(second?.[6]).toBe('');
  });

  it('keeps a value shaped like a formula as text', async () => {
    const workbook = await read(await renderReportXlsx(appointments()));
    const sheet = workbook.getWorksheet('Report');
    if (sheet === undefined) {
      throw new Error('no Report sheet');
    }
    const [, , second] = table(sheet, 'Doctor');
    expect(second?.[3]).toBe('=HYPERLINK("http://evil.test")');
  });

  it('writes no link: the appointment ids stay out of the file', async () => {
    const file = await renderReportXlsx(appointments());
    const workbook = await read(file);
    const sheet = workbook.getWorksheet('Report');
    sheet?.eachRow((row) => {
      row.eachCell((cell) => {
        expect(cell.hyperlink).toBeUndefined();
      });
    });
    expect(sheetColumns(appointments()).map((column) => column.key)).not.toContain(OPEN_COLUMN);
  });

  it('puts the summary on a sheet of its own', async () => {
    const workbook = await read(await renderReportXlsx(appointments()));
    const summary = workbook.getWorksheet('Summary');
    expect(summary?.getCell(4, 1).value).toBe('Appointments');
    expect(summary?.getCell(5, 2).value).toBe('Rs 1,250.50');
  });

  it('names every value of every report with a heading of its own', () => {
    const reports = [
      buildPatients([], { booked: [], attended: [] }, ZONE, '2026-11-30'),
      buildAppointments([], new Map(), ZONE),
      buildCalls([], new Map(), ZONE),
    ];
    for (const built of reports) {
      const document = { ...appointments(), columns: [...built.columns], groups: undefined };
      const columns = sheetColumns(document);
      const values = built.columns
        .filter((column) => column.key !== OPEN_COLUMN)
        .flatMap((column) =>
          column.secondary === undefined ? [column.key] : [column.key, column.secondary],
        );

      expect(columns.map((column) => column.key)).toEqual(values);
      // A heading never falls back to a bare key, and no two say the same.
      for (const column of columns) {
        expect(column.label).not.toBe(column.key);
      }
      expect(new Set(columns.map((column) => column.label)).size).toBe(columns.length);
    }
  });

  it('still writes a report with no rows', async () => {
    const empty: ReportDocument = {
      ...appointments(),
      rows: [],
      rowIds: [],
      groups: [],
      rowCount: 0,
    };
    const workbook = await read(await renderReportXlsx(empty));
    expect(workbook.getWorksheet('Report')).toBeDefined();
  });
});
