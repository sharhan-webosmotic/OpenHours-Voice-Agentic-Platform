import { describe, expect, it } from 'vitest';
import {
  change,
  meaning,
  money,
  renderHtml,
  renderText,
  subjectOf,
} from './weekly-report.email.js';
import { weekStarting, type WeekFigures, type WeeklyReport } from './weekly-report.figures.js';
import { renderReportPdf } from './weekly-report.pdf.js';

const figures = (over: Partial<WeekFigures> = {}): WeekFigures => ({
  callsAnswered: 42,
  aiBookings: 18,
  deskBookings: 25,
  aiBilledMinor: 8_400_000,
  ...over,
});

const report = (clinicName = 'Sudhir Heart Care'): WeeklyReport => ({
  clinicName,
  timeZone: 'Asia/Kolkata',
  week: weekStarting('2026-12-14', 'Asia/Kolkata'),
  current: figures(),
  previous: figures({ callsAnswered: 36, aiBookings: 14, aiBilledMinor: 7_200_000 }),
});

describe('the weekly report email (D-047)', () => {
  it('writes rupees in Indian grouping', () => {
    expect(money(20_500_000)).toBe('₹2,05,000');
  });

  it('says what changed since last week, both ways and when nothing did', () => {
    expect(change(18, 14).text).toBe('▲ 4 more than last week');
    expect(change(10, 12).text).toBe('▼ 2 fewer than last week');
    expect(change(5, 5).text).toBe('Same as last week');
  });

  it('leads with the money, says what it means, and splits the week’s appointments', () => {
    const html = renderHtml(report());

    expect(subjectOf(report())).toBe('Your AI receptionist this week: 14 December to 20 December');
    expect(html).toContain('Monday 14 December to Sunday 20 December 2026');
    expect(html).toContain('Your AI receptionist brought in ₹84,000 this week');
    expect(html).toContain(
      'It answered 42 calls while your clinic was closed and booked 18 appointments. Without it, these patients and this money would have been missed.',
    );
    expect(html).toContain("This week's appointments: 43");
    expect(html).toContain('The AI receptionist booked 42% of this week&#39;s appointments.');
    expect(html).toContain('▲ 6 more than last week');
    expect(renderText(report())).toContain('front desk 25, AI receptionist 18');
  });

  it('claims no money it does not have', () => {
    expect(meaning(figures({ aiBilledMinor: 0 }))).not.toContain('money');
    expect(meaning(figures({ aiBilledMinor: 0, aiBookings: 0 }))).toBe(
      'It answered 42 calls while your clinic was closed and booked 0 appointments.',
    );
  });

  it('cannot be made to run markup through the clinic’s name', () => {
    const html = renderHtml(report('<script>alert(1)</script> & Co'));

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; Co');
  });

  it('builds a one-page PDF of the same report', async () => {
    const pdf = await renderReportPdf(report());

    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });
});
