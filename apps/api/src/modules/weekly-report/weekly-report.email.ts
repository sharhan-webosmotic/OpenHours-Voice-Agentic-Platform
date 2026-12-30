import { addDays } from '@clinicai/shared';
import { LOGO_CID } from '../../email/logo.js';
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

const indian = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** Paise to "₹84,000", in Indian grouping. */
export const money = (minor: number): string => `₹${indian.format(Math.round(minor / 100))}`;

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

/** "57 fewer (41%)", "₹3,000 more (4%)" or "No change", against the week before. */
export const change = (
  now: number,
  before: number,
  show: (value: number) => string = String,
  lower = 'fewer',
): string => {
  if (now === before) {
    return 'No change';
  }
  const words = now > before ? `${show(now - before)} more` : `${show(before - now)} ${lower}`;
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
    return `${opening} It was a quiet week, with no calls answered and no visits from its bookings.`;
  }
  const [ai] = splitsOf(now)[0].parts;
  const total = now.aiBookings + now.deskBookings;
  const share = now.aiBookings === 0 ? '' : ` (${ai.share})`;
  const work =
    `It answered ${plural(now.callsAnswered, 'call', 'calls')}. ` +
    (total === 0
      ? 'There were no appointments during the week.'
      : `Of the week’s ${plural(total, 'appointment', 'appointments')}, ` +
        `it had booked ${String(now.aiBookings)}${share}.`);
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
  splitFrom('All appointments', now.aiBookings, now.aiBookings + now.deskBookings, String),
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
  'Appointments and amounts are for visits during the week, including those booked earlier, as on ' +
  'the Reports page of your dashboard. This report contains totals only. It does not include patient names ' +
  'or phone numbers.';

export const WEEK_LABEL = 'Report for the week of';
const ATTACHED = 'The full report is in the attached PDF.';
const EMAIL_FOOTNOTE =
  'Appointments and amounts are for visits during the week, including those booked earlier.';

/** The line the email and the PDF open with: people writing to people, and true of the week. */
export const openingOf = ({ current: now }: WeeklyReport): string => {
  if (now.callsAnswered > 0) {
    return 'It was a pleasure taking care of your patients’ calls last week.';
  }
  return now.aiBookings > 0 || now.aiBilledMinor > 0
    ? 'It was a pleasure helping your clinic last week.'
    : 'It was a quiet week for your AI receptionist.';
};

/** "177 minutes", to the nearest minute, or nothing when no time was recorded. */
const talkTime = (seconds: number): string => {
  if (seconds === 0) {
    return '';
  }
  const minutes = Math.round(seconds / 60);
  return minutes === 0
    ? 'under 1 minute'
    : `${indian.format(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}`;
};

export type Result = {
  readonly label: string;
  readonly value: string;
  /** The clinic's own total beside it, "of ₹78,790", or what the number counts. */
  readonly outOf: string;
  /** The AI's part of that total beside the number: "38% of total", or the calls' minutes. */
  readonly share: string;
  /** The same in full, for the PDF and plain text, or how the number came about. */
  readonly context: string;
  /** The same part, 0 to 100, or null when there is no total. */
  readonly filled: number | null;
  /** The PDF only: the change with its percentage, and the week before's number. */
  readonly change: string;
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
    change: change(now, before, show, lower),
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
      'There were no appointments at your clinic',
    ),
  };
  const minutes = talkTime(current.callSeconds);
  const calls: Result = {
    label: 'Calls answered by AI',
    ...compared(current.callsAnswered, previous.callsAnswered),
    outOf: current.callsAnswered === 1 ? 'call' : 'calls',
    share: minutes,
    context: minutes === '' ? 'Without your front desk picking up' : minutes,
    filled: null,
  };
  if (current.aiBilledMinor > 0) {
    return [billing, calls, bookings];
  }
  return current.aiBookings > 0 ? [bookings, calls, billing] : [calls, bookings, billing];
};

export const subjectOf = (report: WeeklyReport): string =>
  `Weekly Performance Report | ${report.clinicName} | ${shortWeek(report.week)}`;

/**
 * The clinic dashboard's theme (apps/clinic-web/src/styles/tokens.css), as values: mail apps read
 * no variables. A change to the theme there is made here too.
 */
export const COLOURS = {
  navy: '#0a2540',
  brand: '#0a649f',
  accent: '#0b78bd',
  soft: '#cfe4f4',
  ink: '#0b1a2c',
  muted: '#475467',
  quiet: '#8a94a6',
  border: '#e4e7ec',
  panel: '#f8f9fb',
  highlight: '#e3f0f9',
  page: '#f2f4f7',
  white: '#ffffff',
} as const;

/** The dashboard's brand gradient, dark to light: where each colour sits, 0 to 1. */
export const BRAND_GRADIENT = [
  [0, '#06101c'],
  [0.42, COLOURS.navy],
  [0.78, '#08507f'],
  [1, COLOURS.accent],
] as const;

/** One result as a sentence, for the plain-text email. */
const resultLine = ({ label, value, outOf, context }: Result): string =>
  `${label}: ${value}${outOf === '' ? '' : ` ${outOf}`}. ${context}.`;

/** The AI's part of the clinic's total, for a number that has one. */
const partBar = (filled: number | null, height: number, rest: string): string => {
  if (filled === null) {
    return '';
  }
  const cell = (width: number, colour: string): string =>
    width === 0
      ? ''
      : `<td width="${String(width)}%" height="${String(height)}" style="font-size:0;line-height:0;background:${colour};">&nbsp;</td>`;
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;border-radius:${String(height / 2)}px;overflow:hidden;"><tr>` +
    `${cell(filled, COLOURS.accent)}${cell(100 - filled, rest)}</tr></table>`
  );
};

