import type {
  BookingPolicyInput,
  ClinicHoursInput,
  DoctorInput,
  ServiceInput,
  UpdateClinicProfileInput,
  UpdateDoctorInput,
} from '@clinicai/shared';
import { api } from './api';

/**
 * What a clinic sets on its own dashboard, for the screens in `features/clinics/dashboard`.
 *
 * THE SAME RECORDS AND THE SAME ENDPOINTS as the clinic dashboard's settings, services and
 * doctors, so there is no second copy to disagree with.
 */

const pathOf = (clinicId: string, rest: string): string =>
  `/api/v1/organisations/${clinicId}/${rest}`;

type ForClinic<T> = { readonly clinicId: string } & T;

const clinicChanged = (_result: unknown, _error: unknown, { clinicId }: ForClinic<unknown>) => [
  { type: 'Clinic' as const, id: clinicId },
];

const dashboardEndpoints = api.injectEndpoints({
  endpoints: (build) => ({
    updateProfile: build.mutation<void, ForClinic<{ readonly input: UpdateClinicProfileInput }>>({
      query: ({ clinicId, input }) => ({
        path: pathOf(clinicId, 'profile'),
        method: 'PUT',
        body: input,
      }),
      invalidatesTags: clinicChanged,
    }),
    replaceHours: build.mutation<void, ForClinic<{ readonly input: ClinicHoursInput }>>({
      query: ({ clinicId, input }) => ({
        path: pathOf(clinicId, 'hours'),
        method: 'PUT',
        body: input,
      }),
      invalidatesTags: clinicChanged,
    }),
    updateBookingPolicy: build.mutation<void, ForClinic<{ readonly input: BookingPolicyInput }>>({
      query: ({ clinicId, input }) => ({
        path: pathOf(clinicId, 'booking-policy'),
        method: 'PUT',
        body: input,
      }),
      invalidatesTags: clinicChanged,
    }),

    createService: build.mutation<
      { readonly serviceId: string },
      ForClinic<{ readonly input: ServiceInput }>
    >({
      query: ({ clinicId, input }) => ({
        path: pathOf(clinicId, 'services'),
        method: 'POST',
        body: input,
      }),
      invalidatesTags: clinicChanged,
    }),
    updateService: build.mutation<
      void,
      ForClinic<{ readonly serviceId: string; readonly input: Partial<ServiceInput> }>
    >({
      query: ({ clinicId, serviceId, input }) => ({
        path: pathOf(clinicId, `services/${serviceId}`),
        method: 'PATCH',
        body: input,
      }),
      invalidatesTags: clinicChanged,
    }),

    createDoctor: build.mutation<
      { readonly doctorId: string },
      ForClinic<{ readonly input: DoctorInput }>
    >({
      query: ({ clinicId, input }) => ({
        path: pathOf(clinicId, 'doctors'),
        method: 'POST',
        body: input,
      }),
      invalidatesTags: clinicChanged,
    }),
    updateDoctor: build.mutation<
      void,
      ForClinic<{ readonly doctorId: string; readonly input: UpdateDoctorInput }>
    >({
      query: ({ clinicId, doctorId, input }) => ({
        path: pathOf(clinicId, `doctors/${doctorId}`),
        method: 'PATCH',
        body: input,
      }),
      invalidatesTags: clinicChanged,
    }),
    /** One doctor's working week, all seven weekdays. */
    doctorHours: build.query<ClinicHoursInput, ForClinic<{ readonly doctorId: string }>>({
      query: ({ clinicId, doctorId }) => ({ path: pathOf(clinicId, `doctors/${doctorId}/hours`) }),
      providesTags: (_result, _error, { doctorId }) => [{ type: 'DoctorHours', id: doctorId }],
    }),
    replaceDoctorHours: build.mutation<
      void,
      ForClinic<{ readonly doctorId: string; readonly input: ClinicHoursInput }>
    >({
      query: ({ clinicId, doctorId, input }) => ({
        path: pathOf(clinicId, `doctors/${doctorId}/hours`),
        method: 'PUT',
        body: input,
      }),
      invalidatesTags: (_result, _error, { doctorId }) => [{ type: 'DoctorHours', id: doctorId }],
    }),
  }),
});

export const {
  useUpdateProfileMutation,
  useReplaceHoursMutation,
  useUpdateBookingPolicyMutation,
  useCreateServiceMutation,
  useUpdateServiceMutation,
  useCreateDoctorMutation,
  useUpdateDoctorMutation,
  useDoctorHoursQuery,
  useReplaceDoctorHoursMutation,
} = dashboardEndpoints;
