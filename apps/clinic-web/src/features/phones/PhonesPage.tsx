import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { LogOut, Pencil, Plus, Smartphone, Trash2 } from 'lucide-react';
import type { AiHoursView, DeviceDetail, DeviceSim, DeviceSummary } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Overlay } from '../../components/ui/Overlay';
import { ListSkeleton, PageSkeleton } from '../../components/ui/Skeleton';
import { MetricRow } from '../../components/ui/Stat';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { useToast } from '../../components/ui/Toast';
import { formatDateTime } from '../../lib/clinicTime';
import { errorMessage } from '../../lib/problem';
import { useCan } from '../../lib/useCan';
import { AiHoursDialog } from './AiHoursDialog';
import {
  FORWARDING,
  describeDays,
  describeOrigin,
  describeSim,
  describeWindow,
  phoneModel,
} from './aiHours';
import {
  useDeleteAiHoursMutation,
  useDeviceQuery,
  useDevicesQuery,
  useSignOutDeviceMutation,
} from './api';

/**
 * The clinic's CallFlow phones (D-034).
 *
 * Every phone the owner has signed in to the app is listed, with no limit. Choosing one shows
 * its SIMs and, on each SIM, the AI hours: the times that SIM's calls go to the AI
 * receptionist. Those hours are the same rows the phone shows, added, edited and deleted from
 * either side. How the phone routes calls (always AI, ring at reception, or follow the hours)
 * is chosen on the phone and is not shown or changed here.
 */

type Editing =
  | { readonly kind: 'add'; readonly simId: string }
  | { readonly kind: 'edit'; readonly aiHours: AiHoursView };

const Retry = ({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry: () => void;
}) => (
  <div className="flex flex-col items-start gap-3">
    <Alert kind="danger">{message}</Alert>
    <Button kind="secondary" onClick={onRetry}>
      Try again
    </Button>
  </div>
);

const SignedInBadge = ({ phone }: { readonly phone: DeviceSummary }) => (
  <Badge kind={phone.signedIn ? 'success' : 'neutral'}>
    {phone.signedIn ? 'Signed in' : 'Signed out'}
  </Badge>
);

const PhoneList = ({
  phones,
  selectedId,
  onSelect,
}: {
  readonly phones: readonly DeviceSummary[];
  readonly selectedId: string | undefined;
  readonly onSelect: (id: string) => void;
}) => (
  <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Phones">
    {phones.map((phone) => {
      const selected = phone.id === selectedId;
      return (
        <li key={phone.id}>
          <button
            type="button"
            aria-current={selected ? 'true' : undefined}
            onClick={() => onSelect(phone.id)}
            className={cn(
              'flex w-full flex-col gap-1 rounded-2xl border px-4 py-3 text-left transition-colors',
              selected
                ? 'border-accent bg-accent-surface'
                : 'border-border bg-surface hover:border-accent',
            )}
          >
            <span className="flex items-center justify-between gap-2">
              <strong className="truncate font-semibold text-default text-sm">{phone.label}</strong>
              <SignedInBadge phone={phone} />
            </span>
            <span className="truncate text-muted text-xs">
              {[
                phoneModel(phone),
                `${String(phone.sims.filter((sim) => !sim.removed).length)} SIM`,
                `${String(phone.aiHoursCount)} AI hours`,
              ]
                .filter((part) => part !== null)
                .join(' · ')}
            </span>
          </button>
        </li>
      );
    })}
  </ul>
);

const SignOutButton = ({ phone }: { readonly phone: DeviceDetail }) => {
  const [confirming, setConfirming] = useState(false);
  const [signOut, signingOut] = useSignOutDeviceMutation();
  const toast = useToast();

  const confirm = async () => {
    try {
      await signOut({ deviceId: phone.id }).unwrap();
      toast.success('Phone signed out');
      setConfirming(false);
    } catch (error) {
      toast.error(errorMessage(error, 'The phone could not be signed out.'));
    }
  };

  return (
    <>
      <Button kind="secondary" size="sm" onClick={() => setConfirming(true)}>
        <LogOut size={14} aria-hidden="true" />
        Sign out this phone
      </Button>
      {confirming && (
        <Overlay
          title={`Sign out ${phone.label}?`}
          onClose={() => setConfirming(false)}
          footer={
            <>
              <Button
                kind="secondary"
                disabled={signingOut.isLoading}
                onClick={() => setConfirming(false)}
              >
                Keep signed in
              </Button>
              <Button kind="danger" loading={signingOut.isLoading} onClick={() => void confirm()}>
                Sign out
              </Button>
            </>
          }
        >
          <p className="m-0 text-default text-sm">
            The phone stops sending calls to the AI receptionist and rings for every call until the
            clinic owner signs in on it again. Its AI hours are kept and work again after that.
          </p>
        </Overlay>
      )}
    </>
  );
};

