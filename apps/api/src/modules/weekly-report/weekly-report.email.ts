import type { WeekFigures, WeeklyReport } from './weekly-report.figures.js';

/**
 * The weekly report as an email (D-047): short, for a clinic owner who is not technical, and read
 * in a minute. One headline (what the AI receptionist brought in), one plain sentence of what it
 * means, three numbers against last week, and who booked the week's appointments.
 *
 * THE AI ANSWERS ONLY WHILE THE CLINIC IS CLOSED (D-042, the product owner's framing 2026-12-24):
 * every call and booking it handled came when nobody at the clinic could take it, so the money
 * those visits were billed is money that would otherwise have been missed. The money is D-023's,
 * real bills of completed visits the agent booked, never an estimate.
 *
 * Tables and inline styles, because that is what mail apps render, and a plain-text twin. Totals
 * only: nothing names a patient.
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

/**
 * Built from parts, because the locale's own pattern adds a comma once a year is in it
 * ("Sunday, 20 December 2026") and not without one, and the two halves of the week read unevenly.
 */
const weekdayName = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' });
const dayMonth = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});
const yearOf = new Intl.DateTimeFormat('en-GB', { year: 'numeric', timeZone: 'UTC' });
const onDay = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
const longDay = (date: Date, withYear: boolean): string =>
  `${weekdayName.format(date)} ${dayMonth.format(date)}${withYear ? ` ${yearOf.format(date)}` : ''}`;

/** "Monday 14 December to Sunday 20 December 2026". */
export const weekLabel = (report: WeeklyReport): string =>
  `${longDay(onDay(report.week.firstDay), false)} to ${longDay(onDay(report.week.lastDay), true)}`;

const plural = (count: number, one: string, many: string): string =>
  `${String(count)} ${count === 1 ? one : many}`;

/** "▲ 4 more than last week", "▼ ₹3,000 less than last week", or "Same as last week". */
export const change = (
  now: number,
  before: number,
  show: (value: number) => string = String,
  units: readonly [string, string] = ['more', 'fewer'],
): { readonly text: string; readonly up: boolean | null } => {
  const difference = now - before;
  if (difference === 0) {
    return { text: 'Same as last week', up: null };
  }
  return difference > 0
    ? { text: `▲ ${show(difference)} ${units[0]} than last week`, up: true }
    : { text: `▼ ${show(-difference)} ${units[1]} than last week`, up: false };
};

/** The headline: the money, when there is some, because that is what the owner reads first. */
export const headline = (now: WeekFigures): string =>
  now.aiBilledMinor > 0
    ? `Your AI receptionist brought in ${money(now.aiBilledMinor)} this week`
    : 'Your AI receptionist this week';

/** One plain sentence of what happened and what it means, said only as far as the data goes. */
export const meaning = (now: WeekFigures): string =>
  `It answered ${plural(now.callsAnswered, 'call', 'calls')} while your clinic was closed ` +
  `and booked ${plural(now.aiBookings, 'appointment', 'appointments')}.` +
  (now.aiBilledMinor > 0
    ? ' Without it, these patients and this money would have been missed.'
    : now.aiBookings > 0
      ? ' Those patients would otherwise have reached a closed clinic.'
      : '');

/** "The AI receptionist booked 42% of this week's appointments." */
export const shareLine = (now: WeekFigures): string => {
  const booked = now.aiBookings + now.deskBookings;
  return booked === 0
    ? 'No appointments were booked this week.'
    : `The AI receptionist booked ${String(Math.round((now.aiBookings / booked) * 100))}% of this week's appointments.`;
};

export const subjectOf = (report: WeeklyReport): string =>
  `Your AI receptionist this week: ${dayMonth.format(onDay(report.week.firstDay))} to ${dayMonth.format(onDay(report.week.lastDay))}`;

const GREEN = '#0b7a3e';
const MUTED = '#5b6b7f';
const colourOf = (up: boolean | null): string => (up === false ? '#b3261e' : up ? GREEN : MUTED);

const card = (
  label: string,
  value: string,
  note: { readonly text: string; readonly up: boolean | null },
  tint: string,
  valueColour = '#0f1f33',
): string =>
  `<td width="33%" valign="top" style="background:${tint};border-radius:12px;padding:14px;">` +
  `<div style="font-size:12px;color:${MUTED};">${escapeHtml(label)}</div>` +
  `<div style="font-size:26px;font-weight:bold;margin-top:4px;color:${valueColour};">${escapeHtml(value)}</div>` +
  `<div style="font-size:11px;color:${colourOf(note.up)};margin-top:4px;">${escapeHtml(note.text)}</div></td>`;

