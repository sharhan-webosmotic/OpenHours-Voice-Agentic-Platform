import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { Button } from '../../../components/ui/Button';

/** Something already saved in this step, which can still be corrected. */
export const SavedLine = ({
  name,
  detail,
  onEdit,
  children,
}: {
  readonly name: string;
  readonly detail: string;
  readonly onEdit: () => void;
  readonly children?: ReactNode | undefined;
}) => (
  <li className="flex items-center gap-3 rounded-xl bg-surface-muted py-2.5 pr-2.5 pl-4">
    <Check size={16} strokeWidth={3} aria-hidden="true" className="shrink-0 text-success" />
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="break-words font-semibold text-default text-sm">{name}</span>
      <span className="text-muted text-xs">{detail}</span>
      {children}
    </div>
    <Button kind="secondary" size="sm" aria-label={`Edit ${name}`} onClick={onEdit}>
      Edit
    </Button>
  </li>
);
