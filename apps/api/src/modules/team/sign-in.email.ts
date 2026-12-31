import type { OutgoingEmail } from '../../email/mailer.js';
import { renderTeamEmail } from './team-email.js';

/** Why a person has a temporary password: they were just added, or were given a new one. */
export type PasswordReason = 'added' | 'reset';

type Person = { readonly fullName: string; readonly email: string };

const TITLES: Readonly<Record<PasswordReason, string>> = {
  added: 'Your Invitation',
  reset: 'Your New Password',
};

const OPENINGS: Readonly<Record<PasswordReason, string>> = {
  added: 'You have been invited to the ClinicAI admin portal.',
  reset:
    'You have a new temporary password for the ClinicAI admin portal. Your old one no longer works.',
};

/**
 * Hands a person on the ClinicAI team their temporary password (D-003, amended).
 *
 * IT HOLDS A LIVE PASSWORD until they replace it, which the first sign-in makes them do. So it goes
 * to the one address they sign in with, says nothing about what they may do, and is never logged.
 */
export const signInEmail = (details: {
  readonly person: Person;
  readonly password: string;
  readonly reason: PasswordReason;
  /** The console's address. Undefined when the server has not been told it. */
  readonly signInUrl: string | undefined;
}): OutgoingEmail => ({
  to: [details.person.email],
  ...renderTeamEmail({
    subject: 'Your ClinicAI admin sign-in',
    title: TITLES[details.reason],
    fullName: details.person.fullName,
    opening: OPENINGS[details.reason],
    main: { label: 'Temporary password', value: details.password },
    facts: [{ label: 'Sign in with this email', value: details.person.email }],
    next: 'You will choose your own password the first time you sign in.',
    ...(details.signInUrl === undefined
      ? {}
      : { link: { label: 'Sign in', url: details.signInUrl } }),
    warning: 'Do not share this email. If you did not expect it, tell your ClinicAI super admin.',
  }),
});

const DONE: Readonly<Record<PasswordReason, string>> = {
  added: 'Somebody was added to the ClinicAI team from your account.',
  reset: 'Somebody was given a new temporary password from your account.',
};

/**
 * Tells a super admin what was just done from their account, so that they find out when it was not
 * them. The password is not in it: only the person it is for has it.
 */
export const confirmationEmail = (details: {
  readonly superAdmin: Person;
  readonly person: Person;
  readonly reason: PasswordReason;
  readonly emailed: boolean;
}): OutgoingEmail => ({
  to: [details.superAdmin.email],
  ...renderTeamEmail({
    subject:
      details.reason === 'added'
        ? 'You added a person to ClinicAI'
        : 'You gave a person a new ClinicAI password',
    title: details.reason === 'added' ? 'Person Added' : 'New Password Given',
    fullName: details.superAdmin.fullName,
    opening: DONE[details.reason],
    main: { label: 'Name', value: details.person.fullName },
    facts: [
      { label: 'Email', value: details.person.email },
      {
        label: 'Temporary password',
        value: details.emailed
          ? 'Emailed to them'
          : 'Could not be emailed, so it was shown once on the screen',
      },
    ],
    warning:
      'If this was not you, remove this person on the Team page now, and have your own password reset.',
  }),
});
