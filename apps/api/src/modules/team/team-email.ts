import { escapeHtml } from '../../email/escape-html.js';

/**
 * The look every email about the ClinicAI team shares: a heading, a few lines and a box of facts.
 *
 * Tables and inline styles, because that is what mail apps render, and a plain-text twin.
 */

const COLOURS = {
  navy: '#0a2540',
  brand: '#0a649f',
  ink: '#0b1a2c',
  muted: '#475467',
  border: '#e4e7ec',
  panel: '#f2f4f7',
  white: '#ffffff',
} as const;

export type TeamEmail = {
  readonly subject: string;
  readonly fullName: string;
  readonly opening: string;
  readonly facts: readonly { readonly label: string; readonly value: string }[];
  readonly next?: string;
  readonly link?: { readonly label: string; readonly url: string };
  readonly warning: string;
};

const paragraph = (text: string): string => `<p style="margin:0 0 14px;">${escapeHtml(text)}</p>`;

const factRow = ({ label, value }: TeamEmail['facts'][number]): string =>
  `<tr><td style="padding:6px 0 0;font-size:13px;color:${COLOURS.muted};">${escapeHtml(label)}</td></tr>` +
  `<tr><td style="padding:0 0 6px;font-size:16px;font-weight:bold;">${escapeHtml(value)}</td></tr>`;

const button = ({ label, url }: NonNullable<TeamEmail['link']>): string =>
  `<p style="margin:0 0 14px;"><a href="${escapeHtml(url)}" style="display:inline-block;background:${COLOURS.brand};color:${COLOURS.white};text-decoration:none;font-size:14px;font-weight:bold;padding:11px 20px;border-radius:8px;">${escapeHtml(label)}</a></p>`;

const renderHtml = (email: TeamEmail): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(email.subject)}</title></head>
<body style="margin:0;padding:0;background:${COLOURS.panel};font-family:Arial,Helvetica,sans-serif;color:${COLOURS.ink};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOURS.panel};"><tr><td align="center" style="padding:20px 12px;">
<table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;background:${COLOURS.white};border:1px solid ${COLOURS.border};border-radius:12px;">
<tr><td bgcolor="${COLOURS.navy}" style="background:${COLOURS.navy};color:${COLOURS.white};padding:18px 26px;border-radius:12px 12px 0 0;font-size:17px;font-weight:bold;">ClinicAI</td></tr>
<tr><td style="padding:24px 26px 20px;font-size:14px;line-height:1.6;">
${paragraph(`Hello ${email.fullName},`)}${paragraph(email.opening)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;background:${COLOURS.panel};border-radius:8px;"><tr><td style="padding:8px 16px;"><table role="presentation" cellpadding="0" cellspacing="0">${email.facts.map(factRow).join('')}</table></td></tr></table>
${email.next === undefined ? '' : paragraph(email.next)}${email.link === undefined ? '' : button(email.link)}
<p style="margin:0;font-size:12px;color:${COLOURS.muted};">${escapeHtml(email.warning)}</p>
</td></tr></table></td></tr></table></body></html>`;

const renderText = (email: TeamEmail): string =>
  [
    `Hello ${email.fullName},`,
    '',
    email.opening,
    '',
    ...email.facts.map(({ label, value }) => `${label}: ${value}`),
    ...(email.link === undefined ? [] : [`${email.link.label}: ${email.link.url}`]),
    '',
    ...(email.next === undefined ? [] : [email.next, '']),
    email.warning,
  ].join('\n');

export const renderTeamEmail = (email: TeamEmail) => ({
  fromName: 'ClinicAI',
  subject: email.subject,
  html: renderHtml(email),
  text: renderText(email),
});
