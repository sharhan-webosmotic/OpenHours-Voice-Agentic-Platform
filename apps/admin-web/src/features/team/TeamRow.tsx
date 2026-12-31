import { Eye, Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import type { TeamMemberView } from '@clinicai/api-client';
import { useAuth } from '../../app/AuthProvider';
import { Avatar } from '../../components/ui/Avatar';
import { Badge, Cell, Row } from '../../components/ui/Table';
import { iconAction } from '../../components/ui/iconAction';
import { agoText } from '../../lib/dates';
import { TEAM_ROLE_WORDS, accessText } from './teamWords';

/** One person. The bin is only on somebody with no access, which is the only time it can work. */
export const TeamRow = ({
  member,
  onDelete,
}: {
  readonly member: TeamMemberView;
  readonly onDelete: () => void;
}) => {
  const { user } = useAuth();
  const { userId, fullName, active } = member;

  return (
    <Row>
      <Cell className="max-md:col-span-2">
        <span className="flex items-center gap-3">
          <Avatar name={fullName} />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-2 font-semibold">
              {fullName}
              {userId === user?.id && <Badge kind="info">You</Badge>}
              {!active && <Badge kind="danger">No access</Badge>}
              {active && member.lastSignInAt === null && (
                <Badge kind="warning">Not signed in yet</Badge>
              )}
            </span>
            <span className="break-all text-muted text-xs">{member.email}</span>
          </span>
        </span>
      </Cell>
      <Cell>{TEAM_ROLE_WORDS[member.role].name}</Cell>
      <Cell muted className="max-md:col-span-2">
        {active ? accessText(member) : 'None now'}
      </Cell>
      <Cell muted>{member.lastSignInAt === null ? 'Never' : agoText(member.lastSignInAt)}</Cell>
      <Cell>
        <span className="flex items-center gap-1">
          <Link
            to={`/team/${userId}`}
            aria-label={`Open ${fullName}`}
            title="Open"
            className={iconAction()}
          >
            <Eye size={18} aria-hidden="true" />
          </Link>
          {!active && (
            <button
              type="button"
              aria-label={`Delete ${fullName} for good`}
              title="Delete for good"
              className={iconAction('danger')}
              onClick={onDelete}
            >
              <Trash2 size={18} aria-hidden="true" />
            </button>
          )}
        </span>
      </Cell>
    </Row>
  );
};
