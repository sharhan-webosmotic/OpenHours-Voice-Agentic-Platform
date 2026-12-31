import { Link } from 'react-router';
import { useActivityQuery, type ActivityFilters } from '../../lib/activityApi';
import { useRole } from '../../app/AuthProvider';
import { EmptyState } from '../../components/ui/EmptyState';
import { LoadFailed } from '../../components/ui/LoadFailed';
import { Pager, useCursors } from '../../components/ui/Pager';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { Cell, Row, Table } from '../../components/ui/Table';
import { dateTimeText } from '../../lib/dates';
import { sectionPath } from '../clinics/clinicSections';
import { toProblemDetails } from '../clinics/useClinics';
import { ACTIVITY_WORDS } from './activityWords';

/**
 * What was changed, newest first. The words name the thing that changed, never a patient's or a
 * field's value: the audit rows behind it hold none (root CLAUDE.md rule 5).
 */
export const ActivityTable = ({
  filters,
  showClinic,
}: {
  readonly filters: Omit<ActivityFilters, 'cursor'>;
  readonly showClinic: boolean;
}) => {
  const cursors = useCursors();
  // The API gives an internal admin their own changes, and those of clinics they have worked on.
  const partial = useRole() === 'INTERNAL_ADMIN';
  const { data, error, isError, isFetching, refetch } = useActivityQuery(
    { ...filters, cursor: cursors.cursor },
    { refetchOnMountOrArgChange: true },
  );

  if (data === undefined) {
    return isError ? (
      <LoadFailed
        message={toProblemDetails(error)?.detail ?? 'The activity could not be loaded.'}
        onRetry={() => {
          void refetch();
        }}
      />
    ) : (
      <TableSkeleton label="Loading the activity" columns={showClinic ? 4 : 3} />
    );
  }

  if (data.items.length === 0) {
    return (
      <EmptyState
        title="Nothing here yet"
        body={
          partial
            ? 'Your own changes appear here as soon as you make them.'
            : 'Changes appear here as soon as they are made.'
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Table
        caption="Changes, newest first"
        head={
          showClinic ? ['What changed', 'Who', 'Clinic', 'When'] : ['What changed', 'Who', 'When']
        }
        stacked
      >
        {data.items.map((item) => (
          <Row key={item.id}>
            <Cell className="max-md:col-span-2">
              <span className="font-semibold">{ACTIVITY_WORDS[item.action]}</span>
              {item.personName !== null && (
                <span className="block text-muted text-xs">{item.personName}</span>
              )}
            </Cell>
            <Cell>{item.actorName ?? 'Someone no longer here'}</Cell>
            {showClinic && (
              <Cell muted className="max-md:col-span-2">
                {item.clinic !== null && (
                  <Link
                    to={sectionPath(item.clinic.id)}
                    className="hover:underline touch:-my-2.5 touch:inline-flex touch:min-h-10 touch:items-center"
                  >
                    {item.clinic.name}
                  </Link>
                )}
              </Cell>
            )}
            <Cell muted>
              <span className="whitespace-nowrap">{dateTimeText(item.at)}</span>
            </Cell>
          </Row>
        ))}
      </Table>
      <Pager cursors={cursors} nextCursor={data.nextCursor} busy={isFetching} />
    </div>
  );
};
