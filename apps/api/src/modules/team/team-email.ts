import { COLOURS, renderBrandedHtml, SIGN_OFF } from '../../email/branded-email.js';
import { escapeHtml } from '../../email/escape-html.js';
import { LOGO_ATTACHMENT } from '../../email/logo.js';

/**
 * An email about the ClinicAI team, laid out as the weekly report is: what happened as a heading,
 * the one thing that matters set large, and the rest as cards. With a plain-text twin.
 */

type Fact = { readonly label: string; readonly value: string };

export type TeamEmail = {
  readonly subject: string;
  readonly title: string;
  readonly fullName: string;
  readonly opening: string;
  readonly main: Fact;
  readonly facts: readonly Fact[];
  readonly next?: string;
  readonly link?: { readonly label: string; readonly url: string };
  readonly warning: string;
};

const PORTAL = 'Admin portal';

const greeting = (email: TeamEmail): string => `Hello ${email.fullName},`;

const GAP = '<div style="height:12px;font-size:0;line-height:0;">&nbsp;</div>';

/** A long email address or password breaks inside its box on a phone, never past it. */
const box = (
  { label, value }: Fact,
  look: { readonly style: string; readonly size: number; readonly colour: string },
): string =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;"><tr><td class="box" style="${look.style}border-radius:12px;padding:16px 20px;word-break:break-word;">` +
  `<div style="font-size:14px;line-height:1.4;font-weight:bold;">${escapeHtml(label)}</div>` +
  `<div style="margin-top:4px;font-size:${String(look.size)}px;line-height:1.35;font-weight:bold;color:${look.colour};">${escapeHtml(value)}</div></td></tr></table>`;

const mainBox = (fact: Fact): string =>
  box(fact, { style: `background:${COLOURS.highlight};`, size: 24, colour: COLOURS.brand });

const card = (fact: Fact): string =>
  box(fact, {
    style: `background:${COLOURS.white};border:1px solid ${COLOURS.border};`,
    size: 16,
    colour: COLOURS.ink,
  });

const nextLine = (next: string): string =>
  `<p style="margin:20px 0 0;font-size:14px;line-height:1.6;">${escapeHtml(next)}</p>`;

const button = ({ label, url }: NonNullable<TeamEmail['link']>): string =>
  `<p style="margin:14px 0 0;"><a href="${escapeHtml(url)}" style="display:inline-block;background:${COLOURS.brand};color:${COLOURS.white};text-decoration:none;font-size:14px;line-height:1.4;font-weight:bold;padding:11px 24px;border-radius:10px;">${escapeHtml(label)}</a></p>`;

const bodyHtml = (email: TeamEmail): string =>
  [
    `<p style="margin:0 0 10px;font-size:14px;line-height:1.5;">${escapeHtml(greeting(email))}</p>`,
    `<h2 style="margin:0 0 18px;font-size:17px;line-height:1.4;font-weight:bold;">${escapeHtml(email.opening)}</h2>`,
    [mainBox(email.main), ...email.facts.map(card)].join(GAP),
    ...(email.next === undefined ? [] : [nextLine(email.next)]),
    ...(email.link === undefined ? [] : [button(email.link)]),
  ].join('\n');

const renderText = (email: TeamEmail): string =>
  [
    `ClinicAI ${PORTAL}: ${email.title}`,
    '',
    greeting(email),
    '',
    email.opening,
    '',
    ...[email.main, ...email.facts].map(({ label, value }) => `${label}: ${value}`),
    ...(email.link === undefined ? [] : [`${email.link.label}: ${email.link.url}`]),
    '',
    ...(email.next === undefined ? [] : [email.next, '']),
    ...SIGN_OFF,
    '',
    email.warning,
  ].join('\n');

export const renderTeamEmail = (email: TeamEmail) => ({
  fromName: 'ClinicAI',
  subject: email.subject,
  html: renderBrandedHtml({
    subject: email.subject,
    // The opening, never a fact: a preview is read off a locked phone.
    preview: email.opening,
    title: email.title,
    subtitle: PORTAL,
    footnote: email.warning,
    bodyHtml: bodyHtml(email),
  }),
  text: renderText(email),
  attachments: [LOGO_ATTACHMENT],
});
