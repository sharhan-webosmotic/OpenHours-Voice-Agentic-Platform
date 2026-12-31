import { useState } from 'react';
import { sarvamMappingSchema } from '@clinicai/shared';
import type { ClinicDetailView, SarvamSecretRegeneration } from '@clinicai/api-client';
import { Field } from '../../../components/ui/Field';
import { useToast } from '../../../components/ui/Toast';
import { cn } from '../../../components/ui/cn';
import { SectionCard } from '../SectionCard';
import { useDraft } from '../useDraft';
import { applyServerErrors, useSaveSarvamMapping } from '../useClinics';
import { SecretsPanel } from './SecretsPanel';
import { ShownOnceSecret } from './ShownOnceSecret';

/**
 * The Sarvam mapping, copied by hand out of Sarvam's console into ours.
 *
 * NOTHING HERE PROVISIONS ANYTHING. The agent, its deployment and its phone number are
 * created in Sarvam by a person (D-004, D-005), and this records what they created so that an
 * inbound call can be resolved to a clinic and a tool call can be authenticated.
 * `docs/features/pilot-clinic.md` has the order those manual steps go in.
 *
 * BOTH SECRETS ARE OURS TO GENERATE AND ARE SHOWN ONCE. They are minted on the first save,
 * returned in that one response, and stored only as hashes: the same arrangement as a
 * temporary password (D-003) and for the same reason, which is that a secret the platform can
 * read back is a secret an attacker can read back. They are held in this component's state
 * only, and leaving while one is on screen asks first.
 */

type Draft = {
  readonly sarvamAppId: string;
  readonly sarvamAppVersion: string;
  readonly sarvamDeploymentId: string;
  readonly sarvamConnectionId: string;
  readonly agentPhone: string;
  readonly clinicPhone: string;
  readonly promptVersion: string;
};

const FIELDS: readonly {
  readonly heading: string;
  /** How its fields stand where the two groups are side by side: both come out two rows tall. */
  readonly columns: string;
  readonly fields: readonly {
    readonly key: keyof Draft;
    readonly label: string;
    readonly hint?: string;
  }[];
}[] = [
  {
    heading: 'Phone numbers',
    columns: '@4xl:grid-cols-1',
    fields: [
      {
        key: 'agentPhone',
        label: 'Agent phone number',
        hint: 'The number patients dial. No two clinics can share one.',
      },
      {
        key: 'clinicPhone',
        label: 'Clinic phone number',
        hint: "The clinic's own line, for callers who need a person.",
      },
    ],
  },
  {
    heading: 'From the Sarvam console',
    columns: '@4xl:grid-cols-3',
    fields: [
      { key: 'sarvamAppId', label: 'Sarvam app id' },
      { key: 'sarvamAppVersion', label: 'App version' },
      { key: 'sarvamDeploymentId', label: 'Deployment id' },
      { key: 'sarvamConnectionId', label: 'Connection id' },
      {
        key: 'promptVersion',
        label: 'Master prompt version',
        hint: 'The version you pasted into Sarvam. Its name is on the Master prompt page.',
      },
    ],
  },
];

/** Empty means "not collected yet", a legitimate state for every field here. */
const payloadOf = (draft: Draft) =>
  Object.fromEntries(
    Object.entries(draft).map(([key, value]) => [key, value.trim() === '' ? null : value]),
  );

