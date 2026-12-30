import type {
  AppointmentSource,
  AppointmentStatus,
  CallRouting,
  PatientSex,
  PaymentMode,
  SimForwardingStatus,
} from '@clinicai/shared';

/**
 * The clinic dashboard's read surface: paths and response types, hand-written.
 *
 * NO FETCHING HAPPENS HERE, unlike `clinics.ts`. The dashboard's data layer is RTK Query
 * over a baseQuery that calls `apiClient.request` (D-015), so an endpoint hands the
 * transport a `{ path, method, body }` descriptor and this module is where the path and the
 * response type live. Putting them here rather than in the feature keeps one description of
 * the contract, which is the same reason `clinics.ts` exists.
 *
 * HAND-WRITTEN, AND OWED BACK. M1-03 generates this from an OpenAPI document and has now
 * slipped twice; `docs/BACKLOG.md` records what that costs. The types below are transcribed
 * from the API's own zod response schemas, the `.schemas.ts` file in each module under
 * `apps/api/src/modules`, and nothing enforces that they still agree: that enforcement is
 * exactly what M1-03 owes.
 *
 * NULLABLE PATIENT FIELDS ARE NOT AN ACCIDENT. `fullName` and `phone` are `string | null`
 * because the permission matrix gives platform roles a MASKED read, which returns the row
 * with those fields nulled. A client that typed them as `string` would crash on the masked
 * form rather than render it.
 */

export const DASHBOARD_PATHS = {
  patients: '/api/v1/patients',
  patientSummary: '/api/v1/patients/summary',
  patient: (patientId: string) => `/api/v1/patients/${patientId}`,
  appointments: '/api/v1/appointments',
  appointment: (appointmentId: string) => `/api/v1/appointments/${appointmentId}`,
  agenda: '/api/v1/appointments/agenda',
  availability: '/api/v1/appointments/availability',
  reschedule: (appointmentId: string) => `/api/v1/appointments/${appointmentId}/reschedule`,
  cancel: (appointmentId: string) => `/api/v1/appointments/${appointmentId}/cancel`,
  status: (appointmentId: string) => `/api/v1/appointments/${appointmentId}/status`,
  prescriptionUpload: (appointmentId: string) =>
    `/api/v1/appointments/${appointmentId}/prescription`,
  visit: (appointmentId: string) => `/api/v1/appointments/${appointmentId}/visit`,
  visitCharges: (appointmentId: string) => `/api/v1/appointments/${appointmentId}/charges`,
  /** Every correction of a closed visit's charges, newest first (D-033). */
  visitChargesHistory: (appointmentId: string) =>
    `/api/v1/appointments/${appointmentId}/charges/history`,
  prescriptionFileUrl: (prescriptionId: string) =>
    `/api/v1/prescriptions/${prescriptionId}/file-url`,
  /** A patient's previous medical reports (D-028): list, and upload one file per request. */
  patientReports: (patientId: string) => `/api/v1/patients/${patientId}/reports`,
  patientReportFileUrl: (reportId: string) => `/api/v1/patient-reports/${reportId}/file-url`,
  /** Importing patients from Excel (D-030): the file, and the template to fill in. */
  patientImport: '/api/v1/patients/import',
  patientImportTemplate: '/api/v1/patients/import-template',
  /** Reports (D-029): the preview as data, and the same report as a PDF or an Excel file. */
  report: (type: string) => `/api/v1/reports/${type}`,
  reportPdf: (type: string) => `/api/v1/reports/${type}/pdf`,
  reportExcel: (type: string) => `/api/v1/reports/${type}/xlsx`,
  calls: '/api/v1/calls',
  call: (callId: string) => `/api/v1/calls/${callId}`,
  callRecordingUrl: (callId: string) => `/api/v1/calls/${callId}/recording-url`,
  overview: '/api/v1/analytics/overview',
  /** A five-minute link to the Android app in the private bucket (2026-12-08). */
  androidApkUrl: '/api/v1/devices/android-apk-url',
  /** The clinic's phones running CallFlow (D-034). */
  devices: '/api/v1/devices',
  device: (deviceId: string) => `/api/v1/devices/${deviceId}`,
  deviceSignOut: (deviceId: string) => `/api/v1/devices/${deviceId}/sign-out`,
  /** How the phone routes calls, set here and followed by the phone (D-043). */
  deviceCallRouting: (deviceId: string) => `/api/v1/devices/${deviceId}/call-routing`,
  /** The clinic's AI hours, each for every phone or for chosen phones (D-042). */
  aiHours: '/api/v1/ai-hours',
  aiHoursItem: (aiHoursId: string) => `/api/v1/ai-hours/${aiHoursId}`,
  /** PUT removes the hours from one SIM, DELETE puts them back. The hours stay listed. */
  aiHoursRemovedSim: (aiHoursId: string, simId: string) =>
    `/api/v1/ai-hours/${aiHoursId}/removed-sims/${simId}`,
  /** The clinic's Activity log: records added and edited, the owner's alone (D-044). */
  changeHistory: '/api/v1/change-history',
} as const;

