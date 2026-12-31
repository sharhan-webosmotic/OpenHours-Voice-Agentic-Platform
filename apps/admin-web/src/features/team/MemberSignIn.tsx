import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { HandedOverSignIn, TeamMemberView } from '@clinicai/api-client';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useToast } from '../../components/ui/Toast';
import { agoText, dateTimeText } from '../../lib/dates';
import { useChangeTeamMemberMutation, useTeamPasswords } from '../../lib/teamApi';
import { toProblemDetails } from '../clinics/useClinics';
import { DeletePerson } from './DeletePerson';
import { PasswordNotEmailed } from './PasswordNotEmailed';

/** How one person gets in: a new password, and removing or giving back their access. */
export const MemberSignIn = ({ member }: { readonly member: TeamMemberView }) => {
  const [asking, setAsking] = useState<'password' | 'remove' | 'delete'>();
  const [resetting, setResetting] = useState(false);
  const [created, setCreated] = useState<HandedOverSignIn>();
  const [change, changing] = useChangeTeamMemberMutation();
  const { reset } = useTeamPasswords();
  const toast = useToast();
  const navigate = useNavigate();
  const { userId, fullName, email } = member;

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
      const handedOver = await reset(userId);
      if (handedOver.delivery === 'EMAILED') {
        toast.success(`A new temporary password was emailed to ${email}.`);
      } else {
        setCreated(handedOver);
      }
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
          {/* It shows here when the email fails, and one super admin could then act as another. */}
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
        <div className="flex flex-wrap items-center gap-2.5">
          <Button loading={changing.isLoading} onClick={() => void setActive(true)}>
            Give access back
          </Button>
          <Button
            kind="secondary"
            onClick={() => {
              setAsking('delete');
            }}
          >
            Delete for good
          </Button>
        </div>
      )}

      {asking === 'password' && (
        <ConfirmDialog
          title={`New password for ${fullName}?`}
          confirmLabel="Email a new password"
          busy={resetting}
          onConfirm={() => void newPassword()}
          onCancel={() => {
            setAsking(undefined);
          }}
        >
          <p className="m-0">
            Their old password stops working and they are signed out. The new one is emailed to{' '}
            {email}.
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
            They are signed out everywhere, at once, and move to the No access list. You can give it
            back, or delete them there.
          </p>
        </ConfirmDialog>
      )}
      {asking === 'delete' && (
        <DeletePerson
          member={member}
          onDeleted={() => {
            void navigate('/team?show=no-access', { replace: true });
          }}
          onClose={() => {
            setAsking(undefined);
          }}
        />
      )}
      {created !== undefined && (
        <PasswordNotEmailed
          handedOver={created}
          onClose={() => {
            setCreated(undefined);
          }}
        />
      )}
    </Card>
  );
};
