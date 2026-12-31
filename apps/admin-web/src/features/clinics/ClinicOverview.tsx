import type { ClinicDetailView } from '@clinicai/api-client';
import { useAllows } from '../../lib/useCan';
import { AgentCard } from './AgentCard';
import { ClinicAtAGlance } from './ClinicAtAGlance';
import { ClinicWeek } from './ClinicWeek';
import { SetupCard } from './setup/SetupCard';

/** Where a clinic stands: what is left to do, its agent and its own details. */
export const ClinicOverview = ({ clinic }: { readonly clinic: ClinicDetailView }) => {
  const allows = useAllows();

  return (
    <div className="flex flex-col gap-5">
      <SetupCard clinic={clinic} />
      <div className="grid items-start gap-5 xl:grid-cols-2">
        {allows('agent', 'read') && <AgentCard clinic={clinic} />}
        <ClinicAtAGlance clinic={clinic} />
      </div>
      {allows('reports', 'read') && <ClinicWeek clinicId={clinic.organisation.id} />}
    </div>
  );
};
