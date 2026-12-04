import type { DoctorView, ServiceView } from '@clinicai/api-client';

export const bookableServicesFor = (services: readonly ServiceView[], doctor?: DoctorView) => {
  const assigned = doctor?.serviceIds;
  return services.filter(
    (service) =>
      service.active && service.bookable && (assigned == null || assigned.includes(service.id)),
  );
};