const DeleteAiHours = ({
  deviceId,
  aiHours,
  onClose,
}: {
  readonly deviceId: string;
  readonly aiHours: AiHoursView;
  readonly onClose: () => void;
}) => {
  const [remove, removing] = useDeleteAiHoursMutation();
  const toast = useToast();

  const confirm = async () => {
    try {
      await remove({ deviceId, aiHoursId: aiHours.id, version: aiHours.version }).unwrap();
      toast.success('AI hours deleted');
    } catch (error) {
      toast.error(errorMessage(error, 'The AI hours could not be deleted.'));
    }
    onClose();
  };

  return (
    <Overlay
      title="Delete these AI hours?"
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" disabled={removing.isLoading} onClick={onClose}>
            Keep
          </Button>
          <Button kind="danger" loading={removing.isLoading} onClick={() => void confirm()}>
            Delete
          </Button>
        </>
      }
    >
      <p className="m-0 text-default text-sm">
        {describeDays(aiHours.daysMask)}, {describeWindow(aiHours.startMinute, aiHours.endMinute)}{' '}
        is removed from the phone as well. Calls in those hours stop going to the AI receptionist.
      </p>
    </Overlay>
  );
};

const AiHoursRow = ({
  phone,
  aiHours,
  canEdit,
  canDelete,
  onEdit,
  onDelete,
}: {
  readonly phone: DeviceDetail;
  readonly aiHours: AiHoursView;
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}) => {
  const edited = aiHours.version > 1;
  const origin = edited ? aiHours.updatedFrom : aiHours.createdFrom;
  const when = edited ? aiHours.updatedAt : aiHours.createdAt;
  const title = `${describeDays(aiHours.daysMask)}, ${describeWindow(aiHours.startMinute, aiHours.endMinute)}`;

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 border-border-chrome border-b py-3 last:border-b-0">
      <div className={cn('flex min-w-0 flex-col gap-0.5', !aiHours.enabled && 'opacity-60')}>
        <span className="flex flex-wrap items-center gap-2">
          <strong className="font-semibold text-default text-sm">{title}</strong>
          {!aiHours.enabled && <Badge kind="neutral">Off</Badge>}
        </span>
        {aiHours.name !== null && <span className="text-default text-sm">{aiHours.name}</span>}
        <span className="text-muted text-xs">
          {edited ? 'Changed' : 'Added'} {describeOrigin(origin, phone)},{' '}
          {formatDateTime(when, phone.timezone)}
        </span>
      </div>
      {(canEdit || canDelete) && (
        <div className="flex gap-2">
          {canEdit && (
            <Button kind="ghost" size="sm" aria-label={`Edit ${title}`} onClick={onEdit}>
              <Pencil size={14} aria-hidden="true" />
              Edit
            </Button>
          )}
          {canDelete && (
            <Button kind="ghost" size="sm" aria-label={`Delete ${title}`} onClick={onDelete}>
              <Trash2 size={14} aria-hidden="true" />
              Delete
            </Button>
          )}
        </div>
      )}
    </li>
  );
};

const SimCard = ({
  phone,
  sim,
  canEdit,
  canDelete,
  onAdd,
  onEdit,
  onDelete,
}: {
  readonly phone: DeviceDetail;
  readonly sim: DeviceSim;
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  readonly onAdd: () => void;
  readonly onEdit: (aiHours: AiHoursView) => void;
  readonly onDelete: (aiHours: AiHoursView) => void;
}) => {
  const hours = phone.aiHours.filter((row) => row.simId === sim.id);
  const forwarding = FORWARDING[sim.forwardingStatus];

  return (
    <Card>
      <CardHeader
        as="h3"
        title={describeSim(sim)}
        description={
          sim.removed
            ? 'This SIM is no longer in the phone. Its AI hours are kept for when it is put back.'
            : undefined
        }
        aside={
          sim.removed ? (
            <Badge kind="neutral">Removed</Badge>
          ) : (
            <Badge kind={forwarding.kind}>{forwarding.label}</Badge>
          )
        }
      />
      {!sim.removed && sim.forwardingStatus !== 'VERIFIED' && (
        <div className="mb-3">
          <Alert kind="warning">
            Calls on this SIM reach the AI receptionist only after call forwarding is set up and
            tested in the CallFlow app on this phone.
          </Alert>
        </div>
      )}
      {hours.length === 0 ? (
        <p className="m-0 text-muted text-sm">No AI hours on this SIM.</p>
      ) : (
        <ul className="m-0 list-none p-0" aria-label={`AI hours on SIM ${String(sim.slot)}`}>
          {hours.map((row) => (
            <AiHoursRow
              key={row.id}
              phone={phone}
              aiHours={row}
              canEdit={canEdit}
              canDelete={canDelete}
              onEdit={() => onEdit(row)}
              onDelete={() => onDelete(row)}
            />
          ))}
        </ul>
      )}
      {canEdit && !sim.removed && (
        <div className="mt-3">
          <Button kind="secondary" size="sm" onClick={onAdd}>
            <Plus size={14} aria-hidden="true" />
            Add AI hours
          </Button>
        </div>
      )}
    </Card>
  );
};

