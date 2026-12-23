import {
  DASHBOARD_PATHS,
  toQueryString,
  type AgendaQuery,
  type AgendaResult,
  type AppointmentListPage,
  type AppointmentListQuery,
  type AppointmentView,
  type AvailabilityQuery,
  type AvailabilityResult,
  type BookingResult,
  type AppointmentEditResult,
  type PrescriptionFileUrl,
  type CompletedVisit,
  type PrescriptionUploadResult,
  type VisitChargesHistory,
} from '@clinicai/api-client';
import type {
  AppointmentStatus,
  CompleteVisitInput,
  VisitChargesInput,
  CancelAppointmentInput,
  CorrectAppointmentInput,
  CreateAppointmentInput,
  EditAppointmentInput,
  RescheduleAppointmentInput,
} from '@clinicai/shared';
import { api } from '../../lib/api';

/**
 * Appointment endpoints, injected into the one RTK Query service (D-015).
 *
 * ─── WHY EVERY WRITE INVALIDATES AVAILABILITY ───────────────────────────────────
 *
 * Booking, rescheduling, cancelling and confirming all change which slots are free, and the
 * booking form is usually still open when one of them lands. Without the invalidation the
 * user would be offered the slot they just took. Cancelling matters just as much in the
 * other direction: the freed slot has to come back.
 *
 * `Agenda` is its own tag rather than part of `Appointment`, because the agenda is a
 * different shape of the same data: counts per status over a range. A list refetch does not
 * update a count, and a month view that disagrees with the list under it is worse than one
 * that is briefly empty.
 */

