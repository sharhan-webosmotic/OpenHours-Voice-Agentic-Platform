import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { pickDate } from '../../test-support/datePicker';
import { DateField } from './DatePicker';

const TODAY = '2026-12-03';

/** The field with its value held, as a form holds it. */
const Held = ({
  initial = '',
  min,
  max,
  hint,
  error,
  onChange = () => undefined,
}: {
  readonly initial?: string;
  readonly min?: string;
  readonly max?: string;
  readonly hint?: string;
  readonly error?: string;
  readonly onChange?: (next: string) => void;
}) => {
  const [value, setValue] = useState(initial);
  return (
    <DateField
      label="Appointment date"
      value={value}
      today={TODAY}
      min={min}
      max={max}
      hint={hint}
      error={error}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
};

const field = (): HTMLElement => screen.getByLabelText('Appointment date');

const open = async (): Promise<HTMLElement> => {
  await userEvent.click(field());
  return screen.findByRole('dialog', { name: 'Appointment date: choose a date' });
};

const day = (name: string): HTMLElement => screen.getByRole('button', { name });

describe('the date picker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens on today, marked, with focus on it', async () => {
    render(<Held />);
    expect(field()).toHaveTextContent('Choose a date');

    const calendar = await open();

    expect(
      within(calendar).getByRole('button', { name: 'December 2026, choose month and year' }),
    ).toBeInTheDocument();
    expect(day('3 December 2026')).toHaveAttribute('aria-current', 'date');
    expect(day('3 December 2026')).toHaveFocus();
    expect(
      within(calendar)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);
  });

  it('chooses a clicked day, closes, and returns focus to the field', async () => {
    const onChange = vi.fn();
    render(<Held onChange={onChange} />);

    await open();
    await userEvent.click(day('17 December 2026'));

    expect(onChange).toHaveBeenCalledWith('2026-12-17');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(field()).toHaveTextContent('17 Dec 2026');
    expect(field()).toHaveFocus();

    await open();
    expect(screen.getByRole('gridcell', { selected: true })).toHaveTextContent('17');
    expect(day('17 December 2026')).toHaveFocus();
  });

  it('moves by day, week, month and to the week ends from the keyboard', async () => {
    const onChange = vi.fn();
    render(<Held onChange={onChange} />);
    await open();

    await userEvent.keyboard('{ArrowRight}');
    expect(day('4 December 2026')).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(day('11 December 2026')).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}{ArrowLeft}');
    expect(day('3 December 2026')).toHaveFocus();
    await userEvent.keyboard('{PageDown}');
    expect(day('3 January 2027')).toHaveFocus();
    expect(
      screen.getByRole('button', { name: 'January 2027, choose month and year' }),
    ).toBeInTheDocument();
    await userEvent.keyboard('{Home}');
    expect(day('28 December 2026')).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(day('3 January 2027')).toHaveFocus();
    await userEvent.keyboard('{PageUp}{PageUp}');
    expect(day('3 November 2026')).toHaveFocus();
    await userEvent.keyboard('{Enter}');

    expect(onChange).toHaveBeenCalledWith('2026-11-03');
    expect(field()).toHaveFocus();
  });

  it('closes on Escape without choosing, and the Escape goes no further', async () => {
    const onChange = vi.fn();
    const outer = vi.fn();
    document.addEventListener('keydown', outer, true);
    render(<Held initial="2026-11-20" onChange={onChange} />);

    await open();
    await userEvent.keyboard('{ArrowRight}{Escape}');
    document.removeEventListener('keydown', outer, true);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(field()).toHaveFocus();
    expect(field()).toHaveTextContent('20 Nov 2026');
    expect(outer.mock.calls.some(([event]) => (event as KeyboardEvent).key === 'Escape')).toBe(
      false,
    );
  });

  it('keeps Tab inside the calendar', async () => {
    render(<Held />);
    await open();

    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    expect(screen.getByRole('button', { name: 'Next month' })).toHaveFocus();
    await userEvent.tab();
    expect(day('3 December 2026')).toHaveFocus();
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Today' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Previous month' })).toHaveFocus();
  });

  it('offers no day before the minimum', async () => {
    const onChange = vi.fn();
    render(<Held min={TODAY} onChange={onChange} />);
    await open();

    expect(day('2 December 2026')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
    await userEvent.click(day('2 December 2026'));
    expect(onChange).not.toHaveBeenCalled();

    await userEvent.keyboard('{ArrowLeft}');
    expect(day('3 December 2026')).toHaveFocus();
  });

  it('offers no day after the maximum, and jumps by year and month to a birth date', async () => {
    const onChange = vi.fn();
    render(<Held max={TODAY} onChange={onChange} />);
    await open();

    expect(day('4 December 2026')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Today' })).toBeEnabled();
    await userEvent.keyboard('{Escape}');

    await pickDate(field(), '1960-06-14');

    expect(onChange).toHaveBeenLastCalledWith('1960-06-14');
    expect(field()).toHaveTextContent('14 Jun 1960');
  });

  it('chooses today, and clears', async () => {
    const onChange = vi.fn();
    render(<Held initial="2026-11-20" onChange={onChange} />);

    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(onChange).toHaveBeenLastCalledWith(TODAY);

    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(field()).toHaveTextContent('Choose a date');
    expect(field()).toHaveFocus();
  });

  it('describes the field with its hint and its error', () => {
    render(<Held hint="Optional." error="Choose a later date." />);

    expect(field()).toHaveAccessibleDescription('Optional. Choose a later date.');
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a later date.');
  });
});