// ─── Patients ───────────────────────────────────────────────────────────────────

export type PatientSummary = {
  readonly id: string;
  readonly fullName: string | null;
  readonly phone: string | null;
  readonly dateOfBirth: string | null;
  /** Null when not recorded, and for a platform role's masked read. */
  readonly sex: PatientSex | null;
  readonly email: string | null;
  /** A second number to reach the patient on. Never how a patient is found. */
  readonly contactPhone: string | null;
  readonly lastAppointmentAt: string | null;
  readonly nextAppointmentAt: string | null;
  /** The visit `nextAppointmentAt` names, with what it is and its state. */
  readonly nextAppointment: {
    readonly startAt: string;
    readonly status: AppointmentStatus;
    readonly source: AppointmentSource;
    readonly serviceName: string | null;
  } | null;
  readonly createdAt: string;
};

/** The patient directory's header counts. Names nobody. */
export type PatientDirectorySummary = {
  readonly registered: number;
  readonly upcomingVisits: number;
};

export type PatientListPage = {
  readonly items: readonly PatientSummary[];
  readonly nextCursor: string | null;
};

export type PatientAppointment = {
  readonly id: string;
  readonly startAt: string;
  readonly endAt: string;
  readonly status: AppointmentStatus;
  readonly source: AppointmentSource;
  readonly doctorName: string;
  readonly serviceName: string | null;
};

export type PatientDetail = PatientSummary & {
  readonly notes: string | null;
  /** Where the patient lives: an area and a city, never a full address (2026-12-10). */
  readonly area: string | null;
  readonly city: string | null;
  /**
   * Under 18 on the clinic's today, from the date of birth (2026-12-15). Null when no date of
   * birth is recorded, and for a platform role's masked read.
   */
  readonly minor: boolean | null;
  /** PHI: the parent or guardian a minor comes with, and how they are related. */
  readonly guardianName: string | null;
  readonly guardianRelationship: string | null;
  /** ISO UTC. When staff recorded that the guardian agreed. Null until then. */
  readonly guardianConsentAt: string | null;
  /** The staff member who recorded the consent. */
  readonly guardianConsentRecordedBy: string | null;
  readonly updatedAt: string;
  readonly appointments: readonly PatientAppointment[];
};

export type PatientListQuery = {
  readonly q?: string | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
  readonly sort?: 'recent' | 'name' | undefined;
};

// ─── Appointments ───────────────────────────────────────────────────────────────

