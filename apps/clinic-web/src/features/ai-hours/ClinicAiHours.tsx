import { useState } from 'react';
import { Clock, Pencil, Plus, Trash2 } from 'lucide-react';
import type { AiHoursView } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Overlay } from '../../components/ui/Overlay';
import { ListSkeleton } from '../../components/ui/Skeleton';
import { useToast } from '../../components/ui/Toast';
import { errorMessage } from '../../lib/problem';
import { useCan } from '../../lib/useCan';
import { ListPager, usePage } from '../phones/ListPager';
import { useDevicesQuery } from '../phones/api';
import { AiHoursDialog } from './AiHoursDialog';
import { AiHoursRow, aiHoursTitle, byWeekOrder, describePhones } from './AiHoursRow';
import { CallRoutingCard } from './CallRoutingCard';
import { useAiHoursQuery, useDeleteAiHoursMutation } from './api';
import { useLive } from '../../lib/live';

/**
 * The AI hours tab of the Mobile App page (D-042): the clinic's AI hours, each for every phone
 * (including one signed in later) or for the phones chosen, and followed by every SIM of each
 * phone it reaches. They are set here and only here, and the phones read them. Above them, the
 * owner chooses how each phone routes calls (D-043): ring at reception, follow these hours, or
 * always the AI, which the phone also only reads.
 */

type Editing = { readonly kind: 'add' } | { readonly kind: 'edit'; readonly aiHours: AiHoursView };

/** Windows per page: a normal week fits on one, and a long list pages instead of scrolling. */
const PAGE_SIZE = 6;

const DeleteAiHours = ({
  aiHours,
  onClose,
}: {
  readonly aiHours: AiHoursView;
  readonly onClose: () => void;
}) => {
  const [remove, removing] = useDeleteAiHoursMutation();
  const toast = useToast();

  const confirm = async () => {
    try {
      await remove({ aiHoursId: aiHours.id, version: aiHours.version }).unwrap();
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
        {aiHoursTitle(aiHours)} is removed from{' '}
        {aiHours.allPhones ? 'every clinic phone' : describePhones(aiHours)}. Calls in those hours
        stop going to the AI receptionist.
      </p>
    </Overlay>
  );
};

/** How many phones and SIMs follow the hours, so the owner sees what a change reaches. */
const FollowedBy = () => {
  const { data } = useDevicesQuery({}, useLive());
  if (data === undefined) {
    return null;
  }
  const phones = data.items.filter((phone) => phone.signedIn);
  const sims = phones.reduce(
    (count, phone) => count + phone.sims.filter((sim) => !sim.removed).length,
    0,
  );
  const plural = (count: number, word: string) =>
    `${String(count)} ${word}${count === 1 ? '' : 's'}`;
  return (
    <span className="inline-flex items-center rounded-full bg-accent-surface px-3 py-1 font-semibold text-accent text-xs">
      {phones.length === 0
        ? 'No phone signed in yet'
        : `Followed by ${plural(phones.length, 'signed-in phone')}, ${plural(sims, 'SIM')}`}
    </span>
  );
};

export const ClinicAiHours = () => {
  const { data, isLoading, isError, error, refetch } = useAiHoursQuery(undefined, useLive());
  const canEdit = useCan('forwarding_schedules', 'write');
  const canDelete = useCan('forwarding_schedules', 'delete');
  const [editing, setEditing] = useState<Editing>();
  const [deleting, setDeleting] = useState<AiHoursView>();
  const rows = byWeekOrder(data?.items ?? []);
  const { page, pageCount, setPage, first, shown } = usePage(rows, PAGE_SIZE);

  const addButton = canEdit && (
    <Button onClick={() => setEditing({ kind: 'add' })}>
      <Plus size={16} aria-hidden="true" />
      Add AI hours
    </Button>
  );

  const body = () => {
    if (isError) {
      return (
        <div className="flex flex-col items-start gap-3">
          <Alert kind="danger">{errorMessage(error, 'The AI hours could not be loaded.')}</Alert>
          <Button kind="secondary" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      );
    }
    if (isLoading || data === undefined) {
      return <ListSkeleton label="Loading the AI hours" rows={3} />;
    }
    if (rows.length === 0) {
      return (
        <EmptyState
          title="No AI hours yet"
          body="Until you add some, a phone set to follow your hours rings at reception for every call."
          action={addButton === false ? undefined : addButton}
        />
      );
    }
    return (
      <div className="flex flex-col gap-3">
        <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="AI hours">
          {shown.map((row) => (
            <AiHoursRow
              key={row.id}
              aiHours={row}
              timeZone={data.timezone}
              actions={
                canEdit || canDelete ? (
                  <>
                    {canEdit && (
                      <Button
                        kind="ghost"
                        size="sm"
                        aria-label={`Edit ${aiHoursTitle(row)}`}
                        title="Edit"
                        onClick={() => setEditing({ kind: 'edit', aiHours: row })}
                      >
                        <Pencil size={14} aria-hidden="true" />
                      </Button>
                    )}
                    {canDelete && (
                      <Button
                        kind="ghost"
                        size="sm"
                        aria-label={`Delete ${aiHoursTitle(row)}`}
                        title="Delete"
                        onClick={() => setDeleting(row)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </Button>
                    )}
                  </>
                ) : undefined
              }
            />
          ))}
        </ul>
        <ListPager
          label="AI hours"
          first={first}
          shownCount={shown.length}
          total={rows.length}
          page={page}
          pageCount={pageCount}
          onPage={setPage}
        />
      </div>
    );
  };

  return (
    // Named, not headed again: the tab above already says "AI hours".
    // Side by side from a laptop width up: the phones' routing is a narrow list, and the hours
    // need the wider column for their days, times and phones.
    <section
      aria-label="AI hours"
      className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
    >
      <CallRoutingCard />
      <Card className="flex flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <span
              aria-hidden="true"
              className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-surface text-accent"
            >
              <Clock size={20} />
            </span>
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="m-0 max-w-prose text-default text-sm">
                When the AI receptionist answers. Hours for all phones reach every clinic phone,
                including phones signed in later, and other hours reach only the phones chosen. The
                phones only read them, so change them here.
              </p>
              <FollowedBy />
            </div>
          </div>
          {rows.length > 0 && addButton}
        </div>
        {body()}
      </Card>

      {editing !== undefined && data !== undefined && (
        <AiHoursDialog
          timeZone={data.timezone}
          aiHours={editing.kind === 'edit' ? editing.aiHours : undefined}
          onClose={() => setEditing(undefined)}
        />
      )}
      {deleting !== undefined && (
        <DeleteAiHours aiHours={deleting} onClose={() => setDeleting(undefined)} />
      )}
    </section>
  );
};
