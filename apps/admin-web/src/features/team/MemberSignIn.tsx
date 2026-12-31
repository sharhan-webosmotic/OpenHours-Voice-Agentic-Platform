import { useState } from 'react';
import type { TeamMemberView, TemporaryPassword as Handover } from '@clinicai/api-client';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { TemporaryPassword } from '../../components/ui/TemporaryPassword';
import { useToast } from '../../components/ui/Toast';
import { agoText, dateTimeText } from '../../lib/dates';
import { useChangeTeamMemberMutation, useTeamPasswords } from '../../lib/teamApi';
import { toProblemDetails } from '../clinics/useClinics';

/** How one person gets in: a new password, and removing or giving back their access. */
export const MemberSignIn = ({ member }: { readonly member: TeamMemberView }) => {
  const [asking, setAsking] = useState<'password' | 'remove'>();
  const [resetting, setResetting] = useState(false);
  const [created, setCreated] = useState<Handover>();
  const [change, changing] = useChangeTeamMemberMutation();
  const { reset } = useTeamPasswords();
  const toast = useToast();
  const { userId, fullName } = member;

  const setActive = async (active: boolean): Promise<void> => {
    try {
      await change({ userId, change: { active } }).unwrap();
      toast.success(
        active ? `${fullName} can sign in again.` : `${fullName} can no longer sign in.`,
      );
    } catch (caught) {
      toast.error(toProblemDetails(caught)?.detail ?? 'Nothing was changed.');
    } finally {
      setAsking(undefined);
    }
  };

  const newPassword = async (): Promise<void> => {
    setResetting(true);
    try {
      setCreated(await reset(userId));
    } catch (caught) {
      toast.error(toProblemDetails(caught)?.detail ?? 'The password was not changed.');
    } finally {
      setResetting(false);
      setAsking(undefined);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Sign-in"
        description={
          member.lastSignInAt === null
            ? `Added ${dateTimeText(member.addedAt)}. Not signed in yet.`
            : `Last signed in ${agoText(member.lastSignInAt)}.`
        }
      />
      {member.active ? (
        <div className="flex flex-wrap items-center gap-2.5">
          {/* One super admin seeing another's password could act as them, so the API refuses it. */}
          {member.role === 'INTERNAL_ADMIN' && (
            <Button
              kind="secondary"
              onClick={() => {
                setAsking('password');
              }}
            >
              New temporary password
            </Button>
          )}
          <Button
            kind="secondary"
            onClick={() => {
              setAsking('remove');
            }}
          >
            Remove access
          </Button>
        </div>
      ) : (
        <Button loading={changing.isLoading} onClick={() => void setActive(true)}>
          Give access back
        </Button>
      )}

      {asking === 'password' && (
        <ConfirmDialog
          title={`New password for ${fullName}?`}
          confirmLabel="Create the password"
          busy={resetting}
          onConfirm={() => void newPassword()}
          onCancel={() => {
            setAsking(undefined);
          }}
        >
          <p className="m-0">
            Their old password stops working and they are signed out. You see the new one once.
          </p>
        </ConfirmDialog>
      )}
      {asking === 'remove' && (
        <ConfirmDialog
          title={`Remove the access of ${fullName}?`}
          confirmLabel="Remove access"
          busy={changing.isLoading}
          onConfirm={() => void setActive(false)}
          onCancel={() => {
            setAsking(undefined);
          }}
        >
          <p className="m-0">
            They are signed out everywhere, at once. What they did stays in the activity log.
          </p>
        </ConfirmDialog>
      )}
      {created !== undefined && (
        <TemporaryPassword
          created={created}
          onClose={() => {
            setCreated(undefined);
          }}
        />
      )}
    </Card>
  );
};
