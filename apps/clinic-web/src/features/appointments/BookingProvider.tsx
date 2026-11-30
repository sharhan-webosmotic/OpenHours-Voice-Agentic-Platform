import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { isClinicDay, type ClinicDay } from '@clinicai/shared';
import { BookingForm } from './BookingForm';

/**
 * THE BOOKING SHEET, ONCE, FOR EVERY SCREEN (2026-11-30).
 *
 * It used to live on the appointments page, so every "New Appointment", "Book" or free time
 * elsewhere first took the receptionist to that page and opened it there: the overview, a
 * patient's profile or the call log was left behind mid-task. It is now mounted by the shell,
 * over whichever screen is open, and `useBooking()` opens it from anywhere.
 *
 * A `?book=1` LINK STILL WORKS, on any page and on every visit, so a bookmark or an old link
 * opens the sheet where it lands. It reads `date`, `doctorId`, `serviceId`, `startAt` and
 * `patientId`, and clears the booking-only ones. `patientId` and `date` stay, because the
 * appointments page also filters its list by them.
 */

/** What the sheet opens on. Every part is optional: an empty start is a blank sheet. */
export type BookingStart = {
  readonly day?: ClinicDay | undefined;
  readonly patientId?: string | undefined;
  /** The doctor to open on when no slot was picked. */
  readonly doctorId?: string | undefined;
  /** A follow-up booked from a visit, which the sheet says in its heading. */
  readonly purpose?: 'new' | 'follow-up' | undefined;
  /** A free time picked elsewhere: the doctor, the service and the instant. */
  readonly slot?:
    { readonly doctorId: string; readonly serviceId: string; readonly startAt: string } | undefined;
};

type OpenBooking = (start?: BookingStart) => void;

const BookingContext = createContext<OpenBooking | undefined>(undefined);

const BOOKING_ONLY_PARAMS = ['book', 'doctorId', 'serviceId', 'startAt'] as const;

const startFrom = (params: URLSearchParams): BookingStart => {
  const date = params.get('date') ?? '';
  const patientId = params.get('patientId');
  const doctorId = params.get('doctorId');
  const serviceId = params.get('serviceId');
  const startAt = params.get('startAt');

  return {
    ...(isClinicDay(date) ? { day: date } : {}),
    ...(patientId === null ? {} : { patientId }),
    ...(doctorId !== null && serviceId !== null && startAt !== null
      ? { slot: { doctorId, serviceId, startAt } }
      : {}),
  };
};

export const BookingProvider = ({ children }: { readonly children: ReactNode }) => {
  const [params, setParams] = useSearchParams();
  const [start, setStart] = useState<BookingStart | undefined>(undefined);
  /**
   * A new sheet per opening. The form keeps its own choices, and reopening must not show the
   * last booking's patient and time.
   */
  const [opening, setOpening] = useState(0);

  const open = useCallback<OpenBooking>((next = {}) => {
    setStart(next);
    setOpening((count) => count + 1);
  }, []);

  const fromLink = params.get('book') === '1';

  useEffect(() => {
    if (!fromLink) {
      return;
    }
    // A sheet already open is left as it is: a second click must not throw away its choices.
    setStart((current) => current ?? startFrom(params));
    const next = new URLSearchParams(params);
    for (const key of BOOKING_ONLY_PARAMS) {
      next.delete(key);
    }
    setParams(next, { replace: true });
  }, [fromLink, params, setParams]);

  return (
    <BookingContext.Provider value={open}>
      {children}
      {start !== undefined && (
        <BookingForm
          key={opening}
          initialPatientId={start.patientId}
          initialDate={start.day}
          initialSlot={start.slot}
          initialDoctorId={start.doctorId}
          purpose={start.purpose}
          onClose={() => {
            setStart(undefined);
          }}
        />
      )}
    </BookingContext.Provider>
  );
};

/** Opens the booking sheet over the current screen. */
export const useBooking = (): OpenBooking => {
  const open = useContext(BookingContext);

  if (open === undefined) {
    throw new Error('useBooking is used outside BookingProvider, which the app shell mounts');
  }

  return open;
};
