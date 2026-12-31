import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '../../app/AuthProvider';
import { ButtonLink } from '../../components/ui/ButtonLink';
import { LoadFailed } from '../../components/ui/LoadFailed';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { Avatar } from '../../components/ui/Avatar';
import { Badge, Cell, Row, Table } from '../../components/ui/Table';
import { agoText } from '../../lib/dates';
import { useTeamQuery } from '../../lib/teamApi';
import { toProblemDetails } from '../clinics/useClinics';
import { TEAM_ROLE_WORDS, accessText } from './teamWords';

/** The people who can sign in to this console. Only a super admin reaches this page. */
export const TeamPage = () => {
  const { user } = useAuth();
  const { data, error, isError, refetch } = useTeamQuery();

  if (data === undefined) {
    return isError ? (
      <LoadFailed
        message={toProblemDetails(error)?.detail ?? 'The team could not be loaded.'}
        onRetry={() => {
          void refetch();
        }}
      />
    ) : (
      <TableSkeleton label="Loading the team" columns={5} rows={3} />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex sm:justify-end">
        <ButtonLink to="/team/new">
          <Plus size={16} aria-hidden="true" />
          Add a person
        </ButtonLink>
      </div>
      <Table
        caption="ClinicAI team"
        head={['Person', 'Role', 'Access', 'Last signed in', 'Actions']}
        stacked
      >
        {data.items.map((member) => (
          <Row key={member.userId}>
            <Cell className="max-md:col-span-2">
              <span className="flex items-center gap-3">
                <Avatar name={member.fullName} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2 font-semibold">
                    {member.fullName}
                    {member.userId === user?.id && <Badge kind="info">You</Badge>}
                    {!member.active && <Badge kind="danger">No access</Badge>}
                    {member.active && member.lastSignInAt === null && (
                      <Badge kind="warning">Not signed in yet</Badge>
                    )}
                  </span>
                  <span className="break-all text-muted text-xs">{member.email}</span>
                </span>
              </span>
            </Cell>
            <Cell>{TEAM_ROLE_WORDS[member.role].name}</Cell>
            <Cell muted className="max-md:col-span-2">
              {accessText(member)}
            </Cell>
            <Cell muted>
              {member.lastSignInAt === null ? 'Never' : agoText(member.lastSignInAt)}
            </Cell>
            <Cell>
              <Link
                to={`/team/${member.userId}`}
                aria-label={`Open ${member.fullName}`}
                className="font-semibold text-accent-strong hover:underline"
              >
                Open
              </Link>
            </Cell>
          </Row>
        ))}
      </Table>
    </div>
  );
};