export type AppointmentView = {
  readonly id: string;
  readonly startAt: string;
  readonly endAt: string;
  readonly status: AppointmentStatus;
  readonly source: AppointmentSource;
  readonly patient: {
    readonly id: string;
    readonly fullName: string | null;
    readonly phone: string | null;
  };
  readonly doctor: { readonly id: string; readonly fullName: string };
  readonly service: {
    readonly id: string;
    readonly name: string;
    readonly durationMinutes: number;
  } | null;
  readonly cancelledAt: string | null;
  readonly cancellationReason: string | null;
  readonly rescheduledFromId: string | null;
  /** PHI: the receptionist's note. Null for a platform role's masked read. */
  readonly notes: string | null;
  /**
   * PHI: what the patient was asked when booking (2026-12-10): whether they will bring a blood
   * report, the names of their other reports, whether they have had an angiography. Null is
   * not asked, and all three are null for a platform role's masked read.
   */
  readonly bloodReport: boolean | null;
  readonly otherReports: string | null;
  readonly angiography: boolean | null;
  /** The prescription the visit was closed with (D-024). Null until then, and when masked. */
  readonly prescription: {
    readonly id: string;
    readonly issuedAt: string | null;
    readonly contentType: string | null;
  } | null;
  /** The visit's open follow-up. Its note is PHI, so the whole of it is null when masked. */
  readonly followUp: {
    readonly id: string;
    readonly dueAt: string;
    readonly notes: string | null;
  } | null;
  readonly createdAt: string;
  /**
   * The call an AI booking was made on, on the list and the detail (2026-11-30). Null when
   * there is none, or for a role without the whole clinic's call history; absent elsewhere.
   */
  readonly bookingCall?: { readonly id: string; readonly hasRecording: boolean } | null;
  /**
   * What the visit was charged and how it was paid (D-031). Null before it is billed, and for a
   * role that may not read charges.
   */
  readonly billing: AppointmentBilling | null;
  /** The service's price when booked, which the visit charges for it (D-031). */
  readonly bookedPriceMinor: number | null;
  /** ISO UTC. The start it had when confirmed, which bounds a confirmed move (D-036). */
  readonly confirmedStartAt: string | null;
  /** The owner's last correction after the fact (D-046, amended): when, and the reason given. */
  readonly correction: { readonly at: string; readonly reason: string | null } | null;
  /**
   * The caller's answer to the agent's under-18 question (2026-12-15). Null when not asked, and
   * for a platform role's masked read.
   */
  readonly minorStated: boolean | null;
  /**
   * The patient's guardian, and whether one is needed: a minor by date of birth or, with none
   * recorded, by the caller's answer. A needed guardian without consent holds the confirmation.
   * Null for a platform role's masked read.
   */
  readonly guardian: {
    readonly needed: boolean;
    readonly name: string | null;
    readonly relationship: string | null;
    readonly consentAt: string | null;
  } | null;
};

export type AppointmentBilling = {
  readonly totalMinor: number;
  readonly paymentMode: PaymentMode | null;
  readonly charges: readonly {
    readonly id: string;
    readonly serviceId: string;
    readonly name: string;
    readonly amountMinor: number;
  }[];
};

/** One side of a correction: the bill as it stood, with its lines in order. */
export type VisitChargesSnapshot = {
  readonly paymentMode: PaymentMode | null;
  readonly totalMinor: number;
  readonly lines: readonly {
    readonly serviceId: string;
    readonly name: string;
    readonly amountMinor: number;
  }[];
};

/** One correction of a closed visit's charges (D-033). */
export type VisitChargeRevisionView = {
  readonly id: string;
  /** UTC ISO-8601. */
  readonly changedAt: string;
  /** Null only if that login has since been removed. */
  readonly changedBy: { readonly id: string; readonly name: string } | null;
  readonly reason: string | null;
  readonly before: VisitChargesSnapshot;
  readonly after: VisitChargesSnapshot;
};

export type VisitChargesHistory = { readonly revisions: readonly VisitChargeRevisionView[] };

export type PrescriptionUploadResult = { readonly prescriptionId: string };

/**
 * What closing a visit booked (2026-12-01): the follow-up appointment at the first free time on
 * its day, or null when the desk must choose a time.
 */
export type CompletedVisit = {
  readonly followUpAppointment: { readonly id: string; readonly startAt: string } | null;
};

export type PrescriptionFileUrl = { readonly url: string; readonly expiresInSeconds: number };

/**
 * One previous medical report (D-028): what it is and who added it, never what it says.
 * There is no file name, because a file name often carries the patient's name.
 */
export type PatientReport = {
  readonly id: string;
  readonly contentType: 'image/jpeg' | 'image/png' | 'application/pdf';
  readonly sizeBytes: number;
  /** Null only when the login that uploaded it has since been removed. */
  readonly uploadedBy: string | null;
  readonly createdAt: string;
};

export type PatientReportList = { readonly items: readonly PatientReport[] };

export type PatientReportUploadResult = { readonly reportId: string };

export type PatientReportFileUrl = { readonly url: string; readonly expiresInSeconds: number };

// ─── Importing patients ─────────────────────────────────────────────────────────

/**
 * What an import did, or on a dry run would do, row by row (D-030). Rows are the sheet's own
 * row numbers; a problem names the column and the rule, never what was in the cell.
 */
export type PatientImportSummary = {
  readonly dryRun: boolean;
  readonly totalRows: number;
  readonly toCreate: number;
  readonly created: number;
  readonly skipped: readonly {
    readonly row: number;
    readonly reason: 'ALREADY_REGISTERED' | 'DUPLICATE_IN_FILE';
  }[];
  readonly invalid: readonly {
    readonly row: number;
    readonly errors: readonly { readonly field: string; readonly message: string }[];
  }[];
};

