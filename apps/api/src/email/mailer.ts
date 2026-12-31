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
 * never an address, a subject or a body (root CLAUDE.md rule 4). A mail server's refusal quotes
 * the address it refused, so an error leaves here with its code and nothing else.
 */

/** How long to wait for the mail server, because a person adding somebody is waiting too. */
const CONNECT_TIMEOUT_MS = 10_000;
const SILENCE_TIMEOUT_MS = 30_000;

export type EmailAttachment = {
  readonly filename: string;
  readonly content: Buffer;
  readonly contentType: string;
  /** Set on a picture the message shows itself, as `<img src="cid:...">`, not as a file. */
  readonly cid?: string;
};

export type OutgoingEmail = {
  readonly to: readonly string[];
  /** Who it says it is from, when that is not the weekly report. */
  readonly fromName?: string;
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

/** `EAUTH`, or `EENVELOPE 550`: what went wrong, without the message, which can hold an address. */
const codeOf = (error: unknown): string => {
  const { code, responseCode }: { code?: unknown; responseCode?: unknown } =
    typeof error === 'object' && error !== null ? error : {};

  return (
    [code, responseCode]
      .filter((part) => typeof part === 'string' || typeof part === 'number')
      .join(' ') || 'unknown'
  );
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
          connectionTimeout: CONNECT_TIMEOUT_MS,
          greetingTimeout: CONNECT_TIMEOUT_MS,
          socketTimeout: SILENCE_TIMEOUT_MS,
        });

  return {
    configured: true,
    send: async (email) => {
      await timedExternalCall(
        { service: 'email', operation: 'send', fields: { recipients: email.to.length } },
        async () => {
          // The transport's receipt is not kept: it can hold the addresses it went to.
          const refusal = await transport
            .sendMail({
              from: {
                name: email.fromName ?? appConfig.REPORT_EMAIL_FROM_NAME,
                address: appConfig.REPORT_EMAIL_USER,
              },
              to: [...email.to],
              subject: email.subject,
              html: email.html,
              text: email.text,
              attachments: (email.attachments ?? []).map((attachment) => ({
                ...attachment,
                contentDisposition: attachment.cid === undefined ? 'attachment' : 'inline',
              })),
            })
            .then(() => undefined, codeOf);
          if (refusal !== undefined) {
            throw new Error(`the mail server did not take the email: ${refusal}`);
          }
        },
      );
    },
  };
};
