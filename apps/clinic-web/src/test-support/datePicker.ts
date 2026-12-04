import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { formatLongDay, formatMonthName, monthOf } from '../lib/clinicTime';

/**
 * Chooses a day in a `DatePicker` the way a person does: open it, jump to the year and the
 * month from the heading, and click the day.
 *
 * The form tests used to type a string into the native date input. The picker has no text to
 * type into, so this is the one place that knows how a day is reached, and every form test
 * goes through it rather than repeating five clicks.
 */
export const pickDate = async (trigger: HTMLElement, day: string): Promise<void> => {
  const { year, month } = monthOf(day);
  await userEvent.click(trigger);
  const calendar = await screen.findByRole('dialog', { name: /choose a date/ });
  await userEvent.click(within(calendar).getByRole('button', { name: /choose month and year/ }));
  await userEvent.click(within(calendar).getByRole('button', { name: String(year) }));
  await userEvent.click(
    within(calendar).getByRole('button', { name: `${formatMonthName(month)} ${String(year)}` }),
  );
  await userEvent.click(within(calendar).getByRole('button', { name: formatLongDay(day) }));
};
