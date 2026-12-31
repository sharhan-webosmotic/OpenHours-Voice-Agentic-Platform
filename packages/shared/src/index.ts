/**
 * Shared contracts used by the API and both web apps: zod schemas, enums and the
 * permission matrix. Named exports only.
 *
 * The permission matrix lives in `permissions.ts` and is imported by the API and by both
 * consoles, which is the one copy root CLAUDE.md rule 3 allows. The clinic configuration
 * contract lives in `clinic.ts` for the same reason: the API's routes, the admin console's
 * forms and the prompt renderer must agree on what a valid opening hour is.
 */

/** Semantic version of the shared contract package, for diagnostics endpoints. */
export const SHARED_CONTRACT_VERSION = '0.1.0';

export { CSRF_HEADER_NAME } from './session.js';

export {
  ACTIONS,
  LOGIN_AUDIENCES,
  PERMISSIONS,
  PLATFORM_ROLES,
  RESOURCES,
  ROLES,
  SCOPES,
  USER_ROLES,
  isPermitted,
  isPlatformRole,
  isRole,
  isUserRole,
  permissionScope,
  roleBelongsInAudience,
  type Action,
  type Grant,
  type LoginAudience,
  type Matrix,
  type Resource,
  type Role,
  type Scope,
  type UserRole,
} from './permissions.js';

export {
  DEFAULT_COUNTRY_CODE,
  isE164,
  normalisePhone,
  toE164,
  type PhoneNormalisation,
  type PhoneProblem,
} from './phone.js';

export { SUGGESTED_TIME_ZONES, isIanaTimeZone } from './timezone.js';

export {
  AI_HOURS_ALL_DAYS,
  AI_HOURS_DAY_BITS,
  AI_HOURS_NAME_MAX,
  AI_HOURS_SOURCES,
  CALL_ROUTINGS,
  SIM_FORWARDING_STATUSES,
  SIM_SLOT_MAX,
  aiHoursChangesSchema,
  aiHoursFieldsSchema,
  aiHoursActiveAt,
  aiHoursOverlap,
  isValidAiHoursWindow,
  type AiHoursChanges,
  type AiHoursFields,
  type AiHoursSource,
  type AiHoursWindow,
  type CallRouting,
  type SimForwardingStatus,
} from './ai-hours.js';

export {
  ADULT_AGE_YEARS,
  GUARDIAN_NAME_MAX,
  GUARDIAN_RELATIONSHIP_MAX,
  PATIENT_PLACE_MAX,
  PATIENT_SEXES,
  PATIENT_SORTS,
  isMinorOn,
  needsGuardian,
  patientSchema,
  updatePatientSchema,
  type PatientInput,
  type PatientSex,
  type PatientSort,
  type UpdatePatientInput,
} from './patient.js';

export {
  PAYMENT_MODES,
  PRESCRIPTION_FILE_MAX_BYTES,
  PRESCRIPTION_FILE_TYPES,
  VISIT_CHARGE_MAX_MINOR,
  VISIT_CHARGE_REASON_MAX,
  VISIT_CHARGES_MAX,
  completeVisitSchema,
  followUpInputSchema,
  visitChargeInputSchema,
  visitChargesSchema,
  type CompleteVisitInput,
  type FollowUpInput,
  type PaymentMode,
  type PrescriptionFileType,
  type VisitChargeInput,
  type VisitChargesInput,
} from './visit.js';

export {
  PATIENT_REPORT_FILE_MAX_BYTES,
  PATIENT_REPORT_FILE_TYPES,
  PATIENT_REPORTS_PER_SELECTION,
} from './patient-report.js';

export {
  groupReportSummary,
  REPORT_BOOKED_BY,
  REPORT_KPI_CARDS,
  REPORT_KPI_OTHER_HEADING,
  REPORT_MAX_RANGE_DAYS,
  REPORT_MAX_ROWS,
  REPORT_TYPES,
  reportQuerySchema,
  reportRangeSchema,
  type ReportBookedBy,
  type ReportKpiCard,
  type ReportKpiFigure,
  type ReportKpiTone,
  type ReportQuery,
  type ReportRange,
  type ReportType,
} from './report.js';

export {
  PATIENT_IMPORT_COLUMNS,
  PATIENT_IMPORT_CONTENT_TYPE,
  PATIENT_IMPORT_MAX_BYTES,
  PATIENT_IMPORT_MAX_ROWS,
  type PatientImportField,
} from './patient-import.js';

