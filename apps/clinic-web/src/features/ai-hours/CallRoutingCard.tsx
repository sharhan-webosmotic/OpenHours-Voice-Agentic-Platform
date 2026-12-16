import { useId } from 'react';
import { PhoneCall, Smartphone } from 'lucide-react';
import type { DeviceSummary } from '@clinicai/api-client';
import { CALL_ROUTINGS, type CallRouting } from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ListSkeleton } from '../../components/ui/Skeleton';
import { Badge } from '../../components/ui/Table';
import { useToast } from '../../components/ui/Toast';
import { cn } from '../../components/ui/cn';
import { errorMessage } from '../../lib/problem';
import { useCan } from '../../lib/useCan';
import { phoneTitle } from '../phones/SimCard';
import { ListPager, usePage } from '../phones/ListPager';
import { phoneModel } from '../phones/phoneDetails';
import { useDevicesQuery, useSetCallRoutingMutation } from '../phones/api';
import { useLive } from '../../lib/live';

/**
 * What each routing is called: `short` on the switch, where three must fit beside a phone's
 * name, `label` where there is room, and `body` for what it does.
 */
export const CALL_ROUTING_WORDS: Record<
  CallRouting,
  { readonly short: string; readonly label: string; readonly body: string }
> = {
  RECEPTION: {
    short: 'Reception',
    label: 'Ring at reception',
    body: 'Every call rings at reception.',
  },
  AI_HOURS: {
    short: 'AI hours',
    label: 'Follow AI hours',
    body: 'The AI answers in its AI hours, and reception the rest of the time.',
  },
  ALWAYS_AI: {
    short: 'Always AI',
    label: 'Always AI',
    body: 'Every call goes to the AI receptionist.',
  },
};

/** Phones per page: the card sits beside the AI hours, so it stays about as tall. */
const PAGE_SIZE = 6;

/** The three routings as one joined switch of radios, saved the moment one is chosen. */
const RoutingChoice = ({
  phone,
  canEdit,
}: {
  readonly phone: DeviceSummary;
  readonly canEdit: boolean;
}) => {
  const name = useId();
  const [setRouting, saving] = useSetCallRoutingMutation();
  const toast = useToast();
  const title = phoneTitle(phone);

  const choose = async (callRouting: CallRouting) => {
    try {
      await setRouting({ deviceId: phone.id, callRouting }).unwrap();
      toast.success(`${title}: ${CALL_ROUTING_WORDS[callRouting].label}`);
    } catch (error) {
      toast.error(errorMessage(error, 'The call routing could not be changed.'));
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={`How ${title} answers calls`}
      aria-busy={saving.isLoading}
      className="inline-flex shrink-0 rounded-full border border-border bg-surface-muted p-0.5"
    >
      {CALL_ROUTINGS.map((routing) => {
        const checked = phone.callRouting === routing;
        return (
          <label
            key={routing}
            title={CALL_ROUTING_WORDS[routing].body}
            className={cn(
              'inline-flex min-h-10 items-center whitespace-nowrap rounded-full px-3 font-semibold text-xs transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent md:min-h-8',
              checked ? 'bg-accent text-inverse shadow-control' : 'text-muted',
              canEdit && !saving.isLoading
                ? cn('cursor-pointer', !checked && 'hover:text-default')
                : 'cursor-not-allowed opacity-70',
            )}
          >
            <input
              type="radio"
              name={name}
              value={routing}
              checked={checked}
              disabled={!canEdit || saving.isLoading}
              onChange={() => void choose(routing)}
              className="sr-only"
            />
            {CALL_ROUTING_WORDS[routing].short}
          </label>
        );
      })}
    </div>
  );
};

/**
 * How each clinic phone answers calls (D-043): ring at reception, follow the AI hours, or
 * always the AI. Set here for each phone, and read and followed by the phone, which cannot
 * change it. Signed-out phones are listed too, and follow their setting once signed in again.
 */
export const CallRoutingCard = () => {
  const { data, isLoading, isError, error, refetch } = useDevicesQuery({}, useLive());
  const canEdit = useCan('devices', 'write');
  const headingId = useId();
  // Signed in first, as the Clinic phones tab lists them.
  const phones = [...(data?.items ?? [])].sort((a, b) => Number(b.signedIn) - Number(a.signedIn));
  const { page, pageCount, setPage, first, shown } = usePage(phones, PAGE_SIZE);

  const body = () => {
    if (isError) {
      return (
        <div className="flex flex-col items-start gap-3">
          <Alert kind="danger">{errorMessage(error, 'The phones could not be loaded.')}</Alert>
          <Button kind="secondary" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      );
    }
    if (isLoading || data === undefined) {
      return <ListSkeleton label="Loading the phones" rows={2} />;
    }
    if (phones.length === 0) {
      return (
        <p className="m-0 text-muted text-sm">
          No phone has signed in yet. Each phone follows the AI hours until you choose otherwise
          here.
        </p>
      );
    }
    return (
      <div className="flex flex-col gap-3">
        <ul
          aria-label="Phones"
          className="m-0 flex list-none flex-col divide-y divide-border rounded-xl border border-border p-0"
        >
          {shown.map((phone) => (
            <li
              key={phone.id}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5"
            >
              <span className="flex min-w-0 flex-1 basis-40 items-center gap-2.5">
                <Smartphone size={15} aria-hidden="true" className="shrink-0 text-muted" />
                <span className="flex min-w-0 flex-col">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-semibold text-default text-sm">
                      {phoneTitle(phone)}
                    </span>
                    {!phone.signedIn && <Badge kind="neutral">Signed out</Badge>}
                  </span>
                  <span className="truncate text-muted text-xs">
                    {phoneModel(phone) ?? 'Model not reported'}
                  </span>
                </span>
              </span>
              <RoutingChoice phone={phone} canEdit={canEdit} />
            </li>
          ))}
        </ul>
        <ListPager
          label="phones"
          first={first}
          shownCount={shown.length}
          total={phones.length}
          page={page}
          pageCount={pageCount}
          onPage={setPage}
        />
      </div>
    );
  };

  return (
    <Card className="flex flex-col gap-4">
      <section aria-labelledby={headingId} className="flex flex-col gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-surface text-accent"
          >
            <PhoneCall size={17} />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <h2 id={headingId} className="m-0 font-semibold text-default text-sm">
              How each phone answers
            </h2>
            <p className="m-0 text-muted text-xs">
              <strong className="font-semibold text-default">Reception</strong> rings every call.{' '}
              <strong className="font-semibold text-default">AI hours</strong> sends calls to the AI
              only in the AI hours.{' '}
              <strong className="font-semibold text-default">Always AI</strong> sends every call to
              the AI. The phones follow this and cannot change it.
            </p>
          </div>
        </div>
        {body()}
      </section>
    </Card>
  );
};
