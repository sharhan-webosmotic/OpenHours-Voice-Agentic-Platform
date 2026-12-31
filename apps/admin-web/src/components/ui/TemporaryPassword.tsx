import { Alert } from './Alert';
import { CopyButton } from './CopyButton';
import { LeaveGuard } from './LeaveGuard';
import { ShownOnceDialog } from './ShownOnceDialog';

/** A person's temporary password, on the one screen that ever shows it (D-003). */
export const TemporaryPassword = ({
  created,
  notEmailed,
  onClose,
}: {
  readonly created: {
    readonly fullName: string;
    readonly email: string;
    readonly temporaryPassword: string;
  };
  /** Why it is on the screen, for a password that is normally emailed. */
  readonly notEmailed?: string;
  readonly onClose: () => void;
}) => (
  <>
    <LeaveGuard
      when
      title="Have you copied the password?"
      body="The temporary password is shown once. Leaving this page clears it for good."
    />
    <ShownOnceDialog
      title={`Temporary password for ${created.fullName}`}
      tick="I have copied it"
      reminder="Copy it first, then tick the box. It cannot be shown again."
      onClose={onClose}
    >
      {notEmailed !== undefined && <Alert kind="warning">{notEmailed}</Alert>}
      <p className="m-0 text-muted text-sm leading-relaxed">
        Shown once. Give it to {created.email} on a call or in person, not in a chat or an email.
        They choose their own the first time they sign in.
      </p>
      <code className="block break-all rounded-lg bg-surface-muted px-3 py-2.5 font-mono text-default text-sm">
        {created.temporaryPassword}
      </code>
      <CopyButton value={created.temporaryPassword} label="Copy the password" />
    </ShownOnceDialog>
  </>
);
