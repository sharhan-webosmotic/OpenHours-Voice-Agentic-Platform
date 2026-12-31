import { Link, useNavigate } from 'react-router';
import type { PlatformAgent } from '@clinicai/api-client';
import { Badge, Cell, Row } from '../../components/ui/Table';
import { agoText } from '../../lib/dates';
import { sectionPath } from '../clinics/clinicSections';
import { healthOf, numbersOf, recordDifferences } from './agentHealth';

const STATE_WORDS: Readonly<Record<PlatformAgent['state'], string>> = {
  ACTIVE: 'Active',
  PAUSED: 'Paused',
  UNKNOWN: 'Not known',
  NOT_IN_SARVAM: 'Not listed',
};

/** What saving the agent on a clinic's page asks for. */
const Ids = ({ agent }: { readonly agent: PlatformAgent }) => (
  <span className="flex flex-col break-all text-muted text-xs">
    <span>App ID {agent.appId}</span>
    <span>Deployment ID {agent.deploymentId}</span>
  </span>
);

const RecordCheck = ({ agent }: { readonly agent: PlatformAgent }) => {
  const differences = recordDifferences(agent);

  if (differences === undefined) {
    return null;
  }
  return (
    <span className="flex flex-col items-start gap-1">
      {differences.length === 0 ? (
        <span className="whitespace-nowrap">
          <span className="text-muted md:sr-only">Our record </span>
          <span>Up to date</span>
        </span>
      ) : (
        differences.map((difference) => (
          <Badge key={difference} kind="warning">
            {difference}
          </Badge>
        ))
      )}
    </span>
  );
};

export const AgentRow = ({ agent }: { readonly agent: PlatformAgent }) => {
  const navigate = useNavigate();
  const { clinic, version } = agent;
  const health = healthOf(agent);
  const path = clinic === null ? undefined : sectionPath(clinic.id, 'agent');
  const numbers = numbersOf(agent);
  const title = agent.name ?? numbers[0] ?? 'Agent with no name';

  return (
    <Row
      onClick={
        path === undefined
          ? undefined
          : () => {
              void navigate(path);
            }
      }
    >
      <Cell className="max-md:col-span-2">
        <span className="flex flex-col gap-0.5">
          {path === undefined ? (
            <span className="font-semibold">{title}</span>
          ) : (
            <Link
              to={path}
              className="font-semibold hover:underline"
              // The row would navigate too, putting the page in the history twice.
              onClick={(event) => {
                event.stopPropagation();
              }}
            >
              {title}
            </Link>
          )}
          {agent.name !== null && (
            <span className="text-muted text-xs">{numbers.join(', ') || 'No number'}</span>
          )}
        </span>
      </Cell>
      <Cell>
        {STATE_WORDS[agent.state]}
        {version !== null && (
          <>
            {', '}
            <span className="whitespace-nowrap">version {version}</span>
          </>
        )}
      </Cell>
      <Cell className="max-md:col-span-2">
        {clinic === null ? (
          <span className="flex flex-col gap-0.5">
            <span className="text-muted">No clinic</span>
            <Ids agent={agent} />
          </span>
        ) : (
          clinic.name
        )}
      </Cell>
      <Cell>
        <RecordCheck agent={agent} />
      </Cell>
      <Cell className="max-md:col-span-2">
        <span className="flex flex-col items-start gap-1">
          <Badge kind={health.kind}>{health.text}</Badge>
          {health.reason !== undefined && (
            <span className="text-muted text-xs">{health.reason}</span>
          )}
        </span>
      </Cell>
      <Cell muted>
        {clinic !== null && (
          <span className="whitespace-nowrap">
            {clinic.lastCallAt === null ? (
              'No calls yet'
            ) : (
              <>
                <span className="md:sr-only">Last call </span>
                {agoText(clinic.lastCallAt)}
              </>
            )}
          </span>
        )}
      </Cell>
    </Row>
  );
};
