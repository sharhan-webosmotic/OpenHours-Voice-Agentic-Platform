import { addDays } from '@clinicai/shared';
import type { ReportWeek, WeekFigures, WeeklyReport } from './weekly-report.figures.js';

/**
 * The weekly report as an email (D-048), for a clinic owner who is not technical, to be read in
 * a few seconds: which week, a line about the patients behind the numbers, the one figure that
 * matters most set large, and the other two as cards. Real amounts out of the clinic's own totals,
 * so nobody has to work anything out. Nothing to click. Everything else is in the attached PDF,
 * whose words and numbers come from here too.
 *
 * WARM, AND ONLY WHAT IS MEASURED: every figure says whose it is, the AI's or the whole clinic's.
 * It does not say what would have been lost without the AI, or that the clinic was closed, because
 * neither is measured. A quieter week is stated in the same tone as a busy one.
 *
 * Tables and inline styles, because that is what mail apps render, and a plain-text twin. The one
 * style block fits it to a phone. SMALL ENOUGH TO READ WITHOUT SCROLLING: few lines with
 * room around them, rather than many lines close together. Totals only: nothing names a patient.
 */

const escapeHtml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const rupees = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** Paise to "₹84,000", in Indian grouping. */
export const money = (minor: number): string => `₹${rupees.format(Math.round(minor / 100))}`;

const dayOnly = new Intl.DateTimeFormat('en-GB', { day: 'numeric', timeZone: 'UTC' });
const dayMonth = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});
const dayMonthYear = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const onDay = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

/** "14 to 20 December", or "28 December to 3 January" when the week crosses a month. */
const shortWeek = ({ firstDay, lastDay }: ReportWeek): string => {
  const first = onDay(firstDay);
  const last = onDay(lastDay);
  const start = first.getUTCMonth() === last.getUTCMonth() ? dayOnly : dayMonth;
  return `${start.format(first)} to ${dayMonth.format(last)}`;
};

/** The same with the year, and with both years when the week crosses one. */
export const weekLabel = ({ week }: WeeklyReport): string => {
  const first = onDay(week.firstDay);
  const last = onDay(week.lastDay);
  return first.getUTCFullYear() === last.getUTCFullYear()
    ? `${shortWeek(week)} ${String(last.getUTCFullYear())}`
    : `${dayMonthYear.format(first)} to ${dayMonthYear.format(last)}`;
};

const plural = (count: number, one: string, many: string): string =>
  `${String(count)} ${count === 1 ? one : many}`;

/** "57 fewer", "₹3,000 more" or "No change", against the week before. */
const difference = (
  now: number,
  before: number,
  show: (value: number) => string,
  lower: string,
): string => {
  if (now === before) {
    return 'No change';
  }
  return now > before ? `${show(now - before)} more` : `${show(before - now)} ${lower}`;
};

/** The same with the percentage: "57 fewer (41%)". */
export const change = (
  now: number,
  before: number,
  show: (value: number) => string = String,
  lower = 'fewer',
): string => {
  const words = difference(now, before, show, lower);
  // A percentage of nothing means nothing, and one that rounds to 0 says the opposite of a change.
  const percent = before === 0 ? 0 : Math.round((Math.abs(now - before) / before) * 100);
  return percent === 0 ? words : `${words} (${String(percent)}%)`;
};

export const TITLE = 'Weekly Performance Report';

export const greeting = (report: WeeklyReport): string => `Dear ${report.clinicName} team,`;

/** The PDF's opening: what happened, one sentence per fact, and no sentence for a fact there is not. */
export const summary = (report: WeeklyReport): string => {
  const now = report.current;
  const opening = `Here is the summary of your AI receptionist’s work for ${weekLabel(report)}.`;
  if (now.callsAnswered === 0 && now.aiBookings === 0 && now.aiBilledMinor === 0) {
    return `${opening} It was a quiet week, with no calls answered and no appointments booked.`;
  }
  const [ai] = splitsOf(now)[0].parts;
  const share = now.aiBookings === 0 ? '' : `, which is ${ai.share} of all appointments booked`;
  const work =
    `It answered ${plural(now.callsAnswered, 'call', 'calls')} and booked ` +
    `${plural(now.aiBookings, 'appointment', 'appointments')}${share}.`;
  return now.aiBilledMinor > 0
    ? `${opening} ${work} Completed visits from its bookings were billed at ${money(now.aiBilledMinor)}.`
    : `${opening} ${work}`;
};