export const SarvamMappingSection = ({
  clinic,
  canWrite,
  missing,
}: {
  readonly clinic: ClinicDetailView;
  readonly canWrite: boolean;
  readonly missing: readonly string[];
}) => {
  const mapping = clinic.sarvamMapping;
  const { draft, saved, dirty, setDraft, discard, settle } = useDraft<Draft>(() => ({
    sarvamAppId: mapping?.sarvamAppId ?? '',
    sarvamAppVersion: mapping?.sarvamAppVersion ?? '',
    sarvamDeploymentId: mapping?.sarvamDeploymentId ?? '',
    sarvamConnectionId: mapping?.sarvamConnectionId ?? '',
    agentPhone: mapping?.agentPhone ?? '',
    clinicPhone: clinic.organisation.clinicPhone ?? '',
    promptVersion: mapping?.promptVersion ?? '',
  }));
  const [error, setError] = useState<string | undefined>(undefined);
  const [issued, setIssued] = useState<{ toolSecret?: string; webhookSecret?: string }>({});
  const toast = useToast();
  const save = useSaveSarvamMapping(clinic.organisation.id);

  const send = async (values: Draft, regenerate: SarvamSecretRegeneration): Promise<void> => {
    setError(undefined);
    setIssued({});

    const parsed = sarvamMappingSchema.safeParse(payloadOf(values));

    if (!parsed.success) {
      setError(parsed.error.issues.map((issue) => issue.message).join(' '));
      return;
    }

    try {
      const result = await save.mutateAsync({ mapping: parsed.data, regenerate });
      setIssued(result);

      // Replacing a secret sends what was last saved, so edits in progress stay unsaved.
      if (values === draft) {
        const { agentPhone, clinicPhone } = parsed.data;
        // The numbers as they are stored, with their country code, not as they were typed.
        settle({ ...values, agentPhone: agentPhone ?? '', clinicPhone: clinicPhone ?? '' });
      }
      toast.success(values === draft ? 'Connection saved.' : 'Secret replaced.');
    } catch (caught) {
      setError(applyServerErrors(caught, () => undefined) ?? 'The connection was not saved.');
    }
  };

  const secretShown = issued.toolSecret !== undefined || issued.webhookSecret !== undefined;

  return (
    <SectionCard
      title="Connection"
      source="pasted"
      description="The agent and number made for this clinic in Sarvam, copied here so its calls can be matched to it. Nothing here changes Sarvam."
      missing={missing}
      canWrite={canWrite}
      wide
      form={{
        dirty,
        saving: save.isPending,
        error,
        submit: () => {
          void send(draft, {});
        },
        discard: () => {
          discard();
          setError(undefined);
        },
        holding: secretShown
          ? {
              title: 'Have you copied the secret?',
              body: 'It is shown once. Leaving this section clears it, and a lost secret has to be replaced.',
            }
          : undefined,
      }}
    >
      {issued.webhookSecret !== undefined && (
        <ShownOnceSecret
          key={issued.webhookSecret}
          title="Copy this webhook secret now. It is shown once."
          value={issued.webhookSecret}
          copyLabel="Copy the webhook secret"
        >
          {/* The path, not the whole URL: the host differs per environment. */}
          It goes at the end of this clinic&rsquo;s webhook URL in Sarvam, as{' '}
          <code className="font-mono">/webhooks/sarvam/&lt;secret&gt;</code>. Without it the agent
          answers calls normally and none of them reach the call history.
        </ShownOnceSecret>
      )}

      {issued.toolSecret !== undefined && (
        <ShownOnceSecret
          key={issued.toolSecret}
          title="Copy this tool secret now. It is shown once."
          value={issued.toolSecret}
          copyLabel="Copy the tool secret"
        >
          Paste it into the agent&rsquo;s tools in Sarvam. It cannot be shown again: a lost one has
          to be replaced.
        </ShownOnceSecret>
      )}

      <div className="grid gap-x-10 gap-y-6 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
        {FIELDS.map((group) => (
          <fieldset key={group.heading} className="m-0 min-w-0 border-0 p-0">
            <legend className="mb-3 p-0 font-semibold text-default text-sm">{group.heading}</legend>
            <div className={cn('grid gap-4 sm:grid-cols-2', group.columns)}>
              {group.fields.map((field) => (
                <Field
                  key={field.key}
                  label={field.label}
                  hint={field.hint}
                  disabled={!canWrite}
                  value={draft[field.key]}
                  onChange={(event) => {
                    const { value } = event.target;
                    setDraft((previous) => ({ ...previous, [field.key]: value }));
                  }}
                />
              ))}
            </div>
          </fieldset>
        ))}
      </div>

      <SecretsPanel
        mapping={mapping}
        canWrite={canWrite}
        busy={save.isPending}
        onRegenerate={(regenerate) => send(saved, regenerate)}
      />
    </SectionCard>
  );
};