const bar = (label: string, count: number, share: number, colour: string): string =>
  `<tr><td width="120" style="padding:6px 0;color:${MUTED};">${escapeHtml(label)}</td>` +
  `<td><table role="presentation" width="${String(Math.max(share, 2))}%" cellpadding="0" cellspacing="0">` +
  `<tr><td style="background:${colour};height:18px;border-radius:9px;"></td></tr></table></td>` +
  `<td width="80" align="right" style="font-weight:bold;">${String(count)} <span style="color:${MUTED};font-weight:normal;">(${String(share)}%)</span></td></tr>`;

export const renderHtml = (report: WeeklyReport): string => {
  const now = report.current;
  const before = report.previous;
  const booked = now.aiBookings + now.deskBookings;
  const aiShare = booked === 0 ? 0 : Math.round((now.aiBookings / booked) * 100);
  const deskShare = booked === 0 ? 0 : 100 - aiShare;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subjectOf(report))}</title></head>
<body style="margin:0;padding:24px 12px;background:#eef3f8;font-family:Arial,Helvetica,sans-serif;color:#0f1f33;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;">
<tr><td style="background:#0b5f9e;padding:24px 28px;color:#ffffff;">
<div style="font-size:12px;letter-spacing:1.2px;text-transform:uppercase;opacity:.85;">Weekly report</div>
<div style="font-size:22px;font-weight:bold;margin-top:6px;">${escapeHtml(report.clinicName)}</div>
<div style="font-size:13px;margin-top:6px;opacity:.9;">${escapeHtml(weekLabel(report))}</div></td></tr>
<tr><td style="padding:24px 28px 8px;">
<div style="background:#ecf8f1;border-radius:14px;padding:20px;">
<div style="font-size:20px;font-weight:bold;color:${GREEN};line-height:1.35;">${escapeHtml(headline(now))}</div>
<div style="font-size:15px;line-height:1.55;margin-top:8px;">${escapeHtml(meaning(now))}</div></div></td></tr>
<tr><td style="padding:12px 20px 4px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="8"><tr>
${card('Calls answered by AI', String(now.callsAnswered), change(now.callsAnswered, before.callsAnswered), '#f2f7fc')}
${card('Appointments booked by AI', String(now.aiBookings), change(now.aiBookings, before.aiBookings), '#f2f7fc')}
${card('Money from AI bookings', money(now.aiBilledMinor), change(now.aiBilledMinor, before.aiBilledMinor, money, ['more', 'less']), '#ecf8f1', GREEN)}
</tr></table></td></tr>
<tr><td style="padding:16px 28px 4px;">
<div style="font-size:14px;font-weight:bold;margin-bottom:4px;">This week's appointments: ${String(booked)}</div>
<div style="font-size:13px;color:${MUTED};margin-bottom:10px;">${escapeHtml(shareLine(now))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;">
${bar('Front desk', now.deskBookings, deskShare, '#9fb3c8')}${bar('AI receptionist', now.aiBookings, aiShare, '#1488c9')}
</table></td></tr>
<tr><td style="padding:22px 28px 26px;font-size:12px;color:#7a8899;line-height:1.5;">Money from AI bookings is what the visits your AI receptionist booked were billed, once completed. A PDF copy is attached. No patient names or phone numbers are included.<br>Sent every Monday at 9:00 AM by ClinicAI.</td></tr>
</table></td></tr></table></body></html>`;
};

export const renderText = (report: WeeklyReport): string => {
  const now = report.current;
  const before = report.previous;
  return [
    `Weekly report: ${report.clinicName}`,
    weekLabel(report),
    '',
    `${headline(now)}.`,
    meaning(now),
    '',
    `Calls answered by AI: ${String(now.callsAnswered)} (${change(now.callsAnswered, before.callsAnswered).text})`,
    `Appointments booked by AI: ${String(now.aiBookings)} (${change(now.aiBookings, before.aiBookings).text})`,
    `Money from AI bookings: ${money(now.aiBilledMinor)} (${change(now.aiBilledMinor, before.aiBilledMinor, money, ['more', 'less']).text})`,
    '',
    `This week's appointments: ${String(now.aiBookings + now.deskBookings)} (front desk ${String(now.deskBookings)}, AI receptionist ${String(now.aiBookings)})`,
    shareLine(now),
    '',
    'Money from AI bookings is what the visits your AI receptionist booked were billed, once completed. A PDF copy is attached. No patient names or phone numbers are included.',
  ].join('\n');
};
