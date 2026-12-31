import type { UserRole } from '@clinicai/shared';

/** What each role is called on the clinic's own dashboard. The platform's two never appear here. */
export const CLINIC_ROLE_NAMES: Readonly<Record<UserRole, string>> = {
  SUPER_ADMIN: 'Super admin',
  INTERNAL_ADMIN: 'Internal admin',
  CLINIC_OWNER: 'Owner',
  CLINIC_MANAGER: 'Manager',
  DOCTOR: 'Doctor',
  STAFF: 'Front desk',
};
