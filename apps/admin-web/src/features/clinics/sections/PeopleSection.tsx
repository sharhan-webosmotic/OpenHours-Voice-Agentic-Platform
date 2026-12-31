import { useState } from 'react';
import type { ClinicUserView } from '@clinicai/api-client';
import { Button } from '../../../components/ui/Button';
import { LoadFailed } from '../../../components/ui/LoadFailed';
import { ListSkeleton } from '../../../components/ui/Skeleton';
import { Badge } from '../../../components/ui/Table';
import { TemporaryPassword } from '../../../components/ui/TemporaryPassword';
import { agoText } from '../../../lib/dates';
import { useCan } from '../../../lib/useCan';
import { SectionCard } from '../SectionCard';
import { errorMessage, useClinicUsersQuery } from '../useClinics';
import { AddDialog } from './AddDialog';
import { CLINIC_ROLE_NAMES } from './clinicRoles';
import { OwnerFields } from './OwnerFields';
import { useAddOwner } from './useAddOwner';

const Person = ({ person }: { readonly person: ClinicUserView }) => (
  <li className="flex flex-col gap-0.5 border-border-chrome border-b py-3.5 last:border-b-0">
    <span className="flex flex-wrap items-center gap-2 font-semibold text-default text-sm">
      {person.fullName}
      <Badge kind={person.role === 'CLINIC_OWNER' ? 'info' : 'neutral'}>
        {CLINIC_ROLE_NAMES[person.role]}
      </Badge>
      {!person.active && <Badge kind="danger">No access</Badge>}
      {person.active && person.lastSignInAt === null && (
        <Badge kind="warning">Not signed in yet</Badge>
      )}
    </span>
    <span className="break-all text-muted text-xs">{person.email}</span>
    {person.lastSignInAt !== null && (
      <span className="text-muted text-xs">Last signed in {agoText(person.lastSignInAt)}</span>
    )}
  </li>
);

/** Who signs in to this clinic's dashboard, and the way to add its owner. */
export const PeopleSection = ({
  clinicId,
  clinicName,
}: {
  readonly clinicId: string;
  readonly clinicName: string;
}) => {
  const { data, error, isError, refetch } = useClinicUsersQuery(clinicId);
  const [adding, setAdding] = useState(false);
  const owner = useAddOwner(clinicId);
  const canAdd = useCan('people', 'write');

  return (
    <SectionCard
      title="Owner and staff"
      source="records"
      description={`Who signs in to the ${clinicName} dashboard.`}
      canWrite={canAdd}
      aside={
        canAdd && (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Add an owner
          </Button>
        )
      }
    >
      {data === undefined && isError && (
        <LoadFailed
          message={errorMessage(error, 'The people could not be loaded.')}
          onRetry={() => {
            void refetch();
          }}
        />
      )}
      {data === undefined && !isError && <ListSkeleton label="Loading the people" rows={2} />}
      {data !== undefined && data.items.length === 0 && (
        <p className="m-0 rounded-xl bg-surface-muted p-4 text-muted text-sm">
          Nobody yet. Add the owner so the clinic can open its dashboard.
        </p>
      )}
      {data !== undefined && data.items.length > 0 && (
        <ul className="m-0 flex list-none flex-col p-0">
          {data.items.map((person) => (
            <Person key={person.userId} person={person} />
          ))}
        </ul>
      )}

      {adding && owner.created === undefined && (
        <AddDialog
          title="Add an owner"
          submitLabel="Create the sign-in"
          saving={owner.saving}
          error={owner.error}
          onSubmit={() => void owner.submit()}
          onClose={() => {
            setAdding(false);
          }}
        >
          <OwnerFields form={owner.form} />
        </AddDialog>
      )}
      {owner.created !== undefined && (
        <TemporaryPassword
          created={owner.created}
          onClose={() => {
            owner.forget();
            setAdding(false);
          }}
        />
      )}
    </SectionCard>
  );
};
