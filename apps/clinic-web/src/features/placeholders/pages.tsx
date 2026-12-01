import { PlaceholderPage } from './PlaceholderPage';

/**
 * The screens whose endpoints do not exist yet.
 *
 * ─── WHY THESE ARE NOT MOCKED ───────────────────────────────────────────────────
 *
 * Every one of them has a prototype capture full of plausible numbers: call volumes, revenue
 * estimates, reminder schedules. Rendering those would produce a screen somebody screenshots
 * for a clinic, and a fabricated call count in a clinical product is not a placeholder, it is
 * a false claim about what the agent did. So each screen says what it is for, says that the
 * data does not exist yet, and names what has to land first.
 *
 * Reminders is the one that remains with no API at all (Reports arrived with D-029). Overview, Appointments, Patients,
 * Doctors and Staff, Services and Clinic Settings are built against real endpoints.
 */

export const RemindersPage = () => (
  <PlaceholderPage
    description="Appointment reminders, and when they go out."
    next="Reminders have no tables and no endpoints in the platform yet. They depend on the outbound calling jobs, which arrive after the voice integration, and on a decision about what a clinic may send and when. The schedule shown in the prototype is illustrative and is deliberately not reproduced."
  />
);