export type PatientImportTemplate = { readonly fileName: string; readonly contentBase64: string };

// ─── Reports ────────────────────────────────────────────────────────────────────

export type ReportKind = 'patients' | 'appointments' | 'calls';

/** `from` and `to` are clinic-local days, `YYYY-MM-DD`, both included. */
export type ReportQuery = {
  readonly from: string;
  readonly to: string;
  /** The appointments report only. Absent for every appointment, however it was booked. */
  readonly bookedBy?: ReportBookedBy | undefined;
};

export type ReportBookedBy = 'VOICE_AGENT' | 'DASHBOARD';

export type ReportColumn = {
  readonly key: string;
  readonly label: string;
  /** A relative width, the same share the PDF gives the column. */
  readonly width: number;
  /** The key of a second value shown under this column's own, smaller and muted. */
  readonly secondary?: string;
};

/**
 * A run of consecutive rows under one heading: the appointments report's rows by doctor.
 * `label` is the heading, `detail` the count beside it, `rowCount` the rows it holds.
 */
export type ReportGroup = {
  readonly label: string;
  readonly detail: string;
  readonly rowCount: number;
};

/**
 * A report, already written out (D-029). Every cell is the text the PDF prints, formatted by
 * the API in the clinic's time zone, so a screen shows it as it is and never re-derives it.
 */
export type ReportDocument = {
  readonly type: ReportKind;
  readonly title: string;
  readonly clinicName: string;
  readonly from: string;
  readonly to: string;
  readonly rangeLabel: string;
  readonly timeZone: string;
  readonly generatedAt: string;
  readonly generatedAtLabel: string;
  readonly summary: readonly { readonly label: string; readonly value: string }[];
  readonly columns: readonly ReportColumn[];
  readonly rows: readonly Readonly<Record<string, string>>[];
  /**
   * The appointment each row is, in the rows' order, for its link. Ids only. The appointments
   * report alone has them.
   */
  readonly rowIds?: readonly string[];
  /** The rows' groups, in order, covering every row once. The appointments report alone. */
  readonly groups?: readonly ReportGroup[];
  readonly rowCount: number;
  /** True when the period held more rows than one report takes. */
  readonly truncated: boolean;
};

/**
 * An exported report, the PDF or the Excel file: a presigned link when the API stores reports,
 * or the file itself when it does not.
 */
export type ReportFile =
  | {
      readonly delivery: 'url';
      readonly fileName: string;
      readonly url: string;
      readonly expiresInSeconds: number;
    }
  | { readonly delivery: 'inline'; readonly fileName: string; readonly contentBase64: string };

export type AppointmentListPage = {
  readonly items: readonly AppointmentView[];
  readonly nextCursor: string | null;
};

export type AppointmentListQuery = {
  /** Free text over the patient's name or number. */
  readonly q?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly status?: readonly AppointmentStatus[] | undefined;
  readonly doctorId?: string | undefined;
  readonly patientId?: string | undefined;
  /** `AI`: only the bookings the voice agent made, as the overview's AI Bookings counts them. */
  readonly bookedBy?: 'AI' | undefined;
  /** When the booking was made, as instants. `from`/`to` bound when the visit is. */
  readonly createdFrom?: string | undefined;
  readonly createdTo?: string | undefined;
  /** Only the agent's bookings, or only the desk's. */
  readonly source?: 'VOICE_AGENT' | 'DASHBOARD' | undefined;
  /** Visit time oldest first (the server's default), newest first, or newest booking first. */
  readonly sort?: 'start_asc' | 'start_desc' | 'created_desc' | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
};

export type AgendaCounts = Readonly<Record<AppointmentStatus, number>>;

export type AgendaResult = {
  readonly range: 'day' | 'week' | 'month';
  readonly from: string;
  readonly to: string;
  /** The clinic's IANA zone. Every date on every screen is rendered in it. */
  readonly timeZone: string;
  readonly counts: AgendaCounts;
  readonly appointments: readonly AppointmentView[];
};

export type AgendaQuery = {
  readonly range: 'day' | 'week' | 'month';
  readonly on: string;
  readonly doctorId?: string | undefined;
};