export type DayBar = {
  readonly day: string;
  readonly count: number;
  readonly before: number;
  /** 0 to 1, against the busiest day of the two weeks. */
  readonly height: number;
  readonly beforeHeight: number;
};

const shortDay = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const longDay = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' });
const dayOf = (report: WeeklyReport, index: number): Date =>
  onDay(addDays(report.week.firstDay, index));

export const dayBars = (report: WeeklyReport): readonly DayBar[] => {
  const most = Math.max(...report.callsByDay, ...report.previousCallsByDay, 1);
  return report.callsByDay.map((count, index) => {
    const before = report.previousCallsByDay[index] ?? 0;
    return {
      day: shortDay.format(dayOf(report, index)),
      count,
      before,
      height: count / most,
      beforeHeight: before / most,
    };
  });
};

/** The busiest day, named only when one day was: a tie has no busiest day. */
export const dayLine = (report: WeeklyReport): string => {
  const most = Math.max(...report.callsByDay, 0);
  if (most === 0) {
    return 'No calls were answered during the week.';
  }
  const busiest = report.callsByDay.flatMap((count, index) => (count === most ? [index] : []));
  const [only] = busiest;
  return only !== undefined && busiest.length === 1
    ? `${longDay.format(dayOf(report, only))} was the busiest day, with ${plural(most, 'call', 'calls')}.`
    : `The busiest days had ${plural(most, 'call', 'calls')} each.`;
};

export type SplitPart = {
  readonly label: string;
  readonly count: number;
  /** The count as it is written: a number, or an amount of money. */
  readonly value: string;
  readonly share: string;
  readonly colour: string;
};
export type Split = {
  readonly title: string;
  readonly total: number;
  readonly value: string;
  readonly parts: readonly [SplitPart, SplitPart];
};

/** Whole percentages that add up to 100, and never "0%" or "100%" for a part that is not. */
const sharesOf = (ai: number, total: number): readonly [string, string] => {
  if (ai > 0 && ai < total && ai / total < 0.005) {
    return ['under 1%', 'over 99%'];
  }
  if (ai < total && ai / total >= 0.995) {
    return ['over 99%', 'under 1%'];
  }
  const share = total === 0 ? 0 : Math.round((ai / total) * 100);
  return [`${String(share)}%`, `${String(total === 0 ? 0 : 100 - share)}%`];
};

const splitFrom = (
  title: string,
  ai: number,
  total: number,
  show: (value: number) => string,
): Split => {
  const [aiShare, deskShare] = sharesOf(ai, total);
  const desk = total - ai;
  return {
    title,
    total,
    value: show(total),
    parts: [
      {
        label: 'AI receptionist',
        count: ai,
        value: show(ai),
        share: aiShare,
        colour: COLOURS.accent,
      },
      {
        label: 'Front desk',
        count: desk,
        value: show(desk),
        share: deskShare,
        colour: COLOURS.quiet,
      },
    ],
  };
};

/** The clinic's own totals for the week, and who they came from: appointments, then money. */
export const splitsOf = (now: WeekFigures): readonly [Split, Split] => [
  splitFrom('All appointments booked', now.aiBookings, now.aiBookings + now.deskBookings, String),
  splitFrom('Total amount billed', now.aiBilledMinor, now.totalBilledMinor, money),
];

/** What the chart's two colours are: this report's week by its dates, then the one before. */
export const dayKey = (report: WeeklyReport): readonly [string, string] => [
  shortWeek(report.week),
  'Previous week',
];

