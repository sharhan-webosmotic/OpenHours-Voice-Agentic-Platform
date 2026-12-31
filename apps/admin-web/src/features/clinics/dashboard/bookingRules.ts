import type { BookingPolicyInput } from '@clinicai/shared';

/** The booking preferences of a clinic nobody has asked yet. */
export const NOT_SET: BookingPolicyInput = {
  slotGranularityMinutes: null,
  minimumNoticeMinutes: null,
  maximumAdvanceDays: null,
  cancellationWindowHours: null,
  acceptsNewPatients: null,
  defaultBufferMinutes: null,
  maxPerSlot: null,
  noShowPolicy: null,
};
