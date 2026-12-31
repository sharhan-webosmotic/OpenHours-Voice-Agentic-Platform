import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { PlatformAgents } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Field } from '../../components/ui/Field';
import { SelectField } from '../../components/ui/Input';
import { LoadFailed } from '../../components/ui/LoadFailed';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { Table } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { useAgentsQuery } from '../../lib/agentsApi';
import { agoText } from '../../lib/dates';
import { SarvamLink } from '../clinics/agent/SarvamLink';
import { toProblemDetails } from '../clinics/useClinics';
import { AgentRow } from './AgentRow';
import { AGENT_FILTERS, matches, type AgentFilter } from './agentHealth';

const PROBLEMS: Readonly<Record<NonNullable<PlatformAgents['problem']>, string>> = {
  NOT_CONFIGURED:
    'Sarvam is not connected to this server, so this is only what we have saved. The server needs the Sarvam key, organisation and workspace.',
  UNREACHABLE:
    'Sarvam could not be read just now, so this is only what we have saved. Try again in a minute.',
};

const AgentTable = ({
  items,
  search,
  filter,
}: {
  readonly items: PlatformAgents['items'];
  readonly search: string;
  readonly filter: AgentFilter;
}) => {
  const shown = items.filter((agent) => matches(agent, search, filter));

  if (shown.length === 0) {
    return items.length === 0 ? (
      <EmptyState
        title="No agents yet"
        body="Create one in Sarvam and deploy it to a number. It then shows here."
      />
    ) : (
      <EmptyState title="No agents match" body="Try another name or number, or show all agents." />
    );
  }
  return (
    <Table
      caption="Agents on the Sarvam account"
      head={[
        { label: 'Agent', source: 'sarvam' },
        { label: 'State', source: 'sarvam' },
        { label: 'Clinic', source: 'records' },
        { label: 'Our record', source: 'records' },
        // Worked out from all of these, so it has no one source.
        'Working',
        { label: 'Last call', source: 'server' },
      ]}
      stacked
    >
      {shown.map((agent) => (
        <AgentRow
          key={`${agent.deploymentId ?? agent.appId ?? ''} ${agent.clinic?.id ?? ''}`}
          agent={agent}
        />
      ))}
    </Table>
  );
};

/**
 * Every agent on the Sarvam account: whose it is, its number, and whether it works.
 *
 * READ FROM SARVAM AND NEVER CHANGED HERE. A number that was bought and never given to an agent is
 * not listed, because Sarvam's API does not say which those are.
 */
export const AgentsPage = () => {
  const { data, error, isError, isFetching, fulfilledTimeStamp, refetch } = useAgentsQuery();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<AgentFilter>('all');
  const toast = useToast();

  const readAgain = async (): Promise<void> => {
    const answer = await refetch();
    if (answer.isError) {
      toast.error(toProblemDetails(answer.error)?.detail ?? 'The agents could not be loaded.');
    } else if (answer.data?.problem === null) {
      toast.success('Read from Sarvam.');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <p className="m-0 text-muted text-sm">
        {data?.problem === null &&
          fulfilledTimeStamp !== undefined &&
          `Read from Sarvam ${agoText(new Date(fulfilledTimeStamp).toISOString())}. `}
        An agent, its prompt, tool calls and number are changed in Sarvam. Which clinic it answers
        for is set on that clinic’s AI agent page.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:max-w-xs">
          <Field
            label="Search"
            type="search"
            placeholder="Agent, clinic or number"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        </div>
        <div className="w-full sm:w-52">
          <SelectField
            label="Show"
            value={filter}
            options={AGENT_FILTERS}
            onChange={(chosen) => {
              setFilter(AGENT_FILTERS.find(({ value }) => value === chosen)?.value ?? 'all');
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:ml-auto">
          <SarvamLink>Open Sarvam</SarvamLink>
          <Button
            kind="secondary"
            loading={isFetching && data !== undefined}
            onClick={() => void readAgain()}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Read from Sarvam
          </Button>
        </div>
      </div>

      {data === undefined ? (
        isError ? (
          <LoadFailed
            message={toProblemDetails(error)?.detail ?? 'The agents could not be loaded.'}
            onRetry={() => {
              void refetch();
            }}
          />
        ) : (
          <TableSkeleton label="Loading the agents" columns={6} />
        )
      ) : (
        <>
          {data.problem !== null && <Alert kind="warning">{PROBLEMS[data.problem]}</Alert>}
          <AgentTable items={data.items} search={search} filter={filter} />
        </>
      )}
    </div>
  );
};