/** Whether anything needs a person, said plainly both ways. */
export const attentionLine = ({ needAttention }: WeeklyReport): string =>
  needAttention === 0
    ? 'No calls were missed or flagged for follow-up during the week.'
    : `${plural(needAttention, 'call was', 'calls were')} missed, cut short or flagged by the AI ` +
      'receptionist, and may need a follow-up.';

export const SECTIONS = {
  attention: 'Needs your attention',
  days: 'Calls answered by AI, day by day',
  split: 'Your clinic’s totals by source',
} as const;

export const CLOSING = 'Thank you for trusting ClinicAI with your patients’ calls.';
export const SIGN_OFF = ['Kind regards,', 'The ClinicAI Team'] as const;

export const FOOTNOTE =
  'Amount billed is the total of bills for visits completed during the week, including visits ' +
  'booked in earlier weeks. This report contains totals only. It does not include patient names ' +
  'or phone numbers.';

export const WEEK_LABEL = 'Report for the week of';
const ATTACHED = 'The full report is in the attached PDF.';
const EMAIL_FOOTNOTE =
  'The amount billed is for visits completed during the week, including those booked earlier.';

export type Opening = { readonly headline: string; readonly support: string };

/** The people behind the numbers, in words that are true of any week with calls or bookings. */
export const openingOf = ({ current: now }: WeeklyReport): Opening => ({
  headline:
    now.callsAnswered > 0
      ? 'Your patients reached out. Your AI receptionist was there for them.'
      : now.aiBookings > 0 || now.aiBilledMinor > 0
        ? 'Your AI receptionist kept working for your clinic.'
        : 'It was a quiet week for your AI receptionist.',
  support:
    now.aiBookings > 0
      ? 'Behind these numbers are people who needed a doctor and got an appointment.'
      : '',
});

export type Result = {
  readonly label: string;
  readonly value: string;
  /** The clinic's own total beside it: "of ₹78,790", or nothing when there is none. */
  readonly outOf: string;
  /** The AI's part of that total beside the number: "38% of total", or nothing. */
  readonly share: string;
  /** The same in full, for the PDF and plain text, or how the number came about. */
  readonly context: string;
  /** The same part, 0 to 100, or null when there is no total. */
  readonly filled: number | null;
  readonly change: string;
  /** The PDF's longer version: the change with its percentage, and the week before's number. */
  readonly changeInFull: string;
  readonly before: string;
  /** 1 up, -1 down, 0 the same: which way the arrow points. Never good or bad. */
  readonly direction: number;
};

/**
 * The three results, the one to set large first: the money when there is any, then the bookings,
 * then the calls. The other two are the cards.
 */
export const resultsOf = ({
  current,
  previous,
}: WeeklyReport): readonly [Result, Result, Result] => {
  const [appointments, billed] = splitsOf(current);
  const compared = (
    now: number,
    before: number,
    show: (value: number) => string = String,
    lower = 'fewer',
  ) => ({
    value: show(now),
    change:
      now === before
        ? 'Same as the week before'
        : `${difference(now, before, show, lower)} than the week before`,
    changeInFull: change(now, before, show, lower),
    before: `Previous week: ${show(before)}`,
    direction: Math.sign(now - before),
  });
  const partOf = ({ total, value, parts: [ai] }: Split, whole: string, none: string) => ({
    outOf: total === 0 ? '' : `of ${value}`,
    share: total === 0 ? '' : `${ai.share} of total`,
    context: total === 0 ? none : `${ai.share} of ${whole}`,
    filled: total === 0 ? null : Math.round((ai.count / total) * 100),
  });

  const billing: Result = {
    label: 'Billed from appointments your AI receptionist booked',
    ...compared(current.aiBilledMinor, previous.aiBilledMinor, money, 'less'),
    ...partOf(billed, 'everything your clinic billed', 'Nothing was billed at your clinic'),
  };
  const bookings: Result = {
    label: 'Appointments booked by AI',
    ...compared(current.aiBookings, previous.aiBookings),
    ...partOf(
      appointments,
      'all appointments at your clinic',
      'No appointments were booked at your clinic',
    ),
  };
  const calls: Result = {
    label: 'Calls answered by AI',
    ...compared(current.callsAnswered, previous.callsAnswered),
    outOf: '',
    share: '',
    context: 'Without your front desk picking up',
    filled: null,
  };
  if (current.aiBilledMinor > 0) {
    return [billing, calls, bookings];
  }
  return current.aiBookings > 0 ? [bookings, calls, billing] : [calls, bookings, billing];
};

