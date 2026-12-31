import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { ORGANISATION_STATUSES, type OrganisationStatus } from '@clinicai/shared';
import type { OrganisationListItem } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { ButtonLink } from '../../components/ui/ButtonLink';
import { EmptyState } from '../../components/ui/EmptyState';
import { Field } from '../../components/ui/Field';
import { SelectField } from '../../components/ui/Input';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { Avatar } from '../../components/ui/Avatar';
import { Badge, Cell, Row, Table } from '../../components/ui/Table';
import { useCan } from '../../lib/useCan';
import { AGENT_BADGE, STATUS_BADGE } from './clinicLabels';
import { sectionPath } from './clinicSections';
import { toProblemDetails, useClinicList } from './useClinics';

/**
 * Every clinic on the platform, with search and cursor pagination.
 *
 * FOUR STATES, as the house rule requires: loading, empty, error with a retry, and data.
 * The empty state distinguishes "no clinics yet" from "nothing matched your search",
 * because they need different next actions and a single "No results" tells a new user the
 * product is broken.
 *
 * THE CURSOR IS HELD AS A STACK, not as a page number. The API pages by cursor, which gives
 * "next" cheaply and nothing else, so previous is implemented by remembering the cursors
 * already visited. The alternative, an offset, re-reads rows and can repeat or skip one when
 * a clinic is created mid-browse.
 */

const PAGE_SIZE = 25;

/** One clinic. The whole row opens it; the name is the link a keyboard reaches. */
const ClinicRow = ({ clinic }: { readonly clinic: OrganisationListItem }) => {
  const navigate = useNavigate();
  const { setup } = clinic;
  const agent = AGENT_BADGE[clinic.voiceAgentState];
  const status = STATUS_BADGE[clinic.status];

  return (
    <Row
      onClick={() => {
        void navigate(sectionPath(clinic.id));
      }}
    >
      <Cell className="py-5 max-md:col-span-2">
        <div className="flex items-center gap-3">
          <Avatar name={clinic.name} />
          <div className="flex flex-col gap-0.5">
            <Link
              to={sectionPath(clinic.id)}
              className="font-semibold hover:underline"
              // The row would navigate too, putting the clinic in the history twice.
              onClick={(event) => {
                event.stopPropagation();
              }}
            >
              {clinic.name}
            </Link>
            {clinic.status !== 'ACTIVE' && (
              <span className="mt-1">
                <Badge kind={status.kind}>{status.text}</Badge>
              </span>
            )}
          </div>
        </div>
      </Cell>
      <Cell className="py-5 max-md:col-span-2">
        <Badge kind={agent.kind}>{agent.text}</Badge>
      </Cell>
      <Cell muted>
        <span className="whitespace-nowrap">
          <span className="md:sr-only">Setup </span>
          {setup.ready
            ? 'Finished'
            : `${String(setup.satisfiedCount)} of ${String(setup.totalCount)} done`}
        </span>
      </Cell>
      <Cell muted>
        <span className="whitespace-nowrap">{clinic.clinicPhone ?? 'No phone number'}</span>
      </Cell>
    </Row>
  );
};

export const ClinicsListPage = () => {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState<OrganisationStatus | ''>('');
  /** Cursors already used, so "previous" can walk back. The first page has no cursor. */
  const [cursors, setCursors] = useState<readonly (string | undefined)[]>([undefined]);

  const canCreate = useCan('clinics', 'write');
  const cursor = cursors[cursors.length - 1];

  /**
   * Debounced, because the search hits the database on every keystroke otherwise and the
   * query is an ILIKE across two tables. 300ms is below the threshold at which typing feels
   * laggy and above the rate at which a person produces characters.
   */
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search);
    }, 300);

    return () => {
      clearTimeout(timer);
    };
  }, [search]);

  // A new search or filter starts a new sequence of pages: keeping the old cursor would ask for the
  // page after a row that the new filter may not even return.
  useEffect(() => {
    setCursors([undefined]);
  }, [debounced, status]);

  const { data, isPending, isError, error, refetch, isFetching } = useClinicList({
    q: debounced === '' ? undefined : debounced,
    status: status === '' ? undefined : status,
    cursor,
    limit: PAGE_SIZE,
  });

  const filtered = debounced !== '' || status !== '';

  return (
    <>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <div className="w-full sm:max-w-xs">
          <Field
            label="Search"
            type="search"
            placeholder="Clinic name or phone number"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        </div>
        <div className="w-full sm:w-44">
          <SelectField
            label="Status"
            placeholder="All"
            value={status}
            options={ORGANISATION_STATUSES.map((value) => ({
              value,
              label: STATUS_BADGE[value].text,
            }))}
            onChange={(value) => {
              setStatus(value as OrganisationStatus | '');
            }}
          />
        </div>

        {/* Hidden when the role may not create, which is cosmetic only: the API decides. */}
        {canCreate && (
          <div className="sm:ml-auto">
            <ButtonLink to="/clinics/new">
              <Plus size={16} aria-hidden="true" />
              Add clinic
            </ButtonLink>
          </div>
        )}
      </div>

      {isPending && <TableSkeleton label="Loading the clinics" columns={4} />}

      {isError && (
        <div className="flex flex-col items-start gap-3">
          <Alert kind="danger">
            {toProblemDetails(error)?.detail ?? 'The clinic list could not be loaded.'}
          </Alert>
          <Button
            kind="secondary"
            onClick={() => {
              void refetch();
            }}
          >
            Try again
          </Button>
        </div>
      )}

      {data !== undefined && data.items.length === 0 && (
        <EmptyState
          title={filtered ? 'No clinics match' : 'No clinics yet'}
          body={
            filtered
              ? 'Try part of the clinic name, the phone number without the country code, or another status.'
              : 'Add a clinic here, then give it an AI agent.'
          }
          action={
            filtered ? (
              <Button
                kind="secondary"
                onClick={() => {
                  setSearch('');
                  setStatus('');
                }}
              >
                Clear the filters
              </Button>
            ) : canCreate ? (
              <ButtonLink to="/clinics/new">Add the first clinic</ButtonLink>
            ) : undefined
          }
        />
      )}

      {data !== undefined && data.items.length > 0 && (
        <>
          <Table
            caption="Clinics on the platform, newest first"
            head={['Clinic', 'AI agent', 'Setup', 'Clinic phone']}
            stacked
          >
            {data.items.map((clinic) => (
              <ClinicRow key={clinic.id} clinic={clinic} />
            ))}
          </Table>

          {(cursors.length > 1 || data.nextCursor !== null) && (
            <div className="mt-4 flex items-center gap-3">
              <Button
                kind="secondary"
                disabled={cursors.length === 1 || isFetching}
                onClick={() => {
                  setCursors((previous) => previous.slice(0, -1));
                }}
              >
                Previous
              </Button>
              <Button
                kind="secondary"
                disabled={data.nextCursor === null || isFetching}
                onClick={() => {
                  setCursors((previous) =>
                    data.nextCursor === null ? previous : [...previous, data.nextCursor],
                  );
                }}
              >
                Next
              </Button>
              <span className="text-xs text-muted">
                Page {cursors.length}
                {isFetching && ', loading'}
              </span>
            </div>
          )}
        </>
      )}
    </>
  );
};
