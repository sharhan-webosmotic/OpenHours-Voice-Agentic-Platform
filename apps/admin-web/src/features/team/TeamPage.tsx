import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'react-router';
import type { TeamMemberView } from '@clinicai/api-client';
import { ButtonLink } from '../../components/ui/ButtonLink';
import { EmptyState } from '../../components/ui/EmptyState';
import { LoadFailed } from '../../components/ui/LoadFailed';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { Table } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { useTeamQuery } from '../../lib/teamApi';
import { toProblemDetails } from '../clinics/useClinics';
import { DeletePerson } from './DeletePerson';
import { TeamRow } from './TeamRow';

const LISTS = [
  { show: 'access', label: 'Has access', active: true },
  { show: 'no-access', label: 'No access', active: false },
] as const;

type List = (typeof LISTS)[number];

/** Which list is open. In the address, so coming back from a person opens the same one. */
const ListChoice = ({
  open,
  people,
  onChoose,
}: {
  readonly open: List;
  readonly people: readonly TeamMemberView[];
  readonly onChoose: (list: List) => void;
}) => (
  <div
    role="group"
    aria-label="Which people"
    className="flex w-fit gap-1 rounded-full border border-border-chrome bg-surface p-1 shadow-control"
  >
    {LISTS.map((list) => (
      <button
        key={list.show}
        type="button"
        aria-pressed={list.show === open.show}
        onClick={() => {
          onChoose(list);
        }}
        className={cn(
          'flex h-9 touch:h-10 items-center gap-2 rounded-full px-4 font-semibold text-sm transition-colors',
          list.show === open.show ? 'bg-ink text-inverse' : 'text-muted hover:bg-surface-muted',
        )}
      >
        {list.label}
        <span className="font-medium text-xs">
          {people.filter(({ active }) => active === list.active).length}
        </span>
      </button>
    ))}
  </div>
);

/** The people who can sign in to this console. Only a super admin reaches this page. */
export const TeamPage = () => {
  const { data, error, isError, refetch } = useTeamQuery();
  const [params, setParams] = useSearchParams();
  const [deleting, setDeleting] = useState<TeamMemberView>();
  const open = LISTS.find(({ show }) => show === params.get('show')) ?? LISTS[0];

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

  const shown = data.items.filter(({ active }) => active === open.active);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ListChoice
          open={open}
          people={data.items}
          onChoose={({ show }) => {
            setParams(show === 'access' ? {} : { show }, { replace: true });
          }}
        />
        <ButtonLink to="/team/new">
          <Plus size={16} aria-hidden="true" />
          Add a person
        </ButtonLink>
      </div>
      {shown.length === 0 ? (
        <EmptyState
          title="Nobody here"
          body="A person whose access you remove moves to this list. You can give it back, or delete them."
        />
      ) : (
        <Table
          caption={open.active ? 'People who have access' : 'People with no access'}
          head={['Person', 'Role', 'Access', 'Last signed in', 'Actions']}
          stacked
        >
          {shown.map((member) => (
            <TeamRow
              key={member.userId}
              member={member}
              onDelete={() => {
                setDeleting(member);
              }}
            />
          ))}
        </Table>
      )}
      {deleting !== undefined && (
        <DeletePerson
          member={deleting}
          onClose={() => {
            setDeleting(undefined);
          }}
        />
      )}
    </div>
  );
};