export const subjectOf = (report: WeeklyReport): string =>
  `Weekly Performance Report | ${report.clinicName} | ${shortWeek(report.week)}`;

/** The design system's colours (docs/design-system.md), as values: mail apps read no variables. */
export const COLOURS = {
  brand: '#214fc2',
  accent: '#356ae6',
  soft: '#c3d2f8',
  ink: '#17264b',
  muted: '#64728f',
  quiet: '#8d98ae',
  border: '#e6eaf4',
  panel: '#f6f7fc',
  highlight: '#e4ebfc',
  page: '#f3f5fd',
  white: '#ffffff',
} as const;

/** One colour whichever way it points: a quieter week is not a fault. */
const arrow = (direction: number): string =>
  direction === 0
    ? ''
    : `<span style="color:${COLOURS.accent};">${direction > 0 ? '&#9650;' : '&#9660;'}</span> `;

/** One result as a sentence, for the plain-text email. */
const resultLine = ({ label, value, outOf, context, change: changed }: Result): string =>
  `${label}: ${value}${outOf === '' ? '' : ` ${outOf}`}. ${context}. ${changed}.`;

/** The AI's part of the clinic's total. The same height when there is none, so cards line up. */
const partBar = (filled: number | null, height: number, rest: string): string => {
  const box = `height="${String(height)}" style="font-size:0;line-height:0;`;
  const cell = (width: number, colour: string): string =>
    width === 0 ? '' : `<td width="${String(width)}%" ${box}background:${colour};">&nbsp;</td>`;
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:12px 0;border-radius:${String(height / 2)}px;overflow:hidden;"><tr>` +
    (filled === null
      ? `<td ${box}">&nbsp;</td>`
      : cell(filled, COLOURS.accent) + cell(100 - filled, rest)) +
    `</tr></table>`
  );
};

/** Whose it is, the number with its share at the far side, the bar, and the difference. */
const resultBlock = (
  result: Result,
  size: { readonly number: number; readonly outOf: number; readonly bar: number },
  rest: string,
): string =>
  `<div class="label" style="font-size:14px;line-height:1.4;font-weight:bold;">${escapeHtml(result.label)}</div>` +
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px;"><tr>` +
  `<td class="row" valign="bottom" style="line-height:1.25;"><span style="font-size:${String(size.number)}px;font-weight:bold;color:${COLOURS.brand};">${escapeHtml(result.value)}</span>` +
  (result.outOf === ''
    ? ''
    : ` <span style="font-size:${String(size.outOf)}px;font-weight:bold;white-space:nowrap;">${escapeHtml(result.outOf)}</span>`) +
  `</td><td class="row" align="right" valign="bottom" style="font-size:13px;line-height:1.7;white-space:nowrap;">${result.share === '' ? '&nbsp;' : escapeHtml(result.share)}</td></tr></table>` +
  partBar(result.filled, size.bar, rest) +
  `<div style="font-size:13px;line-height:1.5;">${arrow(result.direction)}${escapeHtml(result.change)}</div>`;

