import { useState } from 'react';
import type { SarvamMappingView, SarvamSecretRegeneration } from '@clinicai/api-client';
import { Button } from '../../../components/ui/Button';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';

/**
 * Whether each secret exists, and the way to replace one.
 *
 * REPLACING ASKS FIRST, AND SAYS WHAT BREAKS. Each secret is replaced on its own, never as a
 * side effect of the other, because they break different things until the new value is pasted
 * into Sarvam: a new tool secret stops the agent checking availability and booking, and a new
 * webhook secret stops calls reaching the call history.
 */

type Secret = keyof SarvamSecretRegeneration;

const SECRETS = [
  {
    key: 'toolSecret',
    name: 'tool secret',
    purpose: 'Lets the AI receptionist check availability and book.',
    warning:
      'The agent keeps answering calls, but it cannot check availability, book, reschedule or cancel until the new tool secret is pasted into Sarvam. The webhook secret is not changed, so calls keep reaching the call history.',
  },
  {
    key: 'webhookSecret',
    name: 'webhook secret',
    purpose: 'Lets finished calls reach the call history.',
    warning:
      "Calls stop reaching this clinic's call history, and are not recorded here, until the new webhook URL is pasted into Sarvam. The tool secret is not changed, so the agent keeps answering and booking.",
  },
] as const satisfies readonly {
  readonly key: Secret;
  readonly name: string;
  readonly purpose: string;
  readonly warning: string;
}[];

const setOn = (at: string | null): string =>
  at === null
    ? 'Set.'
    : `Set on ${new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}.`;

const stateOf = (mapping: SarvamMappingView, secret: Secret): string => {
  if (secret === 'toolSecret') {
    return setOn(mapping.toolSecretSetAt);
  }
  return mapping.webhookSecretSet
    ? setOn(mapping.webhookSecretSetAt)
    : 'Not set: this clinic was connected before webhook secrets existed. Saving creates one and leaves the tool secret alone.';
};

export const SecretsPanel = ({
  mapping,
  canWrite,
  busy,
  onRegenerate,
}: {
  readonly mapping: SarvamMappingView | null;
  readonly canWrite: boolean;
  readonly busy: boolean;
  /** Resolves when the request has settled either way, which closes the question. */
  readonly onRegenerate: (regenerate: SarvamSecretRegeneration) => Promise<void>;
}) => {
  const [asking, setAsking] = useState<(typeof SECRETS)[number] | undefined>(undefined);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="m-0 font-semibold text-default text-sm">Secrets</h3>
        {mapping?.toolSecretSet === true && (
          <p className="m-0 text-muted text-xs">Neither secret can be shown again.</p>
        )}
      </div>

      {mapping?.toolSecretSet !== true ? (
        <p className="m-0 text-muted text-xs leading-relaxed">
          Not set yet. Both are created, and shown once, the first time this section is saved.
        </p>
      ) : (
        <ul className="m-0 grid list-none gap-4 p-0 @4xl:grid-cols-2">
          {SECRETS.map((secret) => (
            <li
              key={secret.key}
              className="flex items-center justify-between gap-4 rounded-xl border border-border-chrome p-4 max-sm:flex-col max-sm:items-start"
            >
              <div className="flex min-w-0 flex-col gap-0.5 text-xs">
                <span className="font-semibold text-default text-sm first-letter:uppercase">
                  {secret.name}
                </span>
                <span className="text-muted">{secret.purpose}</span>
                <span className="text-muted">{stateOf(mapping, secret.key)}</span>
              </div>
              {canWrite && (
                <Button
                  kind="secondary"
                  size="sm"
                  onClick={() => {
                    setAsking(secret);
                  }}
                >
                  Replace the {secret.name}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {asking !== undefined && (
        <ConfirmDialog
          title={`Replace the ${asking.name}?`}
          confirmLabel="Replace it"
          busy={busy}
          onConfirm={() => {
            void onRegenerate({ [asking.key]: true }).then(() => {
              setAsking(undefined);
            });
          }}
          onCancel={() => {
            setAsking(undefined);
          }}
        >
          <p className="m-0">{asking.warning}</p>
          <p className="m-0">Only do this if the current one has been lost or exposed.</p>
        </ConfirmDialog>
      )}
    </div>
  );
};
