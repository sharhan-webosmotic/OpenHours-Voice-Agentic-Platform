import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Download, LogOut, Smartphone } from 'lucide-react';
import type { AiHoursView, DeviceDetail, DeviceSummary } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Overlay } from '../../components/ui/Overlay';
import { ListSkeleton, PageSkeleton } from '../../components/ui/Skeleton';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { useToast } from '../../components/ui/Toast';
import { formatDateTime } from '../../lib/clinicTime';
import { errorMessage } from '../../lib/problem';
import { useCan } from '../../lib/useCan';
import { AiHoursDialog } from './AiHoursDialog';
import { PhonePicker } from './PhonePicker';
import { SimCard, phoneTitle } from './SimCard';
import { describeDays, describeWindow, phoneModel } from './aiHours';
import {
  useDeleteAiHoursMutation,
  useDeviceQuery,
  useDevicesQuery,
  useSignOutDeviceMutation,
} from './api';

/**
 * The clinic's CallFlow phones (D-034), the second tab of the Mobile App page.
 *
 * Every phone the owner has signed in to the app is listed, with no limit. Choosing one shows
 * its SIMs side by side and, on each SIM, the AI hours: the times that SIM's calls go to the AI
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
          title={`Sign out ${phoneTitle(phone)}?`}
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

const Fact = ({ label, value }: { readonly label: string; readonly value: string }) => (
  <div className="flex min-w-0 flex-col gap-0.5">
    <dt className="font-semibold text-[0.6875rem] text-subtle uppercase tracking-wide">{label}</dt>
    <dd className="m-0 truncate text-default text-sm">{value}</dd>
  </div>
);

/** Who the phone is and whether it is working: the header above its SIMs. */
const PhoneHeader = ({
  phone,
  canSignOut,
}: {
  readonly phone: DeviceDetail;
  readonly canSignOut: boolean;
}) => (
  <Card className="flex flex-col gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-surface text-accent"
        >
          <Smartphone size={20} />
        </span>
        <div className="flex min-w-0 flex-col">
          <h3 className="m-0 truncate font-bold text-default text-lg">{phoneTitle(phone)}</h3>
          <span className="truncate text-muted text-xs">
            {phoneModel(phone) ?? 'Model not reported'}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <SignedInBadge phone={phone} />
        {canSignOut && phone.signedIn && <SignOutButton phone={phone} />}
      </div>
    </div>
    {!phone.signedIn && (
      <Alert kind="info">
        This phone is signed out, so it rings for every call. Its AI hours work again once the
        clinic owner signs in on it.
      </Alert>
    )}
    <dl className="m-0 grid grid-cols-1 gap-4 border-border border-t pt-4 sm:grid-cols-3">
      <Fact
        label="Signed in by"
        value={
          phone.signedIn && phone.signedInBy !== null && phone.signedInAt !== null
            ? `${phone.signedInBy}, ${formatDateTime(phone.signedInAt, phone.timezone)}`
            : 'Nobody'
        }
      />
      <Fact
        label="Last seen"
        value={
          phone.lastSeenAt === null ? 'Not yet' : formatDateTime(phone.lastSeenAt, phone.timezone)
        }
      />
      <Fact
        label="Software"
        value={
          [
            phone.androidVersion === null ? null : `Android ${phone.androidVersion}`,
            // The app's name only: its version number means nothing to the clinic (2026-12-16).
            phone.appVersion === null ? null : 'ClinicAI',
          ]
            .filter((part) => part !== null)
            .join(' · ') || 'Not reported'
        }
      />
    </dl>
  </Card>
);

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
      <PhoneHeader phone={phone} canSignOut={canSignOut} />

      {sims.length === 0 ? (
        <EmptyState
          title="No SIM reported"
          body="The phone has not reported a SIM yet. Open the ClinicAI app on the phone and allow it to read the SIM cards."
        />
      ) : (
        <div
          className={cn('grid grid-cols-1 items-start gap-5', sims.length > 1 && '2xl:grid-cols-2')}
        >
          {sims.map((sim) => (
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
          ))}
        </div>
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

const PhonesBody = ({ onInstall }: { readonly onInstall: (() => void) | undefined }) => {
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
      <EmptyState
        title="No phone signed in yet"
        body="Install the ClinicAI app on the clinic's Android phone, then sign in on it with the clinic owner's email and password. It appears here once it has signed in."
        action={
          onInstall === undefined ? undefined : (
            <Button onClick={onInstall}>
              <Download size={16} aria-hidden="true" />
              Install the app
            </Button>
          )
        }
      />
    );
  }

  const requested = params.get('phone');
  // With nothing chosen, open on a phone that is working: a signed-out one rings for every
  // call, so its hours are the least likely reason the owner came here.
  const selectedId =
    data.items.find((phone) => phone.id === requested)?.id ??
    data.items.find((phone) => phone.signedIn)?.id ??
    data.items[0]?.id;
  const detail =
    selectedId === undefined ? null : <PhoneDetail key={selectedId} deviceId={selectedId} />;

  // One phone needs no list: its own header already says which it is.
  if (data.items.length === 1) {
    return detail;
  }

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[19rem_minmax(0,1fr)]">
      <PhonePicker
        phones={data.items}
        selectedId={selectedId}
        truncated={data.nextCursor !== null}
        onSelect={(id) => {
          // Kept beside the other parameters, the open tab among them.
          setParams(
            (current) => {
              const next = new URLSearchParams(current);
              next.set('phone', id);
              return next;
            },
            { replace: true },
          );
        }}
      />
      <div className="min-w-0">{detail}</div>
    </div>
  );
};

/**
 * The Clinic phones tab of the Mobile App page: every signed-in phone and its AI hours per
 * SIM. `onInstall` moves to the install tab, offered when no phone has signed in yet.
 */
export const ClinicPhones = ({ onInstall }: { readonly onInstall?: () => void }) => (
  // Named, not headed: the tab above already says "Clinic phones", and a second heading
  // saying it again only pushed the hours further down the screen.
  <section aria-label="Clinic phones" className="flex flex-col gap-4">
    <PhonesBody onInstall={onInstall} />
  </section>
);