export const appointmentsApi = api.injectEndpoints({
  endpoints: (build) => ({
    appointments: build.query<AppointmentListPage, AppointmentListQuery>({
      query: (filters) => ({ path: `${DASHBOARD_PATHS.appointments}${toQueryString(filters)}` }),
      providesTags: (result) => [
        { type: 'Appointment' as const, id: 'LIST' },
        ...(result?.items ?? []).map((item) => ({ type: 'Appointment' as const, id: item.id })),
      ],
    }),

    appointment: build.query<AppointmentView, string>({
      query: (appointmentId) => ({ path: DASHBOARD_PATHS.appointment(appointmentId) }),
      providesTags: (_result, _error, appointmentId) => [
        { type: 'Appointment' as const, id: appointmentId },
      ],
    }),

    agenda: build.query<AgendaResult, AgendaQuery>({
      query: (filters) => ({ path: `${DASHBOARD_PATHS.agenda}${toQueryString(filters)}` }),
      providesTags: [{ type: 'Agenda' as const, id: 'RANGE' }],
    }),

    availability: build.query<AvailabilityResult, AvailabilityQuery>({
      query: (filters) => ({ path: `${DASHBOARD_PATHS.availability}${toQueryString(filters)}` }),
      providesTags: [{ type: 'Availability' as const, id: 'DAY' }],
      /**
       * Five seconds, not the service's thirty.
       *
       * A slot list is the most perishable thing the API returns: the voice agent books into
       * the same calendar while somebody is choosing from it. Thirty seconds of cache here
       * means being offered a time that was taken half a minute ago, and the booking is then
       * refused by the exclusion constraint with a message the user cannot act on.
       */
      keepUnusedDataFor: 5,
    }),

    book: build.mutation<
      BookingResult,
      { readonly input: CreateAppointmentInput; readonly idempotencyKey: string }
    >({
      query: ({ input, idempotencyKey }) => ({
        path: DASHBOARD_PATHS.appointments,
        method: 'POST',
        body: input,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
      invalidatesTags: [
        { type: 'Appointment', id: 'LIST' },
        { type: 'Agenda', id: 'RANGE' },
        { type: 'Availability', id: 'DAY' },
        // The patient's profile shows their appointment history.
        { type: 'Patient', id: 'LIST' },
      ],
    }),

    reschedule: build.mutation<
      BookingResult,
      { readonly appointmentId: string; readonly input: RescheduleAppointmentInput }
    >({
      query: ({ appointmentId, input }) => ({
        path: DASHBOARD_PATHS.reschedule(appointmentId),
        method: 'POST',
        body: input,
      }),
      invalidatesTags: (_result, _error, { appointmentId }) => [
        { type: 'Appointment', id: appointmentId },
        { type: 'Appointment', id: 'LIST' },
        { type: 'Agenda', id: 'RANGE' },
        { type: 'Availability', id: 'DAY' },
        { type: 'Patient', id: 'LIST' },
      ],
    }),

    /**
     * Edits an upcoming appointment (D-046). A move inside it makes a new appointment, so it
     * invalidates what a reschedule does, and the screen follows the id the answer names.
     */
    edit: build.mutation<
      AppointmentEditResult,
      { readonly appointmentId: string; readonly input: EditAppointmentInput }
    >({
      query: ({ appointmentId, input }) => ({
        path: DASHBOARD_PATHS.appointment(appointmentId),
        method: 'PATCH',
        body: input,
      }),
      invalidatesTags: (_result, _error, { appointmentId }) => [
        { type: 'Appointment', id: appointmentId },
        { type: 'Appointment', id: 'LIST' },
        { type: 'Agenda', id: 'RANGE' },
        { type: 'Availability', id: 'DAY' },
        { type: 'Patient', id: 'LIST' },
      ],
    }),

    /**
     * The owner's correction after the fact (D-046, amended). In place, so the appointment keeps
     * its id; a new patient moves its prescription and follow-ups, so their lists refresh too.
     */
    correct: build.mutation<
      { readonly appointmentId: string },
      { readonly appointmentId: string; readonly input: CorrectAppointmentInput }
    >({
      query: ({ appointmentId, input }) => ({
        path: `${DASHBOARD_PATHS.appointment(appointmentId)}/correction`,
        method: 'POST',
        body: input,
      }),
      invalidatesTags: (_result, _error, { appointmentId }) => [
        { type: 'Appointment', id: appointmentId },
        { type: 'Appointment', id: 'LIST' },
        { type: 'Agenda', id: 'RANGE' },
        { type: 'Patient', id: 'LIST' },
      ],
    }),

    cancel: build.mutation<
      void,
      { readonly appointmentId: string; readonly input: CancelAppointmentInput }
    >({
      query: ({ appointmentId, input }) => ({
        path: DASHBOARD_PATHS.cancel(appointmentId),
        method: 'POST',
        body: input,
      }),
      invalidatesTags: (_result, _error, { appointmentId }) => [
        { type: 'Appointment', id: appointmentId },
        { type: 'Appointment', id: 'LIST' },
        { type: 'Agenda', id: 'RANGE' },
        // The slot is free again, which the booking form must see.
        { type: 'Availability', id: 'DAY' },
        { type: 'Patient', id: 'LIST' },
      ],
    }),

    changeStatus: build.mutation<
      void,
      { readonly appointmentId: string; readonly status: AppointmentStatus }
    >({
      query: ({ appointmentId, status }) => ({
        path: DASHBOARD_PATHS.status(appointmentId),
        method: 'POST',
        body: { status },
      }),
      invalidatesTags: (_result, _error, { appointmentId }) => [
        { type: 'Appointment', id: appointmentId },
        { type: 'Appointment', id: 'LIST' },
        { type: 'Agenda', id: 'RANGE' },
        /**
         * A status change can free a slot (to CANCELLED or NO_SHOW) or keep it held
         * (to CONFIRMED), and the caller does not know which until the server answers. The
         * cheap, always-correct answer is to invalidate either way.
         */
        { type: 'Availability', id: 'DAY' },
      ],
    }),

    /**
     * The prescription photo or PDF for a visit (D-024). Sent as the file itself; nothing is
     * invalidated, because an upload alone changes nothing on screen until the visit is marked.
     */
    uploadPrescription: build.mutation<
      PrescriptionUploadResult,
      { readonly appointmentId: string; readonly file: File }
    >({
      query: ({ appointmentId, file }) => ({
        path: DASHBOARD_PATHS.prescriptionUpload(appointmentId),
        method: 'POST',
        body: file,
      }),
    }),

    completeVisit: build.mutation<
      CompletedVisit,
      { readonly appointmentId: string; readonly input: CompleteVisitInput }
    >({
      query: ({ appointmentId, input }) => ({
        path: DASHBOARD_PATHS.visit(appointmentId),
        method: 'POST',
        body: input,
      }),
      invalidatesTags: (_result, _error, { appointmentId }) => [
        { type: 'Appointment', id: appointmentId },
        { type: 'Appointment', id: 'LIST' },
        { type: 'Agenda', id: 'RANGE' },
        // The patient's profile shows the visit, its prescription and its follow-up.
        { type: 'Patient', id: 'LIST' },
      ],
    }),

    /** Corrects a closed visit's charges and how it was paid (D-031): the whole bill, replaced. */
    updateVisitCharges: build.mutation<
      void,
      { readonly appointmentId: string; readonly input: VisitChargesInput }
    >({
      query: ({ appointmentId, input }) => ({
        path: DASHBOARD_PATHS.visitCharges(appointmentId),
        method: 'PUT',
        body: input,
      }),
      invalidatesTags: (_result, _error, { appointmentId }) => [
        { type: 'Appointment', id: appointmentId },
        { type: 'Appointment', id: 'LIST' },
        // The dashboard's revenue figures count the corrected bill.
        { type: 'Agenda', id: 'RANGE' },
      ],
    }),

    /**
     * Every correction of a closed visit's charges (D-033). Tagged as the appointment, so a
     * correction, which invalidates the appointment, refreshes an open history as well.
     */
    visitChargesHistory: build.query<VisitChargesHistory, string>({
      query: (appointmentId) => ({ path: DASHBOARD_PATHS.visitChargesHistory(appointmentId) }),
      providesTags: (_result, _error, appointmentId) => [
        { type: 'Appointment' as const, id: appointmentId },
      ],
    }),

    /**
     * A short-lived link to a prescription's file. A mutation, not a query: the URL expires in
     * minutes, so it is fetched at the click that opens it and never cached.
     */
    prescriptionFileUrl: build.mutation<PrescriptionFileUrl, string>({
      query: (prescriptionId) => ({ path: DASHBOARD_PATHS.prescriptionFileUrl(prescriptionId) }),
    }),
  }),
});

export const {
  useAppointmentsQuery,
  useAppointmentQuery,
  useAgendaQuery,
  useAvailabilityQuery,
  useBookMutation,
  useRescheduleMutation,
  useEditMutation,
  useCorrectMutation,
  useCancelMutation,
  useChangeStatusMutation,
  useUploadPrescriptionMutation,
  useCompleteVisitMutation,
  useUpdateVisitChargesMutation,
  useVisitChargesHistoryQuery,
  usePrescriptionFileUrlMutation,
} = appointmentsApi;
