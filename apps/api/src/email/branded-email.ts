import { escapeHtml } from './escape-html.js';
import { LOGO_CID } from './logo.js';

/**
 * The look every ClinicAI email shares: the gradient header with the mark, the white card, the
 * sign-off and the line at the foot. The weekly report (D-048) and the team's sign-in emails
 * (D-050) fill in the middle, so the two cannot drift apart.
 *
 * Tables and inline styles, because that is what mail apps render. The one style block fits it to
 * a phone: `pad`, `box` and `row` are the classes it acts on. Send it with `LOGO_ATTACHMENT`.
 */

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

export const SIGN_OFF = ['Kind regards,', 'The ClinicAI Team'] as const;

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

export type BrandedEmail = {
  readonly subject: string;
  /** What an inbox shows beside the subject, and so what a locked phone shows too. */
  readonly preview: string;
  readonly title: string;
  readonly subtitle: string;
  readonly footnote: string;
  /** Table cells for the header's far side, ALREADY HTML: the caller escapes what goes in. */
  readonly asideHtml?: string;
  /** ALREADY HTML: the caller escapes what goes in. */
  readonly bodyHtml: string;
};

export const renderBrandedHtml = (email: BrandedEmail): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(email.subject)}</title>
<style>@media (max-width:560px){.pad{padding-left:18px!important;padding-right:18px!important}.box{padding:14px!important}.row{display:block!important;white-space:normal!important;width:auto!important;text-align:left!important}.week{padding:12px 0 0!important}.label{min-height:39px}}</style></head>
<body style="margin:0;padding:0;background:${COLOURS.page};">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(email.preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOURS.page};"><tr><td align="center" style="padding:16px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:${COLOURS.white};border:1px solid ${COLOURS.border};border-radius:12px;overflow:hidden;font-family:Inter,'Segoe UI',Arial,Helvetica,sans-serif;color:${COLOURS.ink};text-align:left;">
<tr><td class="pad" bgcolor="${COLOURS.navy}" style="background-color:${COLOURS.navy};background-image:${GRADIENT_CSS};padding:20px 28px;color:${COLOURS.white};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td class="row"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="44" valign="middle" style="padding-right:14px;">${LOGO}</td>
<td valign="middle" style="color:${COLOURS.white};"><div style="font-size:13px;line-height:1.4;font-weight:bold;">Clinic<span style="color:${COLOURS.soft};">AI</span></div>
<h1 style="margin:1px 0 0;font-size:19px;line-height:1.3;font-weight:bold;color:${COLOURS.white};">${escapeHtml(email.title)}</h1>
<div style="font-size:13px;line-height:1.5;">${escapeHtml(email.subtitle)}</div></td></tr></table></td>
${email.asideHtml ?? ''}</tr></table></td></tr>
<tr><td class="pad" style="padding:22px 28px;">
${email.bodyHtml}
${signature()}</td></tr>
<tr><td class="pad" style="padding:12px 28px;background:${COLOURS.panel};border-top:1px solid ${COLOURS.border};font-size:12px;line-height:1.5;color:${COLOURS.muted};">${escapeHtml(email.footnote)}</td></tr>
</table></td></tr></table></body></html>`;