export type AvailabilitySlot = {
  readonly startAt: string;
  readonly endAt: string;
  /** `09:30`, already in the clinic's zone, so a screen never re-derives it. */
  readonly label: string;
};

/**
 * `reason` is why the list is empty, and it is the reason the screen can be honest.
 *
 * `CLINIC_CLOSED` and `FULLY_BOOKED` are both "no slots" and mean entirely different things
 * to the person reading the screen. Without it, every empty day would say the same thing.
 */
export type AvailabilityReason =
  | 'HOURS_NOT_COLLECTED'
  | 'DAY_IN_THE_PAST'
  | 'BEYOND_MAXIMUM_ADVANCE'
  | 'CLINIC_CLOSED'
  | 'DOCTOR_NOT_WORKING'
  | 'FULLY_BOOKED';

export type AvailabilityResult = {
  readonly date: string;
  readonly timeZone: string;
  readonly doctorId: string;
  readonly serviceId: string;
  readonly durationMinutes: number;
  readonly slots: readonly AvailabilitySlot[];
  readonly reason: AvailabilityReason | null;
};

export type AvailabilityQuery = {
  readonly doctorId: string;
  readonly serviceId: string;
  readonly date: string;
};

export type BookingResult = {
  readonly appointmentId: string;
  readonly startAt: string;
  readonly endAt: string;
  /** True when an `Idempotency-Key` replay returned the original booking. */
  readonly replayed: boolean;
};

/** An edit's answer (D-046): the appointment as it now is, a new one when the edit moved it. */
export type AppointmentEditResult = {
  readonly appointmentId: string;
  readonly moved: boolean;
};

/**
 * Builds a query string from a filter object, dropping anything absent.
 *
 * Here rather than in each feature because every list endpoint needs it and because the
 * alternative, template literals at each call site, is how `?limit=undefined` reaches a
 * server. An array value repeats the key, which is the shape the API's `status` filter
 * parses.
 */
export const toQueryString = (filters: Record<string, unknown>): string => {
  const params = new URLSearchParams();

  /**
   * Only primitives are serialised, and anything else is DROPPED rather than coerced.
   *
   * `String({})` is `[object Object]`, which as a query value is a filter the server cannot
   * parse and a bug nobody sees until they wonder why a list ignored them. A filter type is
   * strings, numbers and booleans, so anything else here is a programming error and the
   * honest thing is to leave it out.
   */
  const serialise = (value: unknown): string | undefined =>
    typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : undefined;

  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        const serialised = serialise(item);
        if (serialised !== undefined) {
          params.append(key, serialised);
        }
      }
      continue;
    }

    const serialised = serialise(value);
    if (serialised !== undefined) {
      params.set(key, serialised);
    }
  }

  const query = params.toString();
  return query === '' ? '' : `?${query}`;
};

// ─── Calls ──────────────────────────────────────────────────────────────────────

export const CALL_STATUSES = [
  'RINGING',
  'IN_PROGRESS',
  'COMPLETED',
  'MISSED',
  'ABANDONED',
  'FAILED',
] as const;

export type CallStatus = (typeof CALL_STATUSES)[number];

export type CallView = {
  readonly id: string;
  /** The provider's interaction id. Shown to staff only as a reference for support. */
  readonly externalCallId: string;
  readonly direction: 'INBOUND' | 'OUTBOUND';
  readonly status: CallStatus;
  readonly outcome: string;
  /**
   * NULL FOR A PLATFORM ROLE, whose matrix scope on `call_history` is `metadata`. A call's
   * numbers are personal data in their own right, so support sees that a call happened
   * without seeing who it was with.
   */
  readonly fromE164: string | null;
  readonly toE164: string | null;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly durationSeconds: number | null;
  readonly patient: { readonly id: string; readonly fullName: string | null } | null;
  readonly appointmentId: string | null;
  /**
   * WHETHER a recording exists, never where it is. The key is a path in our own bucket and
   * is deliberately not part of this contract: a client that cannot learn it cannot try it.
   */
  readonly hasRecording: boolean;
  /**
   * Whether Sarvam's own records hold this call, checked after it arrived (D-006). Only
   * NOT_FOUND means something is wrong: UNCHECKED is not looked up yet, and it has nothing to
   * do with whether there is a recording.
   */
  readonly verification: 'UNCHECKED' | 'VERIFIED' | 'NOT_FOUND';
  /**
   * Who hung up: the caller, the AI receptionist, or neither (the line dropped). Null until
   * the call is checked against Sarvam's records, and on calls from before this was stored.
   */
  readonly endedBy: 'CALLER' | 'AGENT' | 'OTHER' | null;
  /**
   * Sarvam's summary of the call and the name the caller gave, from the agent's output
   * variables (2026-11-30). Model-written and unverified; null for a platform role.
   */
  readonly summary: string | null;
  readonly callerName: string | null;
  /**
   * The line was a patient's before the call began: a patient's call rather than a new
   * caller's (2026-12-01). Null for a platform role.
   */
  readonly knownCaller: boolean | null;
  /**
   * The AI receptionist flagged the call as one it could not handle (D-037), and why, in its
   * words. The reason is null for a platform role.
   */
  readonly needsAttention: boolean;
  readonly attentionReason: string | null;
  readonly createdAt: string;
};

