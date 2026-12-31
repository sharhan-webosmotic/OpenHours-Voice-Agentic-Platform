import type { ClinicDetailView } from '@clinicai/api-client';
import { CopyButton } from '../../../components/ui/CopyButton';
import { askClinic } from './missingQuestions';

/** Turns what is still missing into a message to send the clinic, in words it understands. */
export const AskClinic = ({ clinic }: { readonly clinic: ClinicDetailView }) => {
  const message = askClinic(clinic);

  return message === undefined ? null : (
    <div className="flex flex-col items-start gap-2.5">
      <p className="m-0 text-muted text-xs leading-relaxed">
        Waiting on the clinic? Copy a message that asks for everything still missing.
      </p>
      <CopyButton value={message} label="Copy the questions" />
    </div>
  );
};
