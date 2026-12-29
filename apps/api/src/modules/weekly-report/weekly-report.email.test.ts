import { describe, expect, it } from 'vitest';
import {
  change,
  attentionLine,
  dayLine,
  money,
  openingOf,
  renderHtml,
  renderText,
  resultsOf,
  splitsOf,
  subjectOf,
  summary,
  weekLabel,
} from './weekly-report.email.js';
import { weekStarting, type WeekFigures, type WeeklyReport } from './weekly-report.figures.js';
import { renderReportPdf } from './weekly-report.pdf.js';

const figures = (over: Partial<WeekFigures> = {}): WeekFigures => ({
  callsAnswered: 42,
  callSeconds: 5_390,
  aiBookings: 18,
  deskBookings: 25,
  aiBilledMinor: 8_400_000,
  totalBilledMinor: 21_000_000,
  ...over,
});

const report = (clinicName = 'Sudhir Heart Care'): WeeklyReport => ({
  clinicName,
  timeZone: 'Asia/Kolkata',
  week: weekStarting('2026-12-14', 'Asia/Kolkata'),
  current: figures(),
  previous: figures({ callsAnswered: 36, aiBookings: 14, aiBilledMinor: 7_200_000 }),
  callsByDay: [4, 9, 7, 6, 8, 5, 3],
  previousCallsByDay: [5, 6, 6, 6, 6, 4, 3],
  needAttention: 2,
});

