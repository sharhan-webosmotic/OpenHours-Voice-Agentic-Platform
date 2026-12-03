import { describe, expect, it } from 'vitest';
import { groupReportSummary, REPORT_KPI_OTHER_HEADING } from './report.js';

const appointments = [
  { label: 'Appointments', value: '90' },
  { label: 'First visits', value: '0' },
  { label: 'Follow-ups', value: '90' },
  { label: 'Visited', value: '69' },
  { label: 'Cancelled', value: '10' },
  { label: 'Not visited', value: '4' },
  { label: 'Booked by the AI receptionist', value: '37' },
  { label: 'Amount charged', value: 'Rs 58,680' },
  { label: 'Paid by cash', value: 'Rs 22,550' },
  { label: 'Paid by UPI', value: 'Rs 28,250' },
  { label: 'Paid by card', value: 'Rs 7,880' },
];

describe('grouping a report summary into cards', () => {
  it('groups the appointments summary into appointments, outcomes and payments', () => {
    const cards = groupReportSummary('appointments', appointments);

    expect(cards.map((card) => card.heading)).toEqual(['Appointments', 'Outcomes', 'Payments']);
    expect(cards[1]).toEqual({
      heading: 'Outcomes',
      headline: { label: 'Visited', value: '69' },
      items: [
        { label: 'Cancelled', value: '10', tone: 'danger' },
        { label: 'Not visited', value: '4', tone: 'warning' },
      ],
    });
    expect(cards[2]?.headline).toEqual({ label: 'Amount charged', value: 'Rs 58,680' });
    expect(cards[2]?.items.map((item) => item.label)).toEqual([
      'Paid by cash',
      'Paid by UPI',
      'Paid by card',
    ]);
  });

  it('keeps a zero, which is a figure, and leaves out a figure with no value', () => {
    const cards = groupReportSummary('calls', [
      { label: 'Calls', value: '0' },
      { label: 'Answered', value: '0' },
      { label: 'Average answered call', value: '' },
    ]);

    expect(cards[0]?.headline).toEqual({ label: 'Calls', value: '0' });
    expect(cards[1]?.items).toEqual([]);
  });

  it('drops a card with nothing to show', () => {
    const cards = groupReportSummary('appointments', [{ label: 'Appointments', value: '2' }]);

    expect(cards.map((card) => card.heading)).toEqual(['Appointments']);
  });

  it('shows a figure no card names in a card of its own rather than losing it', () => {
    const cards = groupReportSummary('patients', [
      { label: 'Patients registered', value: '3' },
      { label: 'Something new', value: '7' },
    ]);

    expect(cards.at(-1)).toEqual({
      heading: REPORT_KPI_OTHER_HEADING,
      headline: undefined,
      items: [{ label: 'Something new', value: '7' }],
    });
  });
});
