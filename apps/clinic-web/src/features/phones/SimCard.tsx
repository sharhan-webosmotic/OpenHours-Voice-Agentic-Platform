import type { ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import type { DeviceDetail, DeviceSim } from '@clinicai/api-client';
import { Badge } from '../../components/ui/Table';
import { FORWARDING, phoneModel } from './phoneDetails';

/** "SIM 1", then whatever the phone told us about it beyond the network. */
const simDetails = (sim: DeviceSim): string | null => {
  const parts = [sim.simName, sim.phoneNumber].filter(
    (part): part is string => part !== null && part !== '' && part !== sim.carrierName,
  );
  return parts.length === 0 ? null : parts.join(' · ');
};

/**
 * One SIM in a phone (D-034): who it is and whether its forwarding works, then whatever the
 * caller puts below, which on the Clinic phones tab is the AI hours this SIM follows (D-041).
 */
export const SimCard = ({
  sim,
  children,
}: {
  readonly sim: DeviceSim;
  readonly children?: ReactNode;
}) => {
  const forwarding = FORWARDING[sim.forwardingStatus];
  const details = simDetails(sim);
  const headingId = `sim-${sim.id}`;

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card"
    >
      <header className="flex items-start justify-between gap-3 border-border border-b bg-surface-sunken px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent font-bold text-inverse text-sm shadow-accent"
          >
            {`SIM${String(sim.slot)}`}
          </span>
          <div className="flex min-w-0 flex-col">
            {/* Named in full for a screen reader: the slot badge beside it is decoration. */}
            <h4
              id={headingId}
              aria-label={`SIM ${String(sim.slot)}: ${sim.carrierName ?? 'no network name'}`}
              className="m-0 truncate font-bold text-base text-default"
            >
              {sim.carrierName ?? `SIM ${String(sim.slot)}`}
            </h4>
            <span className="truncate text-muted text-xs">
              {details ?? 'Number not shared by the phone'}
            </span>
          </div>
        </div>
        <Badge kind={forwarding.kind}>{forwarding.label}</Badge>
      </header>

      {sim.forwardingStatus !== 'VERIFIED' && (
        <p className="m-0 flex items-start gap-2 bg-warning-surface px-5 py-3 text-warning text-xs">
          <TriangleAlert size={14} aria-hidden="true" className="mt-px shrink-0" />
          Calls on this SIM reach the AI receptionist only after call forwarding is set up and
          tested in the CallFlow app on this phone.
        </p>
      )}
      {children !== undefined && <div className="px-5 py-4">{children}</div>}
    </section>
  );
};

/** What the phone is called on screen when it has no label of its own worth showing. */
export const phoneTitle = (
  phone: Pick<DeviceDetail, 'label' | 'manufacturer' | 'model'>,
): string => (phone.label.trim() === '' ? (phoneModel(phone) ?? 'Phone') : phone.label);
