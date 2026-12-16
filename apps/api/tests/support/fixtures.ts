import { uuidV7 } from '../../src/common/uuid.js';
import {
  AgentTone,
  AppointmentSource,
  AppointmentStatus,
  CallDirection,
  CallStatus,
  FollowUpStatus,
  NotificationChannel,
  OutboundCallStatus,
  PhoneKind,
  PrescriptionStatus,
  Provider,
  RecordingConsentMode,
  Role,
  Weekday,
  WebhookEventStatus,
} from '../../src/generated/prisma/enums.js';
import type { Tx } from './db.js';

/**
 * Creates exactly one row in EVERY tenant table for one organisation.
 *
 * The isolation suite asserts "no row of organisation B is reachable from A" per table,
 * so each table must actually hold a row for both. A table left empty would pass every
 * assertion while proving nothing, which is the failure mode this fixture exists to
 * prevent.
 *
 * All data is synthetic. Phone numbers are in a reserved test range.
 */

export type OrganisationGraph = {
  readonly organisationId: string;
  /** Row id per table, so a test can target a specific foreign organisation's row. */
  readonly ids: Readonly<Record<string, string>>;
  /** The patient's number, for the reads that find a patient by their telephone. */
  readonly patientPhone: string;
};

/**
 * Every globally-unique column is derived from the organisation id rather than a
 * counter. A module-level counter restarts in each test FILE, which collided on the
 * globally unique columns (agent e164, external ids, dedupe keys) as soon as a second
 * file built a fixture. Deriving from the id makes uniqueness structural.
 */
const uniqueSuffix = (organisationId: string): string => {
  const digits = BigInt(`0x${organisationId.replaceAll('-', '').slice(-12)}`) % 100_000_000n;
  return String(digits).padStart(8, '0');
};

