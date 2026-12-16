import { describe, expect, it } from 'vitest';
import { REPORT_KPI_CARDS, reportRangeSchema, type ReportType } from '@clinicai/shared';
import {
  FIRST_VISIT,
  FOLLOW_UP,
  KNOWN_CALLER,
  NEW_CALLER,
  OPEN_COLUMN,
  OPEN_LABEL,
  buildAppointments,
  buildCalls,
  buildPatients,
  visitType,
} from './reports.documents.js';
import {
  formatClock,
  formatDateOfBirth,
  formatDay,
  formatDuration,
  formatPhone,
} from './reports.format.js';
import { appointmentLink, renderReportPdf } from './reports.pdf.js';
import type { ReportColumn, ReportDocument } from './reports.schemas.js';
import type { callsInWindow } from './reports.repository.js';

type CallRow = Awaited<ReturnType<typeof callsInWindow>>[number];

/**
 * Reports (D-029), without a database: the wording, the first-visit rule and the PDF itself.
 * The queries, the permission and the audit row are covered in tests/reports.test.ts.
 */

const ZONE = 'Asia/Kolkata';
const at = (iso: string): Date => new Date(iso);

/**
 * The preview and the PDF group the summary into cards by its labels. A figure no card names
 * would land in a catch-all card, so a renamed or new figure has to be given its card here.
 */
const expectEveryFigureInACard = (
  type: ReportType,
  summary: readonly { readonly label: string }[],
): void => {
  const carded = REPORT_KPI_CARDS[type].flatMap((card) => [
    card.headline,
    ...card.items.map((item) => item.label),
  ]);
  expect(summary.map((item) => item.label).filter((label) => !carded.includes(label))).toEqual([]);
};

describe('report formatting', () => {
  it('writes days and times in the clinic zone, not UTC', () => {
    // 04:30 UTC is 10:00 in Kolkata: the five and a half hour gap the dashboard once showed.
    expect(formatDay(at('2026-11-30T04:30:00Z'), ZONE)).toBe('30 Nov 2026');
    expect(formatClock(at('2026-11-30T04:30:00Z'), ZONE)).toBe('10:00 am');
    // Late evening UTC is already the next day in the clinic.
    expect(formatDay(at('2026-11-30T20:00:00Z'), ZONE)).toBe('01 Dec 2026');
  });

  it('spaces an Indian mobile and leaves any other number as stored', () => {
    expect(formatPhone('+919876543210')).toBe('+91 98765 43210');
    expect(formatPhone('+14155550100')).toBe('+14155550100');
    expect(formatPhone(null)).toBe('');
  });

  it('writes a duration as minutes and seconds', () => {
    expect(formatDuration(245)).toBe('4:05');
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(null)).toBe('');
  });

  it('gives the age a birthday has reached, not the year difference', () => {
    expect(formatDateOfBirth(at('1990-12-15T00:00:00Z'), '2026-11-30')).toBe(
      '15 Dec 1990 (35 yrs)',
    );
    expect(formatDateOfBirth(at('1990-11-30T00:00:00Z'), '2026-11-30')).toBe(
      '30 Nov 1990 (36 yrs)',
    );
  });
});

describe('the report range', () => {
  it('takes a range of up to a year, both days included', () => {
    expect(reportRangeSchema.safeParse({ from: '2026-01-01', to: '2026-12-31' }).success).toBe(
      true,
    );
    expect(reportRangeSchema.safeParse({ from: '2026-11-30', to: '2026-11-30' }).success).toBe(
      true,
    );
  });

  it('refuses an end before the start, a range over a year, and a non-date', () => {
    expect(reportRangeSchema.safeParse({ from: '2026-11-30', to: '2026-11-01' }).success).toBe(
      false,
    );
    expect(reportRangeSchema.safeParse({ from: '2025-01-01', to: '2026-01-02' }).success).toBe(
      false,
    );
    expect(reportRangeSchema.safeParse({ from: 'yesterday', to: '2026-11-01' }).success).toBe(
      false,
    );
  });
});

