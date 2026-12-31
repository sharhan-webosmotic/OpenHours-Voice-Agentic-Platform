import { Badge } from '../../../components/ui/Table';

/**
 * A doctor's status as a chip (2026-12-04), so it reads at a glance wherever the doctor is
 * named, rather than only inside Clinic settings.
 */
export const DoctorStatusBadge = ({ active }: { readonly active: boolean }) => (
  <Badge kind={active ? 'success' : 'neutral'}>{active ? 'Active' : 'Inactive'}</Badge>
);