export type CallListPage = {
  readonly items: readonly CallView[];
  readonly nextCursor: string | null;
  /** Every call the filters select, across all pages. */
  readonly total: number;
};

export type CallTranscriptTurn = {
  readonly role: 'AGENT' | 'CALLER' | 'OTHER';
  readonly text: string;
};

export type CallDetail = {
  readonly call: CallView;
  /** Empty for a platform role: a transcript is further from metadata than a number is. */
  readonly transcript: readonly CallTranscriptTurn[];
};

export type CallRecordingUrl = {
  readonly url: string;
  readonly expiresInSeconds: number;
};

/** A short-lived presigned link to download the Android app. */
export type AndroidApkUrl = {
  readonly url: string;
  readonly expiresInSeconds: number;
};

// ─── Phones (CallFlow) ──────────────────────────────────────────────────────────

/** Transcribed from `apps/api/src/modules/devices/devices.schemas.ts`. */
export type DeviceSim = {
  readonly id: string;
  readonly slot: number;
  readonly simName: string | null;
  /** The network, such as Jio or Vi, as the phone reports it. */
  readonly carrierName: string | null;
  /** E.164, and often null: many SIMs do not tell the phone their own number. */
  readonly phoneNumber: string | null;
  readonly forwardingStatus: SimForwardingStatus;
  readonly verifiedAt: string | null;
  /** The SIM has left the phone, so it follows no AI hours until it is put back. */
  readonly removed: boolean;
  readonly updatedAt: string;
};