describe('first visit or follow-up', () => {
  const first = { id: 'a1', startAt: at('2026-10-01T04:30:00Z') };

  it('calls the earliest appointment that was not cancelled the first visit', () => {
    expect(visitType(first, first)).toBe(FIRST_VISIT);
  });

  it('calls every later appointment a follow-up', () => {
    expect(visitType({ id: 'a2', startAt: at('2026-11-01T04:30:00Z') }, first)).toBe(FOLLOW_UP);
  });

  it('calls a cancelled booking before the first visit a first visit, as they were not yet seen', () => {
    expect(visitType({ id: 'a0', startAt: at('2026-09-01T04:30:00Z') }, first)).toBe(FIRST_VISIT);
  });

  it('calls it a first visit when the patient has nothing but cancelled bookings', () => {
    expect(visitType({ id: 'a9', startAt: at('2026-11-01T04:30:00Z') }, undefined)).toBe(
      FIRST_VISIT,
    );
  });
});

describe('building the reports', () => {
  it('writes an appointment row with its visit type and who booked it', () => {
    const built = buildAppointments(
      [
        {
          id: 'a1',
          patientId: 'p1',
          startAt: at('2026-11-30T04:30:00Z'),
          endAt: at('2026-11-30T05:00:00Z'),
          status: 'COMPLETED',
          source: 'VOICE_AGENT',
          createdAt: at('2026-11-29T06:00:00Z'),
          cancellationReason: null,
          rescheduledFromId: null,
          patient: { fullName: 'Synthetic Patient', phone: '+919876543210' },
          doctorId: 'd1',
          doctor: { fullName: 'Dr Synthetic' },
          service: { name: 'Consultation' },
          paymentMode: 'UPI',
          visitCharges: [{ amountMinor: 50_000 }, { amountMinor: 12_050 }],
        },
        {
          id: 'a2',
          patientId: 'p1',
          startAt: at('2026-11-30T08:30:00Z'),
          endAt: at('2026-11-30T09:00:00Z'),
          status: 'CANCELLED',
          source: 'DASHBOARD',
          createdAt: at('2026-11-29T06:00:00Z'),
          cancellationReason: 'Patient travelling',
          rescheduledFromId: null,
          patient: { fullName: 'Synthetic Patient', phone: '+919876543210' },
          doctorId: 'd1',
          doctor: { fullName: 'Dr Synthetic' },
          service: null,
          paymentMode: null,
          visitCharges: [],
        },
      ],
      new Map([['p1', { id: 'a1', startAt: at('2026-11-30T04:30:00Z') }]]),
      ZONE,
    );

    expect(built.rows[0]).toMatchObject({
      date: '30 Nov 2026',
      time: '10:00 am',
      status: 'Visited',
      visitType: FIRST_VISIT,
      bookedBy: 'AI receptionist',
      bookedOn: '29 Nov 2026, 11:30 am',
      phone: '+91 98765 43210',
    });
    expect(built.rows[1]).toMatchObject({
      visitType: FOLLOW_UP,
      status: 'Cancelled',
      notes: 'Cancelled: Patient travelling',
    });
    expect(built.summary).toContainEqual({ label: 'First visits', value: '1' });
    expect(built.summary).toContainEqual({ label: 'Follow-ups', value: '1' });

    // Each row knows its appointment by id alone, and its last cell offers to open it.
    expect(built.rowIds).toEqual(['a1', 'a2']);
    expect(built.rows.map((row) => row[OPEN_COLUMN])).toEqual([OPEN_LABEL, OPEN_LABEL]);
  });

  it('reads appointment, patient, consultation, status, booking, payment, remarks, action, with related values sharing a cell', () => {
    const built = buildAppointments([], new Map(), ZONE);

    expect(
      built.columns.map((column) =>
        column.secondary === undefined ? column.label : `${column.label} (${column.secondary})`,
      ),
    ).toEqual([
      'Appointment (time)',
      'Patient (phone)',
      'Consultation (visitType)',
      'Status',
      'Booking details (bookedOn)',
      'Payment (paidBy)',
      'Remarks',
      'Action',
    ]);
  });

  describe('grouped by doctor', () => {
    const appointment = (id: string, doctorId: string, doctor: string, startAt: string) => ({
      id,
      patientId: 'p1',
      doctorId,
      startAt: at(startAt),
      endAt: at(startAt),
      status: 'CONFIRMED' as const,
      source: 'DASHBOARD' as const,
      createdAt: at('2026-11-01T04:30:00Z'),
      cancellationReason: null,
      rescheduledFromId: null,
      patient: { fullName: 'Synthetic Patient', phone: '+919876543210' },
      doctor: { fullName: doctor },
      service: null,
      paymentMode: null,
      visitCharges: [],
    });

    // As the repository returns them: newest first, the doctors interleaved.
    const newestFirst = [
      appointment('a5', 'd2', 'Dr Beta', '2026-11-30T10:30:00Z'),
      appointment('a4', 'd1', 'Dr Alpha', '2026-11-30T08:30:00Z'),
      appointment('a3', 'd2', 'Dr Beta', '2026-11-29T10:30:00Z'),
      appointment('a2', 'd3', 'Dr Alpha', '2026-11-28T10:30:00Z'),
      appointment('a1', 'd1', 'Dr Alpha', '2026-11-27T10:30:00Z'),
    ];

    it('puts each doctor’s appointments together, newest first, the doctor with the latest first', () => {
      const built = buildAppointments(newestFirst, new Map(), ZONE);

      expect(built.rowIds).toEqual(['a5', 'a3', 'a4', 'a1', 'a2']);
      expect(built.rows.map((row) => row.date)).toEqual([
        '30 Nov 2026',
        '29 Nov 2026',
        '30 Nov 2026',
        '27 Nov 2026',
        '28 Nov 2026',
      ]);
    });

    it('heads each group with the doctor and their count, covering every row once', () => {
      const built = buildAppointments(newestFirst, new Map(), ZONE);

      // Two doctors who share a name are two groups: the group is the doctor, not the name.
      expect(built.groups).toEqual([
        { label: 'Dr Beta', detail: '2 appointments', rowCount: 2 },
        { label: 'Dr Alpha', detail: '2 appointments', rowCount: 2 },
        { label: 'Dr Alpha', detail: '1 appointment', rowCount: 1 },
      ]);
      expect(built.groups?.reduce((sum, group) => sum + group.rowCount, 0)).toBe(built.rows.length);
    });

    it('has no groups when the period has no appointments', () => {
      expect(buildAppointments([], new Map(), ZONE).groups).toEqual([]);
    });
  });

  it('writes each visit’s bill and the period’s totals, and leaves an unbilled visit blank (D-031)', () => {
    const visit = {
      patientId: 'p1',
      endAt: at('2026-11-30T05:00:00Z'),
      source: 'DASHBOARD' as const,
      createdAt: at('2026-11-29T06:00:00Z'),
      cancellationReason: null,
      rescheduledFromId: null,
      patient: { fullName: 'Synthetic Patient', phone: '+919876543210' },
      doctorId: 'd1',
      doctor: { fullName: 'Dr Synthetic' },
      service: { name: 'Consultation' },
    };
    const built = buildAppointments(
      [
        {
          ...visit,
          id: 'a1',
          startAt: at('2026-11-30T04:30:00Z'),
          status: 'COMPLETED',
          paymentMode: 'UPI',
          visitCharges: [{ amountMinor: 50_000 }, { amountMinor: 12_050 }],
        },
        {
          ...visit,
          id: 'a2',
          startAt: at('2026-11-30T06:30:00Z'),
          status: 'COMPLETED',
          paymentMode: 'CASH',
          visitCharges: [{ amountMinor: 70_000 }],
        },
        {
          ...visit,
          id: 'a3',
          startAt: at('2026-11-30T08:30:00Z'),
          status: 'NO_SHOW',
          paymentMode: null,
          visitCharges: [],
        },
      ],
      new Map(),
      ZONE,
    );

    // "Rs", not the rupee sign: the PDF's Helvetica cannot draw it.
    expect(built.rows[0]).toMatchObject({ amount: 'Rs 620.50', paidBy: 'UPI' });
    expect(built.rows[1]).toMatchObject({ amount: 'Rs 700', paidBy: 'Cash' });
    expect(built.rows[2]).toMatchObject({ amount: '', paidBy: '', status: 'Not visited' });
    expect(built.summary).toContainEqual({ label: 'Amount charged', value: 'Rs 1,320.50' });
    expect(built.summary).toContainEqual({ label: 'Paid by UPI', value: 'Rs 620.50' });
    expect(built.summary).toContainEqual({ label: 'Paid by cash', value: 'Rs 700' });
    expect(built.summary).toContainEqual({ label: 'Not visited', value: '1' });
    expectEveryFigureInACard('appointments', built.summary);
  });

  /** A column as `Label (second value's key)`, so the order and the pairs read in one list. */
  const shape = (columns: readonly ReportColumn[]): string[] =>
    columns.map((column) =>
      column.secondary === undefined ? column.label : `${column.label} (${column.secondary})`,
    );

  it('pairs the patients report’s related values in one cell, and keeps the counts and dates apart', () => {
    const built = buildPatients([], { booked: [], attended: [] }, ZONE, '2026-11-30');

    expect(shape(built.columns)).toEqual([
      'Patient (phone)',
      'Contact (email)',
      'Gender and age (dateOfBirth)',
      'Registered on',
      'Bookings',
      'Visits attended',
      'First visit',
      'Last visit',
    ]);
  });

  it('pairs the call logs report’s related values in one cell', () => {
    const built = buildCalls([], new Map(), ZONE);

    expect(shape(built.columns)).toEqual([
      'Call (time)',
      'Patient / contact (phone)',
      'Caller (direction)',
      'Status (outcome)',
      'Duration',
      'Ended',
      'Recording',
      'Linked appointment',
    ]);
  });

  it('writes every value a column or its second line names, in the patients and call logs reports', () => {
    const patients = buildPatients(
      [
        {
          id: 'p1',
          fullName: 'Synthetic Patient',
          phone: '+919876543210',
          contactPhone: null,
          email: null,
          sex: 'FEMALE',
          dateOfBirth: null,
          createdAt: at('2026-11-02T06:00:00Z'),
        },
      ],
      { booked: [], attended: [] },
      ZONE,
      '2026-11-30',
    );
    const calls = buildCalls([call()], new Map(), ZONE);
    expect(patients.rows).toHaveLength(1);
    expect(calls.rows).toHaveLength(1);
    for (const built of [patients, calls]) {
      for (const row of built.rows) {
        for (const column of built.columns) {
          expect(Object.keys(row)).toContain(column.key);
          if (column.secondary !== undefined) {
            expect(Object.keys(row)).toContain(column.secondary);
          }
        }
      }
    }
  });

  it('counts a patient with no visits as not yet seen', () => {
    const built = buildPatients(
      [
        {
          id: 'p1',
          fullName: 'Synthetic Patient',
          phone: '+919876543210',
          contactPhone: null,
          email: null,
          sex: 'FEMALE',
          dateOfBirth: null,
          createdAt: at('2026-11-02T06:00:00Z'),
        },
      ],
      { booked: [], attended: [] },
      ZONE,
      '2026-11-30',
    );

    expect(built.rows[0]).toMatchObject({
      bookings: '0',
      visits: '0',
      sex: 'Female',
      firstVisit: '',
    });
    expect(built.summary).toContainEqual({ label: 'Not yet seen', value: '1' });
    expectEveryFigureInACard('patients', built.summary);
  });

  const call = (overrides: Partial<CallRow> = {}): CallRow => ({
    id: 'c1',
    direction: 'OUTBOUND',
    status: 'COMPLETED',
    outcome: 'BOOKED',
    fromE164: '+918000000000',
    toE164: '+919876543210',
    startedAt: at('2026-11-30T04:30:00Z'),
    endedAt: at('2026-11-30T04:34:05Z'),
    durationSeconds: 245,
    hasRecording: true,
    createdAt: at('2026-11-30T04:30:00Z'),
    appointmentId: null,
    callerName: null,
    patient: null,
    ...overrides,
  });

  it('shows the other party of a call, and an answered call as answered', () => {
    const built = buildCalls([call()], new Map(), ZONE);

    expect(built.rows[0]).toMatchObject({
      direction: 'Outgoing',
      phone: '+91 98765 43210',
      contact: 'Unknown caller',
      status: 'Answered',
      duration: '4:05',
      recording: 'Yes',
    });
    expect(built.summary).toContainEqual({ label: 'Average answered call', value: '4:05' });
    expectEveryFigureInACard('calls', built.summary);
  });

  it('names the caller as Call History does: the patient, else the name given on the call', () => {
    const built = buildCalls(
      [
        call({ id: 'c1', patient: { fullName: 'Synthetic Patient' }, callerName: 'Synthetc' }),
        call({ id: 'c2', callerName: 'Synthetic Caller' }),
        call({ id: 'c3' }),
      ],
      new Map(),
      ZONE,
    );

    expect(built.rows.map((row) => row.contact)).toEqual([
      'Synthetic Patient',
      'Synthetic Caller (name given on the call)',
      'Unknown caller',
    ]);
  });

  it('tags a line that was a patient’s before the call as Patient, and any other as New caller', () => {
    const patientLine = '+919876543210';
    const built = buildCalls(
      [
        // Registered the day before: a patient's call.
        call({ id: 'c1', toE164: patientLine }),
        // Registered by the agent during the call: still a new caller, as Call History says.
        call({ id: 'c2', toE164: '+919876500002' }),
        // Never registered.
        call({ id: 'c3', toE164: '+919876500003' }),
        // An incoming call is tagged by the caller's line, not the clinic's.
        call({ id: 'c4', direction: 'INBOUND', fromE164: patientLine, toE164: '+918000000000' }),
      ],
      new Map([
        [patientLine, at('2026-11-29T04:30:00Z')],
        ['+919876500002', at('2026-11-30T04:32:00Z')],
      ]),
      ZONE,
    );

    expect(built.rows.map((row) => row.caller)).toEqual([
      KNOWN_CALLER,
      NEW_CALLER,
      NEW_CALLER,
      KNOWN_CALLER,
    ]);
    expect(built.summary).toContainEqual({ label: 'Patients / new callers', value: '2 / 2' });
  });
});