describe('the weekly report email (D-048)', () => {
  it('writes rupees in Indian grouping', () => {
    expect(money(20_500_000)).toBe('₹2,05,000');
  });

  it('says what changed since the week before, both ways and when nothing did', () => {
    expect(change(18, 14)).toBe('4 more (29%)');
    expect(change(10, 12)).toBe('2 fewer (17%)');
    expect(change(700_000, 1_000_000, money, 'less')).toBe('₹3,000 less (30%)');
    expect(change(3, 0)).toBe('3 more');
    expect(change(1001, 1000)).toBe('1 more');
    expect(change(5, 5)).toBe('No change');
  });

  it('names the week, across a month and a year too', () => {
    const inWeek = (monday: string): WeeklyReport => ({
      ...report(),
      week: weekStarting(monday, 'Asia/Kolkata'),
    });

    expect(weekLabel(inWeek('2026-12-14'))).toBe('14 to 20 December 2026');
    expect(weekLabel(inWeek('2026-11-30'))).toBe('30 November to 6 December 2026');
    expect(weekLabel(inWeek('2026-12-28'))).toBe('28 December 2026 to 3 January 2027');
  });

  it('says which week, and three results with their part of the total and the difference', () => {
    const html = renderHtml(report());
    const text = renderText(report());

    expect(subjectOf(report())).toBe(
      'Weekly Performance Report | Sudhir Heart Care | 14 to 20 December',
    );
    for (const words of [
      '14 to 20 December 2026',
      'Dear Sudhir Heart Care team,',
      'It was a pleasure taking care of your patients’ calls last week.',
      '₹84,000',
      'of ₹2,10,000',
      'of 43',
      'The full report is in the attached PDF.',
    ]) {
      expect(html).toContain(words);
      expect(text).toContain(words);
    }
    expect(html).toContain('40% of total');
    expect(html).toContain('42% of total');
    expect(text).toContain('42% of all appointments at your clinic');
  });

  it('says whose every figure is: the AI’s, and the whole clinic’s beside it', () => {
    const text = renderText(report());

    expect(text).toContain(
      'Billed from appointments your AI receptionist booked: ₹84,000 of ₹2,10,000. 40% of everything your clinic billed.',
    );
    expect(text).toContain('Appointments booked by AI: 18 of 43.');
    expect(text).toContain('Calls answered by AI: 42 calls. 90 minutes.');
  });

  it('says how long the calls ran, to the nearest minute', () => {
    const minutes = (callSeconds: number): string | undefined =>
      resultsOf({ ...report(), current: figures({ callSeconds }) })[1].share;

    expect(minutes(10_606)).toBe('177 minutes');
    expect(minutes(125_000)).toBe('2,083 minutes');
    expect(minutes(60)).toBe('1 minute');
    expect(minutes(20)).toBe('under 1 minute');
    expect(minutes(0)).toBe('');
  });

  it('sets large the strongest thing that is true: the money, the bookings, then the calls', () => {
    const main = (over: Partial<WeekFigures>): string => {
      const [first] = resultsOf({ ...report(), current: figures(over) });
      return first.label;
    };

    expect(main({})).toBe('Billed from appointments your AI receptionist booked');
    expect(main({ aiBilledMinor: 0 })).toBe('Appointments booked by AI');
    expect(main({ aiBilledMinor: 0, aiBookings: 0 })).toBe('Calls answered by AI');
  });

  it('opens with words that are true of the week', () => {
    const opening = (over: Partial<WeekFigures>): string =>
      openingOf({ ...report(), current: figures(over) });

    // Nobody called: it does not say anybody did.
    expect(opening({ callsAnswered: 0 })).toBe('It was a pleasure helping your clinic last week.');
    expect(opening({ callsAnswered: 0, aiBookings: 0, aiBilledMinor: 0 })).toBe(
      'It was a quiet week for your AI receptionist.',
    );
  });

  it('leaves the comparison with the week before to the PDF', () => {
    for (const body of [renderHtml(report()), renderText(report())]) {
      expect(body).not.toMatch(/week before|previous week|more|fewer|less/i);
    }
    expect(resultsOf(report()).map((result) => [result.change, result.before])).toEqual([
      ['₹12,000 more (17%)', 'Previous week: ₹72,000'],
      ['6 more (17%)', 'Previous week: 36'],
      ['4 more (29%)', 'Previous week: 14'],
    ]);
  });

  it('shows the logo once, at the top, and signs off in words', () => {
    const html = renderHtml(report());

    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html.slice(html.indexOf('Kind regards,'))).not.toContain('<img ');
    expect(html).toContain('The ClinicAI Team');
  });

  it('is for reading only: it has nothing to click', () => {
    expect(renderHtml(report())).not.toMatch(/<a |https?:/);
    expect(renderText(report())).not.toMatch(/https?:/);
  });

  it('leaves the longer detail to the PDF', () => {
    for (const body of [renderHtml(report()), renderText(report())]) {
      expect(body).not.toContain('Needs your attention');
      expect(body).not.toContain('day by day');
      expect(body).not.toContain('busiest day');
      expect(body).not.toContain('It answered 42 calls');
    }
    expect(summary(report())).toContain(
      'It answered 42 calls. Of the week’s 43 appointments, it had booked 18 (42%). Completed visits from its bookings were billed at ₹84,000.',
    );
    expect(dayLine(report())).toBe('Tuesday was the busiest day, with 9 calls.');
    expect(attentionLine(report())).toContain('2 calls were missed, cut short or flagged');
    expect(attentionLine({ ...report(), needAttention: 0 })).toBe(
      'No calls were missed or flagged for follow-up during the week.',
    );
  });

  it('never rounds a part of a total to none or all of it', () => {
    const shares = (aiBilledMinor: number) =>
      splitsOf(figures({ aiBilledMinor, totalBilledMinor: 1_000_000 }))[1].parts.map(
        (part) => part.share,
      );

    expect(shares(1_000)).toEqual(['under 1%', 'over 99%']);
    expect(shares(999_000)).toEqual(['over 99%', 'under 1%']);
    expect(shares(0)).toEqual(['0%', '100%']);
    expect(shares(1_000_000)).toEqual(['100%', '0%']);
  });

  it('names no busiest day when two days tie', () => {
    expect(dayLine({ ...report(), callsByDay: [5, 5, 0, 0, 0, 0, 1] })).toBe(
      'The busiest days had 5 calls each.',
    );
  });

  it('claims nothing the data does not show', () => {
    for (const body of [renderHtml(report()), renderText(report())]) {
      expect(body).not.toMatch(/have been missed|was closed|without it|brought in/i);
    }
    const one = figures({ callsAnswered: 1, aiBookings: 1, deskBookings: 3, aiBilledMinor: 0 });
    expect(summary({ ...report(), current: one })).toBe(
      'Here is the summary of your AI receptionist’s work for 14 to 20 December 2026. It answered 1 call. Of the week’s 4 appointments, it had booked 1 (25%).',
    );
  });

  it('says there were no appointments, rather than none of none', () => {
    const calls = figures({ aiBookings: 0, deskBookings: 0, aiBilledMinor: 0 });
    expect(summary({ ...report(), current: calls })).toContain(
      'It answered 42 calls. There were no appointments during the week.',
    );
  });

  it('reads properly in a week with nothing in it', () => {
    const empty: WeeklyReport = {
      ...report(),
      current: figures({
        callsAnswered: 0,
        callSeconds: 0,
        aiBookings: 0,
        deskBookings: 0,
        aiBilledMinor: 0,
        totalBilledMinor: 0,
      }),
      callsByDay: [0, 0, 0, 0, 0, 0, 0],
      needAttention: 0,
    };
    const text = renderText(empty);

    expect(text).toContain('It was a quiet week for your AI receptionist.');
    expect(text).toContain('Calls answered by AI: 0 calls.');
    expect(text).toContain('There were no appointments at your clinic.');
    expect(summary(empty)).toContain('It was a quiet week, with no calls answered');
    expect(renderHtml(empty)).not.toContain('(0%)');
  });

  it('cannot be made to run markup through the clinic’s name', () => {
    const html = renderHtml(report('<script>alert(1)</script> & Co'));

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; Co');
  });

  it('builds a one-page PDF of the same report', async () => {
    // The longest it gets: a name and a summary that wrap, and still one page.
    const pdf = await renderReportPdf(
      report('Shri Venkateshwara Multispeciality Hospital and Diagnostic Research Centre'),
    );

    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
  });
});