export {
  AGENDA_RANGES,
  APPOINTMENT_SOURCES,
  APPOINTMENT_STATUSES,
  APPOINTMENT_TRANSITIONS,
  SLOT_HOLDING_STATUSES,
  agendaQuerySchema,
  availabilityQuerySchema,
  canTransition,
  cancelAppointmentSchema,
  changeAppointmentStatusSchema,
  APPOINTMENT_NOTES_MAX,
  OTHER_REPORTS_MAX,
  bookingAnswersSchema,
  createAppointmentSchema,
  holdsSlot,
  CONFIRMED_MOVE_DAYS,
  confirmedMoveWindow,
  withinConfirmedMoveWindow,
  type ConfirmedMoveWindow,
  editAppointmentSchema,
  correctAppointmentSchema,
  CORRECTION_REASON_MAX,
  rescheduleAppointmentSchema,
  type AgendaQuery,
  type AgendaRange,
  type AppointmentSource,
  type AppointmentStatus,
  type AvailabilityQuery,
  type BookingAnswers,
  type CancelAppointmentInput,
  type ChangeAppointmentStatusInput,
  type CreateAppointmentInput,
  type EditAppointmentInput,
  type CorrectAppointmentInput,
  type RescheduleAppointmentInput,
} from './appointment.js';

export {
  addDays,
  clinicDayOf,
  daysBetween,
  endOfClinicDay,
  formatMinuteOfDay,
  isClinicDay,
  startOfClinicDay,
  weekdayOf,
  zonedParts,
  zonedTimeToUtc,
  type ClinicDay,
  type ZonedParts,
} from './clinic-time.js';

export {
  AGENT_TONES,
  MAX_PER_SLOT_SUPPORTED,
  MINUTES_IN_DAY,
  ORGANISATION_STATUSES,
  RECORDING_CONSENT_MODES,
  SUGGESTED_AGENT_LANGUAGES,
  VISIT_RULES,
  WEEKDAYS,
  agentProfileSchema,
  bookingPolicySchema,
  clinicFaqsSchema,
  clinicHoursSchema,
  clinicProfileSchema,
  createOrganisationSchema,
  dayHoursSchema,
  doctorSchema,
  e164Schema,
  faqSchema,
  hoursSegmentSchema,
  languageTagSchema,
  phoneSchema,
  sarvamMappingSchema,
  createClinicOwnerSchema,
  serviceSchema,
  telephonySchema,
  timezoneSchema,
  updateClinicProfileSchema,
  updateDoctorSchema,
  updateOrganisationSchema,
  updateServiceSchema,
  type AgentProfileInput,
  type AgentTone,
  type BookingPolicyInput,
  type ClinicFaqsInput,
  type ClinicHoursInput,
  type ClinicProfileInput,
  type CreateOrganisationInput,
  type DayHours,
  type DoctorInput,
  type FaqInput,
  type HoursSegment,
  type OrganisationStatus,
  type RecordingConsentMode,
  type SarvamMappingInput,
  type CreateClinicOwnerInput,
  type ServiceInput,
  type TelephonyInput,
  type UpdateClinicProfileInput,
  type UpdateDoctorInput,
  type UpdateOrganisationInput,
  type VisitRule,
  type Weekday,
} from './clinic.js';

export {
  READINESS_REQUIREMENTS,
  READINESS_SECTIONS,
  clinicReadiness,
  type ClinicReadiness,
  type ReadinessInput,
  type ReadinessRequirement,
  type ReadinessSection,
} from './clinic-readiness.js';

export {
  VOICE_AGENT_REQUIREMENTS,
  VOICE_AGENT_REQUIREMENT_LABELS,
  VOICE_AGENT_STATES,
  voiceAgentStatus,
  type VoiceAgentRequirement,
  type VoiceAgentState,
  type VoiceAgentStatus,
  type VoiceAgentStatusInput,
} from './voice-agent-status.js';

export { ACTIVITY_ACTIONS, type ActivityAction } from './activity.js';

export {
  ADMIN_ACTIONS,
  ADMIN_AREAS,
  ADMIN_AREA_KEYS,
  ADMIN_GROUPS,
  EVERY_GRANT,
  READ_ONLY_GRANTS,
  allowsAdmin,
  areaAllows,
  clinicsNeeded,
  hasWholeGroup,
  setAdminGrant,
  setAdminGroup,
  storedAdminGrants,
  type AdminAction,
  type AdminArea,
  type AdminGrants,
  type AdminGroup,
  type AdminNeed,
  type AdminSection,
} from './admin-access.js';

export {
  TEAM_ROLES,
  adminGrantsSchema,
  newTeamMemberSchema,
  teamMemberChangeSchema,
  type NewTeamMemberInput,
  type TeamMemberChangeInput,
  type TeamRole,
} from './team-member.js';