describe('the PDF', () => {
  const document = (rows: number): ReportDocument => ({
    type: 'appointments',
    title: 'Appointments report',
    clinicName: 'Synthetic Clinic',
    from: '2026-11-01',
    to: '2026-11-30',
    rangeLabel: '01 Nov 2026 to 30 Nov 2026',
    timeZone: ZONE,
    generatedAt: '2026-11-30T06:00:00.000Z',
    generatedAtLabel: '30 Nov 2026, 11:30 am',
    summary: [{ label: 'Appointments', value: String(rows) }],
    columns: [
      { key: 'patient', label: 'Patient', width: 2 },
      { key: 'visitType', label: 'Visit type', width: 1 },
    ],
    rows: Array.from({ length: rows }, (_, index) => ({
      patient: `Synthetic Patient ${String(index)}`,
      visitType: index % 2 === 0 ? FIRST_VISIT : FOLLOW_UP,
    })),
    rowCount: rows,
    truncated: false,
  });

  it('is a real PDF', async () => {
    const pdf = await renderReportPdf(document(3));
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  const pageCount = (pdf: Buffer): number =>
    pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0;

  it('fits a short report on one page, footer included', async () => {
    // The footer once made pdfkit add two blank pages behind every page.
    expect(pageCount(await renderReportPdf(document(3)))).toBe(1);
  });

  it('runs onto more pages when the rows do, and only as many as the rows need', async () => {
    const pages = pageCount(await renderReportPdf(document(200)));
    // About 25 rows a page: 200 rows is eight or nine pages, never three times that.
    expect(pages).toBeGreaterThan(5);
    expect(pages).toBeLessThan(12);
  });

  describe('two-line cells and doctor groups', () => {
    const grouped = (rows: number, groups: number): ReportDocument => {
      const base = document(rows);
      const size = Math.ceil(rows / groups);
      return {
        ...base,
        columns: [
          { key: 'date', label: 'Appointment', width: 1.3, secondary: 'time' },
          { key: 'patient', label: 'Patient', width: 2, secondary: 'phone' },
          { key: 'service', label: 'Consultation', width: 1.8, secondary: 'visitType' },
        ],
        rows: base.rows.map((row, index) => ({
          ...row,
          date: '30 Nov 2026',
          time: '10:00 am',
          phone: '+91 98765 43210',
          // A blank first value with a second under it, as an unbilled or service-less row has.
          service: index % 3 === 0 ? '' : 'Consultation',
        })),
        groups: Array.from({ length: groups }, (_, index) => {
          const count = Math.min(size, rows - index * size);
          return {
            label: `Dr Synthetic ${String(index)}`,
            detail: `${String(count)} appointments`,
            rowCount: count,
          };
        }),
      };
    };

    it('fits a short grouped report on one page', async () => {
      const pdf = await renderReportPdf(grouped(4, 2));
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(pageCount(pdf)).toBe(1);
    });

    it('runs a long grouped report over pages, about as many as the taller rows need', async () => {
      // Two-line rows are taller, so fewer fit a page than the one-line 200-row report's.
      const pages = pageCount(await renderReportPdf(grouped(200, 5)));
      expect(pages).toBeGreaterThan(5);
      expect(pages).toBeLessThan(20);
    });
  });

  it('draws the full summary as cards and still fits a short report on one page', async () => {
    const full: ReportDocument = {
      ...document(3),
      summary: REPORT_KPI_CARDS.appointments.flatMap((card) => [
        { label: card.headline, value: 'Rs 58,680' },
        ...card.items.map((item) => ({ label: item.label, value: '12' })),
      ]),
    };
    const pdf = await renderReportPdf(full);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pageCount(pdf)).toBe(1);
  });

  describe('the appointment links', () => {
    const ids = ['018f0000-0000-7000-8000-000000000001', '018f0000-0000-7000-8000-000000000002'];
    const linked = (): ReportDocument => ({
      ...document(2),
      columns: [...document(2).columns, { key: OPEN_COLUMN, label: 'Open', width: 0.7 }],
      rows: document(2).rows.map((row) => ({ ...row, [OPEN_COLUMN]: OPEN_LABEL })),
      rowIds: ids,
    });
    const rowLink = (id: string): string => appointmentLink('https://app.clinicai.test', id);
    const uris = (pdf: Buffer): string[] =>
      [...pdf.toString('latin1').matchAll(/\/URI \(([^)]*)\)/g)].map((match) => match[1] ?? '');

    it('links each row to its appointment in the dashboard, by id alone', async () => {
      const pdf = await renderReportPdf(linked(), rowLink);

      expect(pdf.toString('latin1').match(/\/Subtype \/Link/g)).toHaveLength(2);
      expect(uris(pdf)).toEqual(
        ids.map((id) => `https://app.clinicai.test/appointments?open=${id}`),
      );
      // The rows' patient names are printed, but no link carries one.
      expect(uris(pdf).join(' ')).not.toContain('Synthetic');
    });

    it('links nothing when it is given no way to build a link, or the report has no ids', async () => {
      expect(uris(await renderReportPdf(linked()))).toEqual([]);
      expect(uris(await renderReportPdf(document(2), rowLink))).toEqual([]);
    });

    it('builds the link under the dashboard address, with or without a trailing slash', () => {
      expect(appointmentLink('https://app.clinicai.health/', 'a1')).toBe(
        'https://app.clinicai.health/appointments?open=a1',
      );
      expect(appointmentLink('http://app.clinicai.localhost:5173', 'a1')).toBe(
        'http://app.clinicai.localhost:5173/appointments?open=a1',
      );
      // An id is encoded, so it can never become a second parameter or a path.
      expect(appointmentLink('https://app.clinicai.health', 'a1&b=2')).toBe(
        'https://app.clinicai.health/appointments?open=a1%26b%3D2',
      );
    });
  });

  it('still renders a report with no rows', async () => {
    const pdf = await renderReportPdf(document(0));
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });
});
