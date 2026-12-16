import { CircleMinus, RotateCcw } from 'lucide-react';
import type { AiHoursView, DeviceSim } from '@clinicai/api-client';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { errorMessage } from '../../lib/problem';
import { AiHoursRow, aiHoursTitle } from '../ai-hours/AiHoursRow';
import { useRemoveAiHoursFromSimMutation, useRestoreAiHoursToSimMutation } from '../ai-hours/api';

/** Remove from this SIM, or put back: the only change to AI hours made from a phone's page. */
const SimAction = ({
  aiHours,
  sim,
  removed,
}: {
  readonly aiHours: AiHoursView;
  readonly sim: DeviceSim;
  readonly removed: boolean;
}) => {
  const [remove, removing] = useRemoveAiHoursFromSimMutation();
  const [restore, restoring] = useRestoreAiHoursToSimMutation();
  const toast = useToast();
  const slot = `SIM ${String(sim.slot)}`;
  const title = aiHoursTitle(aiHours);
  const busy = removing.isLoading || restoring.isLoading;

  const run = async () => {
    const target = { aiHoursId: aiHours.id, simId: sim.id };
    try {
      if (removed) {
        await restore(target).unwrap();
        toast.success(`${title} is back on ${slot}`);
      } else {
        await remove(target).unwrap();
        toast.success(`${title} removed from ${slot}`);
      }
    } catch (error) {
      toast.error(errorMessage(error, 'The AI hours on this SIM could not be changed.'));
    }
  };

  return removed ? (
    <Button
      kind="secondary"
      size="sm"
      loading={busy}
      aria-label={`Add ${title} back to ${slot}`}
      onClick={() => void run()}
    >
      <RotateCcw size={14} aria-hidden="true" />
      Add back
    </Button>
  ) : (
    <Button
      kind="ghost"
      size="sm"
      loading={busy}
      aria-label={`Remove ${title} from ${slot}`}
      title={`Stop these hours on ${slot}. They stay on the AI hours tab.`}
      onClick={() => void run()}
    >
      <CircleMinus size={14} aria-hidden="true" />
      Remove
    </Button>
  );
};

/**
 * The AI hours one SIM follows (D-041): the windows that reach its phone, in week order. Each
 * can be removed from this SIM alone, which keeps it on the AI hours tab and on the phone's
 * other SIMs, and a removed one stays listed here, marked, so it can be put back.
 */
export const SimAiHours = ({
  sim,
  rows,
  timeZone,
  canEdit,
}: {
  readonly sim: DeviceSim;
  readonly rows: readonly AiHoursView[];
  readonly timeZone: string;
  readonly canEdit: boolean;
}) => {
  const slot = `SIM ${String(sim.slot)}`;

  if (rows.length === 0) {
    return (
      <p className="m-0 text-muted text-sm">
        No AI hours reach this phone yet. Add them on the AI hours tab.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <h5 className="m-0 font-semibold text-[0.6875rem] text-subtle uppercase tracking-wide">
        AI hours on {slot}
      </h5>
      <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label={`AI hours on ${slot}`}>
        {rows.map((row) => {
          const removed = row.removedSimIds.includes(sim.id);
          return (
            <AiHoursRow
              key={row.id}
              aiHours={row}
              timeZone={timeZone}
              compact
              dimmed={removed}
              actions={
                removed || canEdit ? (
                  <>
                    {removed && <Badge kind="neutral">Removed from this SIM</Badge>}
                    {canEdit && <SimAction aiHours={row} sim={sim} removed={removed} />}
                  </>
                ) : undefined
              }
            />
          );
        })}
      </ul>
    </div>
  );
};
