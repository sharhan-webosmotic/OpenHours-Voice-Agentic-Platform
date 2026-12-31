import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TimePicker } from './TimePicker';

/** The picker with its value held, as the hours editors hold it. */
const Held = ({
  start = '09:00',
  disabled,
  onChange = () => undefined,
}: {
  readonly start?: string;
  readonly disabled?: boolean;
  readonly onChange?: (next: string) => void;
}) => {
  const [value, setValue] = useState(start);
  return (
    <>
      <TimePicker
        label="From"
        value={value}
        disabled={disabled}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
      <button type="button">Elsewhere</button>
    </>
  );
};

const field = () => screen.getByRole('button', { name: 'From' });
const panel = () => screen.queryByRole('group', { name: 'From: hour, minute and AM or PM' });
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

describe('the time picker', () => {
  it('reads as its label, with the time beside it', () => {
    render(<Held start="13:30" />);

    expect(field()).toHaveAccessibleDescription('1:30 PM');
  });

  it('gives the 24-hour time for what was tapped, to the minute', async () => {
    const onChange = vi.fn();
    render(<Held onChange={onChange} />);

    await userEvent.click(field());
    // Opening it only looks: the hours are not changed by being read.
    expect(onChange).not.toHaveBeenCalled();
    await press('PM');
    await press("1 o'clock");
    await press('15 minutes');
    await press('One minute later');

    expect(onChange).toHaveBeenLastCalledWith('13:16');
  });

  it('writes noon and midnight the right way round', async () => {
    const onChange = vi.fn();
    render(<Held start="00:00" onChange={onChange} />);

    expect(field()).toHaveAccessibleDescription('12:00 AM');
    await userEvent.click(field());
    await press('PM');
    expect(onChange).toHaveBeenLastCalledWith('12:00');
  });

  it('closes on Done and on Escape, back on the field', async () => {
    render(<Held />);

    await userEvent.click(field());
    await press('Done');
    expect(panel()).not.toBeInTheDocument();
    expect(field()).toHaveFocus();

    await userEvent.click(field());
    await userEvent.keyboard('{Escape}');
    expect(panel()).not.toBeInTheDocument();
    expect(field()).toHaveFocus();
  });

  it('closes when somebody moves on to something else', async () => {
    render(<Held />);

    await userEvent.click(field());
    expect(panel()).toBeInTheDocument();
    await press('Elsewhere');
    expect(panel()).not.toBeInTheDocument();
  });

  it('stays on a phone screen, whichever side of it the field is on', async () => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(320);
    const at = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');

    for (const left of [30, 170]) {
      at.mockReturnValue(new DOMRect(left, 100, 120, 40));
      const { unmount } = render(<Held />);
      await userEvent.click(field());

      const { style } = panel() as HTMLElement;
      const start = left + Number.parseFloat(style.left);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(start + Number.parseFloat(style.width)).toBeLessThanOrEqual(320);
      unmount();
    }
    vi.restoreAllMocks();
  });

  it('does not open while it is disabled', async () => {
    render(<Held disabled />);

    await userEvent.click(field());
    expect(panel()).not.toBeInTheDocument();
  });
});
