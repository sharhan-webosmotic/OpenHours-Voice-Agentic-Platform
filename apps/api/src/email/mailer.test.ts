import { describe, expect, it } from 'vitest';
import { makeTestConfig } from '../test-support/config.js';
import { LOGO_ATTACHMENT } from './logo.js';
import { createMailer } from './mailer.js';

const email = { to: ['a@test.invalid'], subject: 's', html: '<p>h</p>', text: 't' };

describe('the mailer (D-048)', () => {
  it('is not configured, and sends nothing, when no mailbox is set', async () => {
    const mailer = createMailer(makeTestConfig({ REPORT_EMAIL_HOST: '', REPORT_EMAIL_USER: '' }));

    expect(mailer.configured).toBe(false);
    await expect(mailer.send(email)).rejects.toThrow('email is not configured');
  });

  it('builds the message on the in-memory transport the tests use, and sends it nowhere', async () => {
    const mailer = createMailer(makeTestConfig({ REPORT_EMAIL_HOST: 'json' }));

    expect(mailer.configured).toBe(true);
    await expect(mailer.send(email)).resolves.toBeUndefined();
  });

  it('takes a picture the message shows itself as well as a file', async () => {
    const mailer = createMailer(makeTestConfig({ REPORT_EMAIL_HOST: 'json' }));

    await expect(
      mailer.send({ ...email, attachments: [LOGO_ATTACHMENT] }),
    ).resolves.toBeUndefined();
    expect(LOGO_ATTACHMENT.content.subarray(1, 4).toString('latin1')).toBe('PNG');
  });
});
