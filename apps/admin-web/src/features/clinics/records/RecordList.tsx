import type { ReactNode } from 'react';
import { EyeOff } from 'lucide-react';
import { LoadFailed } from '../../../components/ui/LoadFailed';
import { Pager, type Cursors } from '../../../components/ui/Pager';
import { TableSkeleton } from '../../../components/ui/Skeleton';
import { Table } from '../../../components/ui/Table';
import { SectionCard } from '../SectionCard';
import { toProblemDetails } from '../useClinics';

type Result<Item> = {
  /** The answer to these filters, never the one before. */
  readonly currentData?:
    { readonly items: readonly Item[]; readonly nextCursor: string | null } | undefined;
  readonly error?: unknown;
  readonly isError: boolean;
  readonly isFetching: boolean;
  readonly refetch: () => unknown;
};

/**
 * One list of a clinic's records: hidden names, the four states, a table and its pages.
 *
 * READ ONLY. The clinic changes these on its own dashboard, where the change is attributed to a
 * person who works there.
 */
export const RecordList = <Item,>({
  title,
  description,
  what,
  empty = `No ${what} here yet.`,
  head,
  row,
  result,
  cursors,
  filter,
}: {
  readonly title: string;
  readonly description: string;
  /** The records in the plural, lower case: "appointments". */
  readonly what: string;
  /** What an empty list says, where the filter is the reason it is empty. */
  readonly empty?: string | undefined;
  readonly head: readonly string[];
  readonly row: (item: Item) => ReactNode;
  readonly result: Result<Item>;
  readonly cursors: Cursors;
  readonly filter?: ReactNode | undefined;
}) => {
  const { currentData: page, error, isError, isFetching, refetch } = result;

  return (
    <SectionCard title={title} source="records" description={description} canWrite>
      <p className="m-0 flex items-center gap-3 rounded-xl bg-surface-muted px-4 py-3 text-default text-sm">
        <EyeOff size={16} aria-hidden="true" className="shrink-0 text-muted" />
        Patient names and numbers are hidden from the ClinicAI team.
      </p>
      {filter}
      {page === undefined && isError && (
        <LoadFailed
          message={toProblemDetails(error)?.detail ?? `The ${what} could not be loaded.`}
          onRetry={() => {
            refetch();
          }}
        />
      )}
      {page === undefined && !isError && (
        <TableSkeleton label={`Loading the ${what}`} columns={head.length} />
      )}
      {page !== undefined && page.items.length === 0 && (
        <p className="m-0 rounded-xl bg-surface-muted px-4 py-6 text-center text-muted text-sm">
          {empty}
        </p>
      )}
      {page !== undefined && page.items.length > 0 && (
        <>
          <Table caption={title} head={head} stacked>
            {page.items.map(row)}
          </Table>
          <Pager cursors={cursors} nextCursor={page.nextCursor} busy={isFetching} />
        </>
      )}
    </SectionCard>
  );
};
