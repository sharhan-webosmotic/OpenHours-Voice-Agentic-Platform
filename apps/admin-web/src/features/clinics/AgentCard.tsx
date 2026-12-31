import type { ClinicDetailView } from '@clinicai/api-client';
import { ButtonLink } from '../../components/ui/ButtonLink';
import { Card, CardHeader } from '../../components/ui/Card';
import { Fact, Facts } from '../../components/ui/Facts';
import { Badge } from '../../components/ui/Table';
import { dateText } from '../../lib/dates';
import { AGENT_BADGE } from './clinicLabels';
import { sectionPath } from './clinicSections';

/** The agent at a glance: whether it is connected, on which number and with which prompt. */
export const AgentCard = ({ clinic }: { readonly clinic: ClinicDetailView }) => {
  const { id: clinicId } = clinic.organisation;
  const { sarvamMapping: mapping, voiceAgent } = clinic;
  const badge = AGENT_BADGE[voiceAgent.state];

  return (
    <Card>
      <CardHeader title="AI agent" aside={<Badge kind={badge.kind}>{badge.text}</Badge>} />
      {mapping === null || voiceAgent.state === 'NOT_CONFIGURED' ? (
        <div className="flex flex-col items-start gap-4">
          <p className="m-0 text-muted text-sm">This clinic has no agent yet.</p>
          <ButtonLink kind="secondary" to={sectionPath(clinicId, 'agent')}>
            Set up the agent
          </ButtonLink>
        </div>
      ) : (
        <Facts source="pasted">
          <Fact label="Number patients dial">{mapping.agentPhone ?? 'Not recorded'}</Fact>
          <Fact label="Agent version">{mapping.sarvamAppVersion ?? 'Not recorded'}</Fact>
          <Fact label="Master prompt">{mapping.promptVersion ?? 'Not recorded'}</Fact>
          <Fact label="Tool secret">
            {mapping.toolSecretSetAt === null
              ? 'Not created'
              : `Created ${dateText(mapping.toolSecretSetAt)}`}
          </Fact>
        </Facts>
      )}
    </Card>
  );
};
