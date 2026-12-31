import type { ClinicDetailView } from '@clinicai/api-client';

/** Synthetic clinics for the screen tests, one shape for every file that needs one. */

export const CLINIC_ID = '0193f0a0-0000-7000-8000-000000000001';

export const summary = (overrides: Record<string, unknown> = {}) => ({
  id: CLINIC_ID,
  name: 'Sunrise Dental',
  timezone: 'Asia/Kolkata',
  status: 'ACTIVE' as const,
  clinicPhone: '+919876543210',
  createdAt: '2026-10-01T00:00:00.000Z',
  setup: { ready: false, satisfiedCount: 3, totalCount: 21 },
  voiceAgentState: 'NOT_CONFIGURED' as const,
  ...overrides,
});

/** A clinic with nothing collected beyond what creation sets: the common starting state. */
export const detail = (overrides: Partial<ClinicDetailView> = {}): ClinicDetailView => ({
  organisation: {
    ...summary(),
    openingHoursCollectedAt: null,
    recordingRetentionDays: 90,
  },
  profile: {
    legalName: null,
    contactEmail: null,
    contactPhone: '+919876543210',
    website: null,
    addressLine1: null,
    addressLine2: null,
    city: null,
    state: null,
    postalCode: null,
    country: 'IN',
    mapUrl: null,
  },
  hours: [
    { weekday: 'MONDAY', segments: [] },
    { weekday: 'TUESDAY', segments: [] },
    { weekday: 'WEDNESDAY', segments: [] },
    { weekday: 'THURSDAY', segments: [] },
    { weekday: 'FRIDAY', segments: [] },
    { weekday: 'SATURDAY', segments: [] },
    { weekday: 'SUNDAY', segments: [] },
  ],
  bookingPolicy: {
    slotGranularityMinutes: null,
    minimumNoticeMinutes: null,
    maximumAdvanceDays: null,
    cancellationWindowHours: null,
    acceptsNewPatients: null,
    defaultBufferMinutes: null,
    maxPerSlot: null,
    noShowPolicy: null,
  },
  agentProfile: {
    greeting: null,
    languages: [],
    tone: null,
    fullyBookedResponse: null,
    escalationRules: null,
    neverPromise: [],
  },
  telephony: {
    recordingConsentMode: null,
    consentAnnouncement: null,
    consentConfirmed: false,
    consentConfirmedAt: null,
    consentConfirmedByName: null,
  },
  faqs: [],
  services: [],
  doctors: [],
  sarvamMapping: {
    sarvamAppId: null,
    sarvamAppVersion: null,
    sarvamDeploymentId: null,
    sarvamConnectionId: null,
    agentPhone: null,
    promptVersion: 'v0-placeholder',
    toolSecretSet: false,
    toolSecretSetAt: null,
    webhookSecretSet: false,
    webhookSecretSetAt: null,
  },
  // The console's shape: an agent row and nothing in it, which the server calls not configured.
  voiceAgent: {
    state: 'NOT_CONFIGURED',
    missing: ['SARVAM_APP', 'SARVAM_DEPLOYMENT', 'AGENT_NUMBER', 'TOOL_SECRET', 'WEBHOOK_SECRET'],
  },
  // No phone forwards calls yet.
  aiHours: [],
  readiness: {
    ready: false,
    satisfiedCount: 3,
    totalCount: 21,
    incompleteSections: ['hours', 'services', 'doctors', 'sarvamMapping'],
    missing: [
      { key: 'hours.collected', section: 'hours', label: 'Opening hours asked about' },
      { key: 'services.atLeastOne', section: 'services', label: 'At least one active service' },
      { key: 'doctors.atLeastOne', section: 'doctors', label: 'At least one active doctor' },
      {
        key: 'sarvamMapping.toolSecret',
        section: 'sarvamMapping',
        label: 'Per-clinic tool secret generated',
      },
    ],
  },
  ...overrides,
});
