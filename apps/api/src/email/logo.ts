import type { EmailAttachment } from './mailer.js';

/**
 * The ClinicAI mark (apps/clinic-web/public/favicon.svg) as an 80px PNG, for the top of an
 * email. A picture inside the message, because mail apps draw no SVG and block
 * pictures from the web until the reader allows them. Held here because the build copies no files.
 */
const PNG =
  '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';

export const LOGO_CID = 'clinicai-logo';

export const LOGO_ATTACHMENT: EmailAttachment = {
  filename: 'clinicai.png',
  content: Buffer.from(PNG, 'base64'),
  contentType: 'image/png',
  cid: LOGO_CID,
};