/** Whose it is, the number with its share at the far side, and the bar. */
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
  partBar(result.filled, size.bar, rest);

/** The figure that matters most, set large. */
const mainFigure = (result: Result): string =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="box" bgcolor="${COLOURS.highlight}" style="background:${COLOURS.highlight};border-radius:12px;padding:18px 20px;">` +
  `${resultBlock(result, { number: 30, outOf: 17, bar: 8 }, COLOURS.white)}</td></tr></table>`;

const card = (result: Result): string =>
  `<td class="box" width="48%" valign="top" style="background:${COLOURS.white};border:1px solid ${COLOURS.border};border-radius:12px;padding:16px 20px;">` +
  `${resultBlock(result, { number: 24, outOf: 15, bar: 6 }, COLOURS.highlight)}</td>`;

/** The mark. Its name is written beside it, so it says nothing itself to a screen reader. */
const LOGO = `<img src="cid:${LOGO_CID}" width="44" height="44" alt="" style="display:block;border:0;">`;

const GRADIENT_CSS = `linear-gradient(110deg,${BRAND_GRADIENT.map(
  ([at, colour]) => `${colour} ${String(at * 100)}%`,
).join(',')})`;

/** Who it is from, in words only: the mark is at the top. */
const signature = (): string =>
  `<div style="margin-top:18px;padding-top:16px;border-top:1px solid ${COLOURS.border};">` +
  `<div style="font-size:13px;line-height:1.5;color:${COLOURS.muted};">${escapeHtml(SIGN_OFF[0])}</div>` +
  `<div style="font-size:15px;line-height:1.4;font-weight:bold;">${escapeHtml(SIGN_OFF[1])}</div></div>`;

export const renderHtml = (report: WeeklyReport): string => {
  const [main, second, third] = resultsOf(report);

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(subjectOf(report))}</title>
<style>@media (max-width:560px){.pad{padding-left:18px!important;padding-right:18px!important}.box{padding:14px!important}.row{display:block!important;white-space:normal!important;width:auto!important;text-align:left!important}.week{padding:12px 0 0!important}.label{min-height:39px}}</style></head>
<body style="margin:0;padding:0;background:${COLOURS.page};">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(resultLine(main))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOURS.page};"><tr><td align="center" style="padding:16px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:${COLOURS.white};border:1px solid ${COLOURS.border};border-radius:12px;overflow:hidden;font-family:Inter,'Segoe UI',Arial,Helvetica,sans-serif;color:${COLOURS.ink};text-align:left;">
<tr><td class="pad" bgcolor="${COLOURS.navy}" style="background-color:${COLOURS.navy};background-image:${GRADIENT_CSS};padding:20px 28px;color:${COLOURS.white};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td class="row"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="44" valign="middle" style="padding-right:14px;">${LOGO}</td>
<td valign="middle" style="color:${COLOURS.white};"><div style="font-size:13px;line-height:1.4;font-weight:bold;">Clinic<span style="color:${COLOURS.soft};">AI</span></div>
<h1 style="margin:1px 0 0;font-size:19px;line-height:1.3;font-weight:bold;color:${COLOURS.white};">${escapeHtml(TITLE)}</h1>
<div style="font-size:13px;line-height:1.5;">${escapeHtml(report.clinicName)}</div></td></tr></table></td>
<td class="row week" align="right" style="padding-left:12px;"><div style="display:inline-block;background:${COLOURS.white};border-radius:10px;padding:7px 12px;text-align:left;font-size:14px;line-height:1.4;font-weight:bold;color:${COLOURS.brand};"><span style="font-size:12px;font-weight:normal;color:${COLOURS.ink};">${WEEK_LABEL}</span><br>${escapeHtml(weekLabel(report))}</div></td></tr></table></td></tr>
<tr><td class="pad" style="padding:22px 28px;">
<p style="margin:0 0 10px;font-size:14px;line-height:1.5;">${escapeHtml(greeting(report))}</p>
<h2 style="margin:0;font-size:17px;line-height:1.4;font-weight:bold;">${escapeHtml(openingOf(report))}</h2>
<div style="height:18px;font-size:0;line-height:0;">&nbsp;</div>
${mainFigure(main)}
<div style="height:16px;font-size:0;line-height:0;">&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${card(second)}<td width="4%" style="font-size:0;line-height:0;">&nbsp;</td>${card(third)}</tr></table>
<p style="margin:20px 0 0;font-size:14px;line-height:1.6;">${escapeHtml(ATTACHED)}</p>
${signature()}</td></tr>
<tr><td class="pad" style="padding:12px 28px;background:${COLOURS.panel};border-top:1px solid ${COLOURS.border};font-size:12px;line-height:1.5;color:${COLOURS.muted};">${escapeHtml(EMAIL_FOOTNOTE)}</td></tr>
</table></td></tr></table></body></html>`;
};

export const renderText = (report: WeeklyReport): string =>
  [
    `${TITLE}: ${report.clinicName}`,
    `${WEEK_LABEL} ${weekLabel(report)}`,
    '',
    greeting(report),
    '',
    openingOf(report),
    '',
    ...resultsOf(report).map(resultLine),
    '',
    ATTACHED,
    '',
    ...SIGN_OFF,
    '',
    EMAIL_FOOTNOTE,
  ].join('\n');