const PhoneDetail = ({ deviceId }: { readonly deviceId: string }) => {
  const { data: phone, isLoading, isError, error, refetch } = useDeviceQuery(deviceId);
  const canSignOut = useCan('devices', 'write');
  const canEdit = useCan('forwarding_schedules', 'write');
  const canDelete = useCan('forwarding_schedules', 'delete');
  const [editing, setEditing] = useState<Editing>();
  const [deleting, setDeleting] = useState<AiHoursView>();

  if (isError) {
    return (
      <Retry
        message={errorMessage(error, 'The phone could not be loaded.')}
        onRetry={() => void refetch()}
      />
    );
  }
  if (isLoading || phone === undefined) {
    return <ListSkeleton label="Loading the phone" rows={3} />;
  }

  // A SIM that has left the phone stays listed while it still has hours, so they are not lost
  // from view, and is otherwise only clutter.
  const sims = phone.sims.filter(
    (sim) => !sim.removed || phone.aiHours.some((row) => row.simId === sim.id),
  );
  const usableSims = phone.sims.filter((sim) => !sim.removed);

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardHeader
          as="h2"
          title={phone.label}
          description={phoneModel(phone) ?? undefined}
          aside={canSignOut && phone.signedIn ? <SignOutButton phone={phone} /> : undefined}
        />
        {!phone.signedIn && (
          <div className="mb-3">
            <Alert kind="info">
              This phone is signed out, so it rings for every call. Its AI hours work again once the
              clinic owner signs in on it.
            </Alert>
          </div>
        )}
        <MetricRow label="Status" value={<SignedInBadge phone={phone} />} />
        {phone.signedIn && phone.signedInBy !== null && phone.signedInAt !== null && (
          <MetricRow
            label="Signed in by"
            value={`${phone.signedInBy}, ${formatDateTime(phone.signedInAt, phone.timezone)}`}
          />
        )}
        <MetricRow
          label="Last seen"
          value={
            phone.lastSeenAt === null ? 'Not yet' : formatDateTime(phone.lastSeenAt, phone.timezone)
          }
        />
        <MetricRow
          label="Software"
          value={
            [
              phone.androidVersion === null ? null : `Android ${phone.androidVersion}`,
              phone.appVersion === null ? null : `CallFlow ${phone.appVersion}`,
            ]
              .filter((part) => part !== null)
              .join(' · ') || 'Not reported'
          }
        />
      </Card>

      {sims.length === 0 ? (
        <Card>
          <EmptyState
            title="No SIM reported"
            body="The phone has not reported a SIM yet. Open CallFlow on the phone and allow it to read the SIM cards."
          />
        </Card>
      ) : (
        sims.map((sim) => (
          <SimCard
            key={sim.id}
            phone={phone}
            sim={sim}
            canEdit={canEdit}
            canDelete={canDelete}
            onAdd={() => setEditing({ kind: 'add', simId: sim.id })}
            onEdit={(aiHours) => setEditing({ kind: 'edit', aiHours })}
            onDelete={setDeleting}
          />
        ))
      )}

      {editing !== undefined && (
        <AiHoursDialog
          deviceId={phone.id}
          timeZone={phone.timezone}
          sims={usableSims}
          simId={editing.kind === 'add' ? editing.simId : editing.aiHours.simId}
          aiHours={editing.kind === 'edit' ? editing.aiHours : undefined}
          onClose={() => setEditing(undefined)}
        />
      )}
      {deleting !== undefined && (
        <DeleteAiHours
          deviceId={phone.id}
          aiHours={deleting}
          onClose={() => setDeleting(undefined)}
        />
      )}
    </div>
  );
};

export const PhonesPage = () => {
  const { data, isLoading, isError, error, refetch } = useDevicesQuery({});
  const [params, setParams] = useSearchParams();

  if (isError) {
    return (
      <Retry
        message={errorMessage(error, 'The phones could not be loaded.')}
        onRetry={() => void refetch()}
      />
    );
  }
  if (isLoading || data === undefined) {
    return <PageSkeleton label="Loading the phones" cards={2} />;
  }
  if (data.items.length === 0) {
    return (
      <Card>
        <EmptyState
          title="No phone signed in yet"
          body="Install CallFlow from Mobile App on the clinic's Android phone, then sign in on it with the clinic owner's email and password. It appears here once it has signed in."
        />
      </Card>
    );
  }

  const requested = params.get('phone');
  const selectedId = data.items.find((phone) => phone.id === requested)?.id ?? data.items[0]?.id;

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <Card>
        <CardHeader
          title="Phones"
          description="Every phone signed in to CallFlow."
          aside={<Smartphone size={16} aria-hidden="true" className="text-muted" />}
        />
        <PhoneList
          phones={data.items}
          selectedId={selectedId}
          onSelect={(id) => setParams({ phone: id }, { replace: true })}
        />
        {data.nextCursor !== null && (
          <p className="m-0 mt-3 text-muted text-xs">
            Showing the {String(data.items.length)} most recently added phones.
          </p>
        )}
      </Card>
      {selectedId !== undefined && <PhoneDetail key={selectedId} deviceId={selectedId} />}
    </div>
  );
};
