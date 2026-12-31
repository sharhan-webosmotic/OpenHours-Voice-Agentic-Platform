import type { ActivityAction } from '@clinicai/shared';

/** What each recorded change is called on screen. A new action does not compile without words. */
export const ACTIVITY_WORDS: Readonly<Record<ActivityAction, string>> = {
  'organisation.created': 'Added the clinic',
  'organisation.updated': 'Changed the name, time zone or status',
  'clinic_user.created': 'Added the owner’s sign-in',
  'clinic_settings.profile.updated': 'Changed the clinic profile',
  'clinic_settings.hours.replaced': 'Changed the opening hours',
  'clinic_settings.booking_policy.updated': 'Changed the booking preferences',
  'clinic_settings.agent_profile.updated': 'Changed the greeting and tone',
  'clinic_settings.telephony.updated': 'Changed the recording consent',
  'clinic_settings.faqs.replaced': 'Changed the common answers',
  'service.created': 'Added a service',
  'service.updated': 'Changed a service',
  'doctor.created': 'Added a doctor',
  'doctor.updated': 'Changed a doctor',
  'doctor.hours.replaced': 'Changed a doctor’s working week',
  'phone_voice_mapping.updated': 'Changed the AI agent’s connection',
  'weekly_report.settings.updated': 'Changed the weekly report',
  'platform_user.created': 'Added a person to the team',
  'platform_user.updated': 'Changed a person’s access',
  'platform_user.password_reset': 'Gave a person a new password',
  'platform_user.deleted': 'Deleted a person from the team',
};
