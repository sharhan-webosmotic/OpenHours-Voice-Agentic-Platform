import nodemailer from 'nodemailer';
import { config, type Config } from '../config.js';
import { timedExternalCall } from '../common/external-call.js';

/**
 * Sending email (D-048), over SMTP through one mailbox the platform owns, with Nodemailer.
 *
 * ONE MAILBOX, SET ON THE SERVER: the host, port, address and an app password come from
 * configuration and nowhere else. Nothing about who sends is in the code or the database, so
 * moving to another mailbox or provider is a configuration change.
 *
 * WHAT IS LOGGED is the operation, whether it worked, how long it took and how many recipients,
 * never an address, a subject or a body (root CLAUDE.md rule 4).
 */

export type EmailAttachment = {
  readonly filename: string;
  readonly content: Buffer;
  readonly contentType: string;
  /** Set on a picture the message shows itself, as `<img src="cid:...">`, not as a file. */
  readonly cid?: string;
};

export type OutgoingEmail = {
  readonly to: readonly string[];
  readonly subject: string;
  readonly html: string;
  /** The same message as plain text, for a mail app that shows no HTML. */
  readonly text: string;
  readonly attachments?: readonly EmailAttachment[];
};

export type Mailer = {
  /** False when no mailbox is configured, in which case nothing can be sent. */
  readonly configured: boolean;
  readonly send: (email: OutgoingEmail) => Promise<void>;
};

export const createMailer = (appConfig: Config = config): Mailer => {
  if (appConfig.REPORT_EMAIL_HOST === '' || appConfig.REPORT_EMAIL_USER === '') {
    return {
      configured: false,
      send: () => Promise.reject(new Error('email is not configured')),
    };
  }

  /**
   * `json` is Nodemailer's in-memory transport: the message is built exactly as it would be
   * sent, and goes nowhere. The tests use it, so they prove the email is assembled without a
   * mailbox and without sending anything.
   */
  const transport =
    appConfig.REPORT_EMAIL_HOST === 'json'
      ? nodemailer.createTransport({ jsonTransport: true })
      : nodemailer.createTransport({
          host: appConfig.REPORT_EMAIL_HOST,
          port: appConfig.REPORT_EMAIL_PORT,
          // 465 is TLS from the first byte; 587 upgrades with STARTTLS, which Nodemailer does.
          secure: appConfig.REPORT_EMAIL_PORT === 465,
          auth: { user: appConfig.REPORT_EMAIL_USER, pass: appConfig.REPORT_EMAIL_PASSWORD },
        });

  return {
    configured: true,
    send: async (email) => {
      await timedExternalCall(
        { service: 'email', operation: 'send', fields: { recipients: email.to.length } },
        async () => {
          // The transport's receipt is not kept: it can hold the addresses it went to.
          await transport.sendMail({
            from: { name: appConfig.REPORT_EMAIL_FROM_NAME, address: appConfig.REPORT_EMAIL_USER },
            to: [...email.to],
            subject: email.subject,
            html: email.html,
            text: email.text,
            attachments: (email.attachments ?? []).map((attachment) => ({
              ...attachment,
              contentDisposition: attachment.cid === undefined ? 'attachment' : 'inline',
            })),
          });
        },
      );
    },
  };
};