/** The figure that matters most, set large. */
const mainFigure = (result: Result): string =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="box" bgcolor="${COLOURS.highlight}" style="background:${COLOURS.highlight};border-radius:12px;padding:18px 20px;">` +
  `${resultBlock(result, { number: 30, outOf: 17, bar: 8 }, COLOURS.white)}</td></tr></table>`;

const card = (result: Result): string =>
  `<td class="box" width="48%" valign="top" style="background:${COLOURS.white};border:1px solid ${COLOURS.border};border-radius:12px;padding:16px 20px;">` +
  `${resultBlock(result, { number: 24, outOf: 15, bar: 6 }, COLOURS.highlight)}</td>`;

export const renderHtml = (report: WeeklyReport): string => {
  const opening = openingOf(report);
  const [main, second, third] = resultsOf(report);

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(subjectOf(report))}</title>
<style>@media (max-width:560px){.pad{padding-left:18px!important;padding-right:18px!important}.box{padding:14px!important}.row{display:block!important;width:auto!important;text-align:left!important}.week{padding:12px 0 0!important}.label{min-height:39px}}</style></head>
<body style="margin:0;padding:0;background:${COLOURS.page};">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(resultLine(main))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOURS.page};"><tr><td align="center" style="padding:16px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:${COLOURS.white};border:1px solid ${COLOURS.border};border-radius:12px;overflow:hidden;font-family:'Segoe UI',Arial,Helvetica,sans-serif;color:${COLOURS.ink};text-align:left;">
<tr><td class="pad" bgcolor="${COLOURS.brand}" style="background:${COLOURS.brand};padding:20px 28px;color:${COLOURS.white};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td class="row" style="color:${COLOURS.white};"><div style="font-size:12px;line-height:1.4;font-weight:bold;">ClinicAI</div>
<h1 style="margin:2px 0 0;font-size:19px;line-height:1.3;font-weight:bold;color:${COLOURS.white};">${escapeHtml(TITLE)}</h1>
<div style="font-size:13px;line-height:1.5;">${escapeHtml(report.clinicName)}</div></td>
<td class="row week" align="right" style="padding-left:12px;"><div style="display:inline-block;background:${COLOURS.white};border-radius:8px;padding:7px 12px;text-align:left;font-size:14px;line-height:1.4;font-weight:bold;color:${COLOURS.brand};"><span style="font-size:12px;font-weight:normal;color:${COLOURS.ink};">${WEEK_LABEL}</span><br>${escapeHtml(weekLabel(report))}</div></td></tr></table></td></tr>
<tr><td class="pad" style="padding:22px 28px;">
<p style="margin:0 0 10px;font-size:14px;line-height:1.5;">${escapeHtml(greeting(report))}</p>
<h2 style="margin:0;font-size:17px;line-height:1.4;font-weight:bold;">${escapeHtml(opening.headline)}</h2>
${opening.support === '' ? '' : `<p style="margin:4px 0 0;font-size:14px;line-height:1.5;color:${COLOURS.muted};">${escapeHtml(opening.support)}</p>`}
<div style="height:18px;font-size:0;line-height:0;">&nbsp;</div>
${mainFigure(main)}
<div style="height:16px;font-size:0;line-height:0;">&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${card(second)}<td width="4%" style="font-size:0;line-height:0;">&nbsp;</td>${card(third)}</tr></table>
<p style="margin:20px 0 0;font-size:14px;line-height:1.6;">${escapeHtml(ATTACHED)}<br>${escapeHtml(SIGN_OFF[0])} <strong>${escapeHtml(SIGN_OFF[1])}</strong></p></td></tr>
<tr><td class="pad" style="padding:12px 28px;background:${COLOURS.panel};border-top:1px solid ${COLOURS.border};font-size:12px;line-height:1.5;color:${COLOURS.muted};">${escapeHtml(EMAIL_FOOTNOTE)}</td></tr>
</table></td></tr></table></body></html>`;
};

export const renderText = (report: WeeklyReport): string => {
  const opening = openingOf(report);
  return [
    `${TITLE}: ${report.clinicName}`,
    `${WEEK_LABEL} ${weekLabel(report)}`,
    '',
    greeting(report),
    '',
    opening.headline,
    ...(opening.support === '' ? [] : [opening.support]),
    '',
    ...resultsOf(report).map(resultLine),
    '',
    ATTACHED,
    '',
    ...SIGN_OFF,
    '',
    EMAIL_FOOTNOTE,
  ].join('\n');
};
