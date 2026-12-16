import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Clock, Download, LogOut, Smartphone } from 'lucide-react';
import type { DeviceDetail, DeviceSim, DeviceSummary } from '@clinicai/api-client';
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
import { byWeekOrder } from '../ai-hours/AiHoursRow';
import { CALL_ROUTING_WORDS } from '../ai-hours/CallRoutingCard';
import { useAiHoursQuery } from '../ai-hours/api';
import { SimAiHours } from './SimAiHours';
import { PhonePicker } from './PhonePicker';
import { SimCard, phoneTitle } from './SimCard';
import { phoneModel } from './phoneDetails';
import { useDeviceQuery, useDevicesQuery, useSignOutDeviceMutation } from './api';
import { useLive } from '../../lib/live';

/**
 * The clinic's CallFlow phones (D-034), the second tab of the Mobile App page.
 *
 * Every phone the owner has signed in to the app is listed, with no limit. Choosing one shows
 * who it is and its SIMs side by side, each with the AI hours it follows (D-042). Hours are
 * added, edited and deleted only on the AI hours tab. Here a window can only be removed from
 * one SIM, and put back, which leaves it on that tab and on the phone's other SIMs. How the
 * phone routes calls is set on the AI hours tab too (D-043), and noted here when it means the
 * hours are not used.
 */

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
            clinic owner signs in on it again. It follows the clinic's AI hours again after that.
          </p>
        </Overlay>
      )}
    </>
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
        This phone is signed out, so it rings for every call. It follows the clinic's AI hours again
        once the clinic owner signs in on it.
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

/**
 * Above the SIMs: how the phone routes calls when that makes its AI hours unused, and the way
 * to the AI hours tab, the one place hours are added, edited or deleted.
 */
const HoursBar = ({
  phone,
  hasHours,
  onOpenHours,
}: {
  readonly phone: DeviceDetail;
  readonly hasHours: boolean;
  readonly onOpenHours: (() => void) | undefined;
}) => (
  <div className="flex flex-col gap-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2">
        <Clock size={16} aria-hidden="true" className="shrink-0 text-accent" />
        <h4 className="m-0 font-semibold text-default text-sm">SIMs and their AI hours</h4>
      </div>
      {onOpenHours !== undefined && (
        <Button kind="secondary" size="sm" onClick={onOpenHours}>
          {hasHours ? 'Change AI hours' : 'Set AI hours'}
        </Button>
      )}
    </div>
    {phone.callRouting !== 'AI_HOURS' && (
      <Alert kind="info">
        This phone is set to {CALL_ROUTING_WORDS[phone.callRouting].label}, so it does not use its
        AI hours until it is set to Follow AI hours on the AI hours tab.
      </Alert>
    )}
  </div>
);

const PhoneDetail = ({
  deviceId,
  onOpenHours,
}: {
  readonly deviceId: string;
  readonly onOpenHours: (() => void) | undefined;
}) => {
  const live = useLive();
  const { data: phone, isLoading, isError, error, refetch } = useDeviceQuery(deviceId, live);
  const hours = useAiHoursQuery(undefined, live);
  const canSignOut = useCan('devices', 'write');
  const canEditHours = useCan('forwarding_schedules', 'write');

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

  // A SIM that has left the phone follows nothing until it is put back, so it is not shown.
  const sims = phone.sims.filter((sim) => !sim.removed);
  // The windows that reach this phone: those for every phone and those naming it.
  const rows = byWeekOrder(
    (hours.data?.items ?? []).filter(
      (row) => row.allPhones || row.phones.some((chosen) => chosen.id === phone.id),
    ),
  );

  const simHours = (sim: DeviceSim) => {
    if (hours.isError) {
      return <p className="m-0 text-muted text-sm">The AI hours could not be loaded.</p>;
    }
    if (hours.data === undefined) {
      return <ListSkeleton label="Loading the AI hours" rows={1} />;
    }
    return (
      <SimAiHours sim={sim} rows={rows} timeZone={hours.data.timezone} canEdit={canEditHours} />
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <PhoneHeader phone={phone} canSignOut={canSignOut} />
      <HoursBar phone={phone} hasHours={rows.length > 0} onOpenHours={onOpenHours} />

      {sims.length === 0 ? (
        <EmptyState
          title="No SIM reported"
          body="The phone has not reported a SIM yet. Open the ClinicAI app on the phone and allow it to read the SIM cards."
        />
      ) : (
        <div
          className={cn('grid grid-cols-1 items-start gap-5', sims.length > 1 && 'xl:grid-cols-2')}
        >
          {sims.map((sim) => (
            <SimCard key={sim.id} sim={sim}>
              {simHours(sim)}
            </SimCard>
          ))}
        </div>
      )}
    </div>
  );
};

const PhonesBody = ({
  onInstall,
  onOpenHours,
}: {
  readonly onInstall: (() => void) | undefined;
  readonly onOpenHours: (() => void) | undefined;
}) => {
  const { data, isLoading, isError, error, refetch } = useDevicesQuery({}, useLive());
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
    selectedId === undefined ? null : (
      <PhoneDetail key={selectedId} deviceId={selectedId} onOpenHours={onOpenHours} />
    );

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
 * The Clinic phones tab of the Mobile App page: every signed-in phone, its SIMs and the AI
 * hours it follows. `onInstall` moves to the install tab, offered when no phone has signed in
 * yet, and `onOpenHours` to the AI hours tab, where the hours are changed.
 */
export const ClinicPhones = ({
  onInstall,
  onOpenHours,
}: {
  readonly onInstall?: () => void;
  readonly onOpenHours?: () => void;
}) => (
  // Named, not headed: the tab above already says "Clinic phones", and a second heading
  // saying it again only pushed the hours further down the screen.
  <section aria-label="Clinic phones" className="flex flex-col gap-4">
    <PhonesBody onInstall={onInstall} onOpenHours={onOpenHours} />
  </section>
);