/** One window of the clinic's AI hours (D-042). Every SIM of each phone it reaches follows it. */
export type AiHoursView = {
  readonly id: string;
  readonly name: string | null;
  /** Monday is bit 0, Sunday bit 6. */
  readonly daysMask: number;
  /** Minutes after midnight, clinic time. An end before the start runs past midnight. */
  readonly startMinute: number;
  readonly endMinute: number;
  readonly enabled: boolean;
  /** For every phone, including one signed in later. False means only `phones`. */
  readonly allPhones: boolean;
  /** The phones chosen when `allPhones` is false. Empty when it is true. */
  readonly phones: readonly { readonly id: string; readonly label: string }[];
  /** SIMs these hours were removed from. They still reach every other SIM they reach. */
  readonly removedSimIds: readonly string[];
  /** Sent back on every edit and delete, so a change made elsewhere is not overwritten. */
  readonly version: number;
  /** Who added it and who changed it last. Null once that user is deleted. */
  readonly createdBy: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type AiHoursList = {
  /** The clinic's IANA time zone, which the minutes are in. */
  readonly timezone: string;
  readonly items: readonly AiHoursView[];
};

export type DeviceSummary = {
  readonly id: string;
  readonly label: string;
  readonly manufacturer: string | null;
  readonly model: string | null;
  readonly androidVersion: string | null;
  readonly appVersion: string | null;
  readonly signedIn: boolean;
  readonly signedInBy: string | null;
  readonly signedInAt: string | null;
  readonly lastSeenAt: string | null;
  readonly createdAt: string;
  /** Ring at reception, follow the AI hours, or always the AI receptionist (D-043). */
  readonly callRouting: CallRouting;
  /** When the owner last changed `callRouting`. Null until they first do. */
  readonly callRoutingUpdatedAt: string | null;
  readonly sims: readonly DeviceSim[];
};

export type DeviceListPage = {
  readonly items: readonly DeviceSummary[];
  readonly nextCursor: string | null;
};

export type DeviceDetail = DeviceSummary & { readonly timezone: string };

export type AiHoursFields = {
  readonly name: string | null;
  readonly daysMask: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly enabled: boolean;
};

/** Who the window is for: every phone, or the phones named. */
export type AiHoursTarget = {
  readonly allPhones: boolean;
  /** Empty when `allPhones` is true. */
  readonly phoneIds: readonly string[];
};

export type CreateAiHoursInput = AiHoursFields & AiHoursTarget;

export type UpdateAiHoursInput = Partial<AiHoursFields> &
  Partial<AiHoursTarget> & { readonly version: number };

export type CallListQuery = {
  /** Clinic-local days, resolved into instants by the API, which knows the time zone. */
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly direction?: 'INBOUND' | 'OUTBOUND' | undefined;
  readonly status?: readonly CallStatus[] | undefined;
  /** Matched against the CALLER's number. The clinic's own number matches nothing. */
  readonly q?: string | undefined;
  /** Only the calls the AI receptionist flagged (D-037). */
  readonly needsAttention?: boolean | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
};

// ─── Activity log ───────────────────────────────────────────────────────────────

/** Transcribed from `apps/api/src/modules/change-history/change-history.schemas.ts`. */
export type ChangeActorKind = 'USER' | 'DEVICE' | 'VOICE_AGENT' | 'SYSTEM';

export type ChangeOperation = 'INSERT' | 'UPDATE' | 'DELETE';

export type FieldChange = {
  /** The column as stored, such as `full_name`. The dashboard words it. */
  readonly field: string;
  /** As stored: a string, number, boolean, list, object or null. */
  readonly before: unknown;
  readonly after: unknown;
};

export type ChangeEntry = {
  readonly id: string;
  readonly changedAt: string;
  /** The table, such as `patients`. */
  readonly section: string;
  readonly recordId: string | null;
  /** The patient, doctor, service or user the record is, where one is known. */
  readonly recordLabel: string | null;
  readonly operation: ChangeOperation;
  /**
   * A replaced set compared old against new (a doctor's hours, a visit's charges): its values
   * are already worded, and its fields are weekdays or `added` and `removed`.
   */
  readonly grouped: boolean;
  readonly changes: readonly FieldChange[];
  readonly actor: {
    readonly kind: ChangeActorKind;
    readonly userId: string | null;
    /** Null for someone outside the clinic, such as ClinicAI support. */
    readonly name: string | null;
    readonly email: string | null;
    readonly role: string | null;
    readonly deviceLabel: string | null;
  };
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
};

export type ChangeListPage = {
  readonly items: readonly ChangeEntry[];
  readonly nextCursor: string | null;
};

export type ChangeListQuery = {
  readonly section?: string | undefined;
  readonly actorUserId?: string | undefined;
  /** Clinic-local days, inclusive. */
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
};

// ─── Overview ───────────────────────────────────────────────────────────────────

export const OVERVIEW_RANGES = ['today', '7d', '30d', 'month', 'last-month'] as const;

export type OverviewRange = (typeof OVERVIEW_RANGES)[number];

export type OverviewMetric = { readonly value: number; readonly previous: number };

export type AiRevenue = Readonly<Record<'today' | 'week' | 'month' | 'total', number>>;

/**
 * The overview's cards and charts: counts and sums, nothing that names a person.
 *
 * Every figure has the equal period before it, so a delta is two real numbers compared
 * rather than a decoration. Transcribed from `apps/api/src/modules/analytics`.
 */
export type OverviewResult = {
  readonly range: OverviewRange;
  readonly from: string;
  readonly to: string;
  readonly timeZone: string;
  readonly currency: string;
  readonly aiRevenue?: AiRevenue;
  readonly kpis: {
    readonly callsAnswered: OverviewMetric;
    readonly aiBookings: OverviewMetric;
    readonly bookingRequests: { readonly value: number; readonly today: number };
    readonly needsAttention: { readonly value: number; readonly today: number };
  };
  readonly daily: readonly {
    readonly day: string;
    readonly callsAnswered: number;
    readonly aiBookings: number;
    readonly bookingRequests: number;
    readonly needsAttention: number;
  }[];
  readonly outcomes: Readonly<
    Record<'BOOKED' | 'RESCHEDULED' | 'CANCELLED' | 'INFORMATION' | 'TRANSFERRED' | 'NONE', number>
  >;
  readonly agent: {
    readonly lastCallAt: string | null;
  };
};
