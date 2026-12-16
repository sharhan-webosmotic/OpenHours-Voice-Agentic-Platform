import type { DeviceSim, DeviceSummary } from '@clinicai/api-client';

/** The words the Clinic phones tab uses for a phone and its SIMs (D-034). */

/** What the phone is, from what it reported: "Xiaomi Redmi Note 12", or null if nothing. */
export const phoneModel = (phone: Pick<DeviceSummary, 'manufacturer' | 'model'>): string | null => {
  const parts = [phone.manufacturer, phone.model].filter(
    (part): part is string => part !== null && part !== '',
  );
  return parts.length === 0 ? null : parts.join(' ');
};

export const FORWARDING: Record<
  DeviceSim['forwardingStatus'],
  { readonly label: string; readonly kind: 'success' | 'warning' | 'danger' }
> = {
  VERIFIED: { label: 'Forwarding tested', kind: 'success' },
  SET_NOT_TESTED: { label: 'Forwarding not tested', kind: 'warning' },
  NOT_SET: { label: 'Forwarding not set up', kind: 'danger' },
};
