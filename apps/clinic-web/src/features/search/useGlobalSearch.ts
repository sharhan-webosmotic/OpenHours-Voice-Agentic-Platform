import { useEffect, useState } from 'react';
import { useClinicTimeZone } from '../clinic/api';
import { useAppointmentsQuery } from '../appointments/api';
import { useCallsQuery } from '../calls/api';
import { usePatientsQuery } from '../patients/api';
import { formatDate, formatTime } from '../../lib/clinicTime';
import { formatPhone } from '../../lib/phone';
import { useCan } from '../../lib/useCan';

/**
 * The top bar's search: three existing list searches run side by side, no new endpoint.
 *
 * EACH GROUP RUNS ONLY FOR A ROLE THAT MAY READ IT. `useCan` is cosmetic (the API refuses
 * the rest), but skipping the query keeps a 403 from showing up as a failed group.
 *
 * CALLS ONLY WITH DIGITS. The call search matches the caller's number and nothing else, and
 * ignores a term with fewer than two digits, so a name sent there would come back as every
 * call. Patients and appointments match a name or a number.
 */

export type SearchHit = {
  readonly id: string;
  readonly to: string;
  readonly title: string;
  readonly detail: string;
};

export type SearchGroup = {
  readonly key: 'patients' | 'appointments' | 'calls';
  readonly label: string;
  readonly hits: readonly SearchHit[];
  readonly loading: boolean;
  readonly failed: boolean;
};

/** The shortest term worth searching. One letter would list most of the clinic. */
const MIN_TERM = 2;
const PER_GROUP = 5;

const digitCount = (term: string): number => term.replace(/[^\d]/g, '').length;

const useDebounced = (value: string, ms: number): string => {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [value, ms]);
  return debounced;
};

export const useGlobalSearch = (
  input: string,
): {
  readonly term: string;
  readonly groups: readonly SearchGroup[];
  /** The role may search calls, and the term has too few digits for that search. */
  readonly callsNeedDigits: boolean;
} => {
  // 300ms, as the patient and appointment lists use.
  const term = useDebounced(input.trim(), 300);
  const active = term.length >= MIN_TERM;
  const timeZone = useClinicTimeZone();

  const canPatients = useCan('patients', 'read');
  const canAppointments = useCan('appointments', 'read');
  const canCalls = useCan('call_history', 'read');
  const callsApply = canCalls && digitCount(term) >= 2;

  const patients = usePatientsQuery(
    { q: term, limit: PER_GROUP },
    { skip: !active || !canPatients },
  );
  const appointments = useAppointmentsQuery(
    { q: term, limit: PER_GROUP },
    { skip: !active || !canAppointments },
  );
  const calls = useCallsQuery({ q: term, limit: PER_GROUP }, { skip: !active || !callsApply });

  const groups: SearchGroup[] = [];

  if (canPatients) {
    groups.push({
      key: 'patients',
      label: 'Patients',
      loading: patients.isFetching,
      failed: patients.isError,
      hits: (patients.data?.items ?? []).map((patient) => ({
        id: patient.id,
        to: `/patients/${patient.id}`,
        title: patient.fullName ?? 'Patient',
        detail: patient.phone === null ? '' : formatPhone(patient.phone),
      })),
    });
  }

  if (canAppointments) {
    groups.push({
      key: 'appointments',
      label: 'Appointments',
      loading: appointments.isFetching,
      failed: appointments.isError,
      hits: (appointments.data?.items ?? []).map((appointment) => ({
        id: appointment.id,
        to: `/appointments?open=${appointment.id}`,
        title: appointment.patient.fullName ?? 'Patient',
        detail: `${formatDate(appointment.startAt, timeZone)}, ${formatTime(appointment.startAt, timeZone)} with ${appointment.doctor.fullName}`,
      })),
    });
  }

  if (callsApply) {
    groups.push({
      key: 'calls',
      label: 'Calls',
      loading: calls.isFetching,
      failed: calls.isError,
      hits: (calls.data?.items ?? []).map((call) => {
        const when = call.startedAt ?? call.createdAt;
        return {
          id: call.id,
          to: `/calls?open=${call.id}`,
          title:
            call.patient?.fullName ??
            (call.fromE164 === null ? 'Unknown caller' : formatPhone(call.fromE164)),
          detail: `${formatDate(when, timeZone)}, ${formatTime(when, timeZone)}`,
        };
      }),
    });
  }

  return { term: active ? term : '', groups, callsNeedDigits: canCalls && !callsApply };
};
