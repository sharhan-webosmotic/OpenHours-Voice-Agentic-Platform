import { ButtonLink } from '../../../components/ui/ButtonLink';
import { Fact, Facts } from '../../../components/ui/Facts';
import { NumberedStep } from '../agent/NumberedStep';
import { SarvamLink } from '../agent/SarvamLink';
import { sectionPath } from '../clinicSections';
import { StepCard, type StepProps } from './StepCard';
import { useStepSave } from './useStepSave';

/**
 * The clinic's own agent and number.
 *
 * THE ANSWERS LIVE IN TWO SECTIONS OF THE CLINIC and are linked to from here, not asked again:
 * saving the connection shows its secrets once, and one place to copy those from is enough.
 */
export const AgentStep = ({ clinic, flow }: StepProps) => {
  const { saving, error, save } = useStepSave(flow);
  const { id: clinicId } = clinic.organisation;
  const mapping = clinic.sarvamMapping;
  const linked = mapping?.sarvamAppId != null && mapping.agentPhone != null;

  return (
    <StepCard
      title="Give it an AI agent"
      help="The agent, its prompt and its number are made in Sarvam. Here we record which one belongs to this clinic."
      flow={flow}
      unsaved={false}
      saving={saving}
      error={error}
      onSave={() => save(() => Promise.resolve(undefined))}
    >
      <ol className="m-0 flex list-none flex-col p-0">
        <NumberedStep number={1} title="Make the agent in Sarvam" done={linked} waiting={false}>
          <p className="m-0 max-w-prose text-muted text-sm leading-relaxed">
            Paste this clinic&rsquo;s master prompt into it, and give it a phone number.
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <ButtonLink kind="secondary" to={sectionPath(clinicId, 'prompt')}>
              Get the prompt
            </ButtonLink>
            <SarvamLink>Open Sarvam</SarvamLink>
          </div>
        </NumberedStep>
        <NumberedStep number={2} title="Record it here" done={flow.done} waiting={false}>
          {linked && (
            <Facts source="pasted">
              <Fact label="App id">{mapping.sarvamAppId}</Fact>
              <Fact label="Number patients dial">{mapping.agentPhone}</Fact>
            </Facts>
          )}
          <p className="m-0 max-w-prose text-muted text-sm leading-relaxed">
            Copy its ids and number from Sarvam. Saving creates the two secrets it needs, and shows
            them once.
          </p>
          <div>
            <ButtonLink
              kind={flow.done ? 'secondary' : 'primary'}
              to={sectionPath(clinicId, 'agent')}
            >
              Open the connection
            </ButtonLink>
          </div>
        </NumberedStep>
      </ol>
    </StepCard>
  );
};
