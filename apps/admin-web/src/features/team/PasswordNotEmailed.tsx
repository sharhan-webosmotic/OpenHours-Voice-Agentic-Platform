import type { HandedOverSignIn } from '@clinicai/api-client';
import { TemporaryPassword } from '../../components/ui/TemporaryPassword';

const REASONS = {
  NOT_CONFIGURED: 'It was not emailed, because this server has no mailbox set up.',
  FAILED: 'It could not be emailed just now.',
} as const;

/** The password on the screen, for when the email that normally carries it did not go. */
export const PasswordNotEmailed = ({
  handedOver: { fullName, email, delivery, temporaryPassword },
  onClose,
}: {
  readonly handedOver: HandedOverSignIn;
  readonly onClose: () => void;
}) =>
  delivery === 'EMAILED' || temporaryPassword === null ? null : (
    <TemporaryPassword
      created={{ fullName, email, temporaryPassword }}
      notEmailed={REASONS[delivery]}
      onClose={onClose}
    />
  );
