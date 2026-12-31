import { describe, expect, it } from 'vitest';
import { confirmationEmail, signInEmail } from './sign-in.email.js';

const person = { fullName: 'Asha <b>Rao</b>', email: 'asha@example.test' };
const invitation = {
  person,
  password: 'ABCD-EFGH-JKMN',
  reason: 'added',
  signInUrl: 'https://admin.clinicai.test',
} as const;

describe('the sign-in email (D-003, amended)', () => {
  it('goes to the person alone, with how to sign in', () => {
    const { to, subject, html, text } = signInEmail(invitation);

    expect(to).toEqual(['asha@example.test']);
    // A subject is shown on a locked phone.
    expect(subject).not.toContain(invitation.password);
    for (const body of [html, text]) {
      expect(body).toContain('asha@example.test');
      expect(body).toContain('ABCD-EFGH-JKMN');
      expect(body).toContain('https://admin.clinicai.test');
      expect(body).toContain('choose your own password');
    }
  });

  it('looks as the weekly report does, with the mark it asks for in the message', () => {
    const { html, attachments } = signInEmail(invitation);

    expect(html).toContain('linear-gradient(110deg');
    expect(html).toContain('The ClinicAI Team');
    expect(attachments?.map(({ cid }) => cid)).toEqual(['clinicai-logo']);
    expect(html).toContain('src="cid:clinicai-logo"');
  });

  it('keeps the password out of the line an inbox shows', () => {
    const preview = /max-height:0;overflow:hidden;">(.*?)<\/div>/.exec(
      signInEmail(invitation).html,
    );

    expect(preview?.[1]).toBe('You have been invited to the ClinicAI admin portal.');
  });

  it('does not let a name write its own HTML', () => {
    expect(signInEmail(invitation).html).toContain('Asha &lt;b&gt;Rao&lt;/b&gt;');
  });

  it('has no link when the server was not told the address', () => {
    const { html, text } = signInEmail({ ...invitation, signInUrl: undefined });

    expect(html).not.toContain('href');
    expect(text).not.toContain('Sign in:');
  });

  it('says a new password replaces the old one', () => {
    expect(signInEmail({ ...invitation, reason: 'reset' }).text).toContain('no longer works');
  });
});

describe('the confirmation to the super admin', () => {
  const superAdmin = { fullName: 'Vik Sen', email: 'vik@example.test' };

  it.each([
    ['added', true, 'Emailed to them'],
    ['reset', false, 'shown once on the screen'],
  ] as const)('says who was %s, and what to do if it was not them', (reason, emailed, said) => {
    const { to, text } = confirmationEmail({ superAdmin, person, reason, emailed });

    expect(to).toEqual(['vik@example.test']);
    expect(text).toContain('asha@example.test');
    expect(text).toContain(said);
    expect(text).toContain('If this was not you');
  });
});
