/**
 * The changes the admin console's Activity lists: what the platform team did to a clinic.
 *
 * A LIST, NOT A FILTER ON THE NAME, because the audit trail also holds every read, every use of
 * platform scope and every job, and those bury the changes a person is looking for. Each entry is
 * an action the API records, and the console words every one of them, so an action added here
 * without its words does not compile there.
 */
export const ACTIVITY_ACTIONS = [
  'organisation.created',
  'organisation.updated',
  'clinic_user.created',
  'clinic_settings.profile.updated',
  'clinic_settings.hours.replaced',
  'clinic_settings.booking_policy.updated',
  'clinic_settings.agent_profile.updated',
  'clinic_settings.telephony.updated',
  'clinic_settings.faqs.replaced',
  'service.created',
  'service.updated',
  'doctor.created',
  'doctor.updated',
  'doctor.hours.replaced',
  'phone_voice_mapping.updated',
  'weekly_report.settings.updated',
  'platform_user.created',
  'platform_user.updated',
  'platform_user.password_reset',
  'platform_user.deleted',
] as const;

export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];
