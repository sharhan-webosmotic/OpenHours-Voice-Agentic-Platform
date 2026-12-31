import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAuth } from '../../app/AuthProvider';
import { Alert } from '../../components/ui/Alert';
import { LoadFailed } from '../../components/ui/LoadFailed';
import { PageSkeleton } from '../../components/ui/Skeleton';
import { Badge } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import type { TeamMemberView } from '@clinicai/api-client';
import { useChangeTeamMemberMutation, useTeamQuery } from '../../lib/teamApi';
import { SectionCard } from '../clinics/SectionCard';
import { toProblemDetails } from '../clinics/useClinics';
import { AccessFields, type AccessDraft } from './AccessFields';
import { MemberSignIn } from './MemberSignIn';
import { TEAM_ROLE_WORDS, sameGrants } from './teamWords';

const Access = ({ member }: { readonly member: TeamMemberView }) => {
  const [draft, setDraft] = useState<AccessDraft>(member);
  const [failure, setFailure] = useState<string>();
  const [update, updating] = useChangeTeamMemberMutation();
  const toast = useToast();
  const dirty = draft.role !== member.role || !sameGrants(draft.grants, member.grants);

  const save = async (): Promise<void> => {
    setFailure(undefined);
    try {
      await update({
        userId: member.userId,
        change: {
          role: draft.role,
          grants: draft.role === 'SUPER_ADMIN' ? {} : draft.grants,
        },
      }).unwrap();
      toast.success(`Access of ${member.fullName} saved.`);
    } catch (caught) {
      setFailure(toProblemDetails(caught)?.detail ?? 'Nothing was changed.');
    }
  };

  return (
    <SectionCard
      title="What they can do"
      description="A change works at once. A new role also signs them out."
      canWrite
      form={{
        dirty,
        saving: updating.isLoading,
        error: failure,
        submit: () => void save(),
        discard: () => {
          setDraft(member);
          setFailure(undefined);
        },
      }}
    >
      <AccessFields draft={draft} onChange={setDraft} />
    </SectionCard>
  );
};

/** One person on the ClinicAI team: what they may do, and how they get in. */
export const MemberPage = () => {
  const { userId } = useParams<{ userId: string }>();
  const { user } = useAuth();
  const { data, error, isError, refetch } = useTeamQuery();

  if (data === undefined) {
    return isError ? (
      <LoadFailed
        message={toProblemDetails(error)?.detail ?? 'The person could not be loaded.'}
        onRetry={() => {
          void refetch();
        }}
      />
    ) : (
      <PageSkeleton label="Loading the person" cards={2} />
    );
  }

  const member = data.items.find((entry) => entry.userId === userId);

  if (member === undefined) {
    return (
      <div className="flex flex-col items-start gap-4">
        <Alert kind="danger">That person was not found.</Alert>
        <Link
          to="/team"
          className="inline-flex min-h-10 items-center font-semibold text-accent text-sm hover:underline"
        >
          Back to the team
        </Link>
      </div>
    );
  }

  const self = member.userId === user?.id;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="m-0 font-bold text-default text-xl tracking-[-0.4px]">
            {member.fullName}
          </h1>
          <Badge kind="info">{TEAM_ROLE_WORDS[member.role].name}</Badge>
          {!member.active && <Badge kind="danger">No access</Badge>}
        </div>
        <p className="m-0 break-all text-muted text-sm">{member.email}</p>
      </div>
      {self ? (
        <Alert kind="info">
          This is you. Another super admin has to change your role or remove your access.
        </Alert>
      ) : (
        <>
          {/* Keyed by what is saved, so the form starts again from it after a save. */}
          {member.active && (
            <Access key={`${member.role} ${JSON.stringify(member.grants)}`} member={member} />
          )}
          <MemberSignIn member={member} />
        </>
      )}
    </div>
  );
};
