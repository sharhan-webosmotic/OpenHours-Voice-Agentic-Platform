import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TimePicker } from './TimePicker';

/** The picker with its value held, as the booking sheet holds it. */
const Held = ({ onChange }: { readonly onChange: (next: string) => void }) => {
  const [value, setValue] = useState('');
  return (
    <TimePicker
      label="Time of the visit"
      value={value}
      timeZone="Asia/Kolkata"
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
};

const choose = async (): Promise<void> => {
  await userEvent.click(screen.getByRole('button', { name: 'PM' }));
  await userEvent.click(screen.getByRole('button', { name: "1 o'clock" }));
  await userEvent.click(screen.getByRole('button', { name: '15 minutes' }));
  await userEvent.click(screen.getByRole('button', { name: 'One minute later' }));
};

describe('the time picker', () => {
  it('starts an empty picker on the current time when it opens', async () => {
    const onChange = vi.fn();
    render(<Held onChange={onChange} />);

    expect(screen.getByText('Choose a time')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Time of the visit' }));

    expect(onChange).toHaveBeenCalledWith(expect.stringMatching(/^\d{2}:\d{2}$/));
  });

  it('builds an exact time from an hour, a five-minute step, a nudge and PM', async () => {
    const onChange = vi.fn();
    render(<Held onChange={onChange} />);

    await userEvent.click(screen.getByRole('button', { name: 'Time of the visit' }));
    await choose();

    expect(onChange).toHaveBeenLastCalledWith('13:16');
    // Shown as the rest of the sheet writes a time.
    expect(screen.getByRole('button', { name: 'Time of the visit' })).toHaveTextContent('1:16 PM');
  });

  it('reads twelve as noon in the afternoon and midnight in the morning', async () => {
    const onChange = vi.fn();
    render(<Held onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Time of the visit' }));

    await userEvent.click(screen.getByRole('button', { name: 'PM' }));
    await userEvent.click(screen.getByRole('button', { name: "12 o'clock" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.stringMatching(/^12:/));

    await userEvent.click(screen.getByRole('button', { name: 'AM' }));
    expect(onChange).toHaveBeenLastCalledWith(expect.stringMatching(/^00:/));
  });

  it('closes on Done and on Escape, keeping the time', async () => {
    render(<Held onChange={vi.fn()} />);
    const field = screen.getByRole('button', { name: 'Time of the visit' });

    await userEvent.click(field);
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(field).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(field);
    await userEvent.click(screen.getByRole('button', { name: 'PM' }));
    await userEvent.keyboard('{Escape}');
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(field).not.toHaveTextContent('Choose a time');
  });
});