export const createOrganisationGraph = async (
  tx: Tx,
  label: string,
): Promise<OrganisationGraph> => {
  const organisationId = uuidV7();
  const suffix = uniqueSuffix(organisationId);

  await tx.organisation.create({
    data: {
      id: organisationId,
      name: `Test Clinic ${label}`,
      timezone: 'Asia/Kolkata',
      settings: { recordings_visible_to_staff: false },
    },
  });

  const userId = uuidV7();
  await tx.user.create({
    data: {
      id: userId,
      organisationId,
      email: `owner.${label.toLowerCase()}.${suffix}@test.invalid`,
      passwordHash: 'not-a-real-hash',
      fullName: `Owner ${label}`,
      role: Role.CLINIC_OWNER,
    },
  });

  const clinicLineId = uuidV7();
  await tx.phoneNumber.create({
    data: {
      id: clinicLineId,
      organisationId,
      e164: `+9199${suffix}`,
      kind: PhoneKind.CLINIC_LINE,
    },
  });

  const voiceAgentId = uuidV7();
  await tx.voiceAgent.create({
    data: {
      id: voiceAgentId,
      organisationId,
      provider: Provider.SARVAM,
      sarvamAppId: `agent-${suffix}`,
    },
  });

  const deviceId = uuidV7();
  await tx.device.create({
    data: {
      id: deviceId,
      organisationId,
      label: `Device ${label}`,
      tokenHash: `device-token-hash-${suffix}`,
    },
  });

  const deviceSimId = uuidV7();
  await tx.deviceSim.create({
    data: {
      id: deviceSimId,
      organisationId,
      deviceId,
      slot: 1,
      carrierName: 'Test Carrier',
    },
  });

  const aiHoursId = uuidV7();
  await tx.aiHours.create({
    data: {
      id: aiHoursId,
      organisationId,
      deviceId,
      deviceSimId,
      daysMask: 31,
      startMinute: 13 * 60,
      endMinute: 14 * 60,
      source: 'DEVICE',
      updatedSource: 'DEVICE',
    },
  });

  const clinicAiHoursId = uuidV7();
  await tx.clinicAiHours.create({
    data: {
      id: clinicAiHoursId,
      organisationId,
      daysMask: 31,
      startMinute: 20 * 60,
      endMinute: 9 * 60,
      allPhones: false,
    },
  });

  const clinicAiHoursPhoneId = uuidV7();
  await tx.clinicAiHoursPhone.create({
    data: { id: clinicAiHoursPhoneId, organisationId, clinicAiHoursId, deviceId },
  });

  const clinicAiHoursSimExclusionId = uuidV7();
  await tx.clinicAiHoursSimExclusion.create({
    data: {
      id: clinicAiHoursSimExclusionId,
      organisationId,
      clinicAiHoursId,
      deviceSimId,
    },
  });

  const pairingCodeId = uuidV7();
  await tx.pairingCode.create({
    data: {
      id: pairingCodeId,
      organisationId,
      codeHash: `pairing-code-hash-${suffix}`,
      createdByUserId: userId,
      expiresAt: new Date(Date.now() + 600_000),
    },
  });

  const notificationId = uuidV7();
  await tx.notification.create({
    data: {
      id: notificationId,
      organisationId,
      userId,
      channel: NotificationChannel.IN_APP,
      kind: 'appointment.created',
      payload: { appointmentId: uuidV7() },
    },
  });

  const auditLogId = uuidV7();
  await tx.auditLog.create({
    data: {
      id: auditLogId,
      organisationId,
      actorUserId: userId,
      actorRole: Role.CLINIC_OWNER,
      action: 'fixture.created',
      entityType: 'organisation',
      entityId: organisationId,
    },
  });

  const clinicHoursId = uuidV7();
  await tx.clinicHours.create({
    data: {
      id: clinicHoursId,
      organisationId,
      weekday: Weekday.MONDAY,
      opensAtMinute: 9 * 60,
      closesAtMinute: 17 * 60,
    },
  });

  /**
   * The five clinic configuration tables.
   *
   * One row each, for the same reason every other table here gets one: the isolation
   * suite asserts "no row of organisation B is reachable from A" per table, and a table
   * left empty passes that assertion while proving nothing.
   */
  const clinicProfileId = uuidV7();
  await tx.clinicProfile.create({
    data: {
      id: clinicProfileId,
      organisationId,
      legalName: `Test Clinic ${label} Pvt Ltd`,
      contactEmail: `desk.${label.toLowerCase()}.${suffix}@test.invalid`,
      contactPhone: `+9198${suffix}`,
      addressLine1: '1 Test Road',
      city: 'Test City',
      country: 'IN',
    },
  });

  const clinicBookingPolicyId = uuidV7();
  await tx.clinicBookingPolicy.create({
    data: {
      id: clinicBookingPolicyId,
      organisationId,
      slotGranularityMinutes: 15,
      maximumAdvanceDays: 60,
    },
  });

  const clinicAgentProfileId = uuidV7();
  await tx.clinicAgentProfile.create({
    data: {
      id: clinicAgentProfileId,
      organisationId,
      greeting: `Thank you for calling Test Clinic ${label}.`,
      languages: ['en-IN'],
      tone: AgentTone.NEUTRAL,
    },
  });

  const clinicTelephonyId = uuidV7();
  await tx.clinicTelephony.create({
    data: {
      id: clinicTelephonyId,
      organisationId,
      recordingConsentMode: RecordingConsentMode.NOT_RECORDED,
    },
  });

  const clinicFaqId = uuidV7();
  await tx.clinicFaq.create({
    data: {
      id: clinicFaqId,
      organisationId,
      question: 'Do you have parking?',
      answer: 'Yes, behind the building.',
      sortOrder: 0,
    },
  });

  const doctorId = uuidV7();
  await tx.doctor.create({
    data: { id: doctorId, organisationId, fullName: `Doctor ${label}` },
  });

  const workingHoursId = uuidV7();
  await tx.doctorWorkingHours.create({
    data: {
      id: workingHoursId,
      organisationId,
      doctorId,
      weekday: Weekday.MONDAY,
      startAtMinute: 9 * 60,
      endAtMinute: 17 * 60,
    },
  });

  const timeOffId = uuidV7();
  await tx.doctorTimeOff.create({
    data: {
      id: timeOffId,
      organisationId,
      doctorId,
      startAt: new Date('2026-12-24T00:00:00.000Z'),
      endAt: new Date('2026-12-26T00:00:00.000Z'),
    },
  });

  const serviceId = uuidV7();
  await tx.service.create({
    data: { id: serviceId, organisationId, name: 'Consultation', durationMinutes: 30 },
  });

  const doctorServiceId = uuidV7();
  await tx.doctorService.create({
    data: { id: doctorServiceId, organisationId, doctorId, serviceId },
  });

  const patientId = uuidV7();
  await tx.patient.create({
    data: {
      id: patientId,
      organisationId,
      fullName: `Patient ${label}`,
      phone: `+9188${suffix}`,
    },
  });

  const appointmentId = uuidV7();
  // A fixed time is safe: the exclusion constraint keys on doctor_id, and every
  // organisation in a fixture has its own doctor.
  const startAt = new Date('2026-11-02T03:00:00.000Z');
  await tx.appointment.create({
    data: {
      id: appointmentId,
      organisationId,
      patientId,
      doctorId,
      serviceId,
      startAt,
      endAt: new Date(startAt.getTime() + 30 * 60_000),
      status: AppointmentStatus.SCHEDULED,
      source: AppointmentSource.DASHBOARD,
      idempotencyKey: `idem-${suffix}`,
    },
  });

  // A row in each table added after the suite was written (D-028, D-031), so the isolation
  // assertions on them prove something rather than passing over an empty table.
  const patientReportId = uuidV7();
  await tx.patientReport.create({
    data: {
      id: patientReportId,
      organisationId,
      patientId,
      fileKey: `patient-reports/${organisationId}/${patientReportId}`,
      fileContentType: 'application/pdf',
      fileSizeBytes: 1024,
    },
  });

  const visitChargeId = uuidV7();
  await tx.visitCharge.create({
    data: {
      id: visitChargeId,
      organisationId,
      appointmentId,
      serviceId,
      name: 'Consultation',
      amountMinor: 50_000,
    },
  });

  const visitChargeRevisionId = uuidV7();
  await tx.visitChargeRevision.create({
    data: {
      id: visitChargeRevisionId,
      organisationId,
      appointmentId,
      reason: 'Corrected the consultation',
      beforePaymentMode: 'CASH',
      afterPaymentMode: 'UPI',
      beforeTotalMinor: 50_000,
      afterTotalMinor: 50_000,
    },
  });

  const visitChargeRevisionLineId = uuidV7();
  await tx.visitChargeRevisionLine.create({
    data: {
      id: visitChargeRevisionLineId,
      organisationId,
      revisionId: visitChargeRevisionId,
      side: 'AFTER',
      position: 0,
      serviceId,
      name: 'Consultation',
      amountMinor: 50_000,
    },
  });

  const callId = uuidV7();
  await tx.call.create({
    data: {
      id: callId,
      organisationId,
      externalCallId: `call-${suffix}`,
      direction: CallDirection.INBOUND,
      status: CallStatus.COMPLETED,
      fromE164: `+9177${suffix}`,
      toE164: `+9199${suffix}`,
      patientId,
      appointmentId,
    },
  });

  const callTranscriptTurnId = uuidV7();
  await tx.callTranscriptTurn.create({
    data: {
      id: callTranscriptTurnId,
      organisationId,
      callId,
      turnIndex: 0,
      role: 'CALLER',
      // Synthetic, and not a sentence a patient would say: the isolation suite reads these
      // rows across tenants on purpose, so even the fixture keeps nothing realistic in them.
      text: `transcript ${label}`,
    },
  });

  const webhookEventId = uuidV7();
  await tx.webhookEvent.create({
    data: {
      id: webhookEventId,
      organisationId,
      externalEventId: `event-${suffix}`,
      eventType: 'call.completed',
      status: WebhookEventStatus.PROCESSED,
      payload: { callId: `call-${suffix}` },
    },
  });

  const prescriptionId = uuidV7();
  await tx.prescription.create({
    data: {
      id: prescriptionId,
      organisationId,
      patientId,
      doctorId,
      appointmentId,
      status: PrescriptionStatus.ISSUED,
      issuedAt: new Date(),
    },
  });

  const prescriptionItemId = uuidV7();
  await tx.prescriptionItem.create({
    data: {
      id: prescriptionItemId,
      organisationId,
      prescriptionId,
      medication: 'Test Medication',
      dosage: '500mg',
    },
  });

  const followUpId = uuidV7();
  await tx.followUp.create({
    data: {
      id: followUpId,
      organisationId,
      patientId,
      doctorId,
      appointmentId,
      assignedUserId: userId,
      dueAt: new Date(Date.now() + 86_400_000),
      status: FollowUpStatus.PENDING,
    },
  });

  const outboundCallId = uuidV7();
  await tx.outboundCall.create({
    data: {
      id: outboundCallId,
      organisationId,
      patientId,
      dedupeKey: `dedupe-${suffix}`,
      kind: 'reminder',
      status: OutboundCallStatus.QUEUED,
      scheduledAt: new Date(Date.now() + 3_600_000),
    },
  });

  const forwardingScheduleId = uuidV7();
  await tx.forwardingSchedule.create({
    data: {
      id: forwardingScheduleId,
      organisationId,
      weekday: Weekday.MONDAY,
      startAtMinute: 18 * 60,
      endAtMinute: 22 * 60,
    },
  });

  const forwardingEventId = uuidV7();
  await tx.forwardingEvent.create({
    data: {
      id: forwardingEventId,
      organisationId,
      scheduleId: forwardingScheduleId,
      deviceId,
      outcome: 'applied',
    },
  });

  // A platform user plus a support session, so the isolation suite has a row in
  // support_sessions for both organisations. Without one, every assertion on that table
  // would pass while proving nothing.
  const platformUserId = uuidV7();
  await tx.user.create({
    data: {
      id: platformUserId,
      // NULL: the CHECK constraint requires a platform role to have no organisation.
      organisationId: null,
      email: `platform.${label.toLowerCase()}.${suffix}@test.invalid`,
      passwordHash: 'not-a-real-hash',
      fullName: `Platform ${label}`,
      role: Role.INTERNAL_ADMIN,
    },
  });

  const supportSessionId = uuidV7();
  await tx.supportSession.create({
    data: {
      id: supportSessionId,
      organisationId,
      platformUserId,
      reason: `Fixture support session for ${label}`,
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });

  return {
    organisationId,
    patientPhone: `+9188${suffix}`,
    ids: {
      organisations: organisationId,
      users: userId,
      phone_numbers: clinicLineId,
      voice_agents: voiceAgentId,
      devices: deviceId,
      device_sims: deviceSimId,
      ai_hours: aiHoursId,
      clinic_ai_hours: clinicAiHoursId,
      clinic_ai_hours_phones: clinicAiHoursPhoneId,
      clinic_ai_hours_sim_exclusions: clinicAiHoursSimExclusionId,
      pairing_codes: pairingCodeId,
      notifications: notificationId,
      audit_logs: auditLogId,
      clinic_hours: clinicHoursId,
      clinic_profiles: clinicProfileId,
      clinic_booking_policies: clinicBookingPolicyId,
      clinic_agent_profiles: clinicAgentProfileId,
      clinic_telephony: clinicTelephonyId,
      clinic_faqs: clinicFaqId,
      doctors: doctorId,
      doctor_working_hours: workingHoursId,
      doctor_time_off: timeOffId,
      services: serviceId,
      support_sessions: supportSessionId,
      doctor_services: doctorServiceId,
      patients: patientId,
      appointments: appointmentId,
      calls: callId,
      call_transcript_turns: callTranscriptTurnId,
      webhook_events: webhookEventId,
      prescriptions: prescriptionId,
      prescription_items: prescriptionItemId,
      patient_reports: patientReportId,
      visit_charges: visitChargeId,
      visit_charge_revisions: visitChargeRevisionId,
      visit_charge_revision_lines: visitChargeRevisionLineId,
      follow_ups: followUpId,
      outbound_calls: outboundCallId,
      forwarding_schedules: forwardingScheduleId,
      forwarding_events: forwardingEventId,
    },
  };
};
