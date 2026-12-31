import type { TeamMemberView } from '@clinicai/api-client';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useToast } from '../../components/ui/Toast';
import { useDeleteTeamMemberMutation } from '../../lib/teamApi';
import { toProblemDetails } from '../clinics/useClinics';

/** Asks, then deletes for good a person whose access was already removed. */
export const DeletePerson = ({
  member: { userId, fullName, email },
  onDeleted,
  onClose,
}: {
  readonly member: TeamMemberView;
  readonly onDeleted?: () => void;
  readonly onClose: () => void;
}) => {
  const [remove, removing] = useDeleteTeamMemberMutation();
  const toast = useToast();

  const confirm = async (): Promise<void> => {
    try {
      await remove(userId).unwrap();
      toast.success(`${fullName} was deleted.`);
      onDeleted?.();
    } catch (caught) {
      toast.error(toProblemDetails(caught)?.detail ?? 'Nobody was deleted.');
    } finally {
      onClose();
    }
  };

  return (
    <ConfirmDialog
      title={`Delete ${fullName} for good?`}
      confirmLabel="Delete for good"
      busy={removing.isLoading}
      onConfirm={() => void confirm()}
      onCancel={onClose}
    >
      <p className="m-0">
        This cannot be undone. {email} can be added again later, as a new person.
      </p>
      <p className="m-0">
        What they did stays in the activity log, but no longer shows their name.
      </p>
    </ConfirmDialog>
  );
};
