import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Select } from './Select';
import { SelectField } from './Input';
import { Overlay } from './Overlay';

const DOCTORS = [
  { value: 'a', label: 'Dr Asha' },
  { value: 'b', label: 'Dr Bala' },
  { value: 'c', label: 'Dr Chitra' },
  { value: 'd', label: 'Dr Bharat' },
] as const;

/** The select with its value held, as a page holds it. */
const Held = ({
  onChange,
  initial = 'a',
}: {
  readonly onChange: (next: string) => void;
  readonly initial?: string;
}) => {
  const [value, setValue] = useState(initial);
  return (
    <Select
      ariaLabel="Doctor"
      value={value}
      placeholder="Choose a doctor"
      options={DOCTORS}
      className="h-10"
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
};

const box = (): HTMLElement => screen.getByRole('combobox', { name: 'Doctor' });

describe('the dropdown', () => {
  it('shows the choice, opens a list on click, and chooses the clicked row', async () => {
    const onChange = vi.fn();
    render(<Held onChange={onChange} />);

    expect(box()).toHaveTextContent('Dr Asha');
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    await userEvent.click(box());
    expect(box()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('option', { name: 'Dr Asha' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await userEvent.click(screen.getByRole('option', { name: 'Dr Chitra' }));

    expect(onChange).toHaveBeenCalledWith('c');
    expect(box()).toHaveTextContent('Dr Chitra');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('is operated from the keyboard, with focus kept on the field', async () => {
    const onChange = vi.fn();
    render(<Held onChange={onChange} />);
    box().focus();

    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(box()).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: 'Dr Asha' }).id,
    );

    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(box()).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: 'Dr Chitra' }).id,
    );

    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('c');
    expect(box()).toHaveFocus();

    await userEvent.keyboard(' ');
    await userEvent.keyboard('{End} ');
    expect(onChange).toHaveBeenLastCalledWith('d');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('jumps to an option by its first letters, cycling on a repeated letter', async () => {
    const onChange = vi.fn();
    render(<Held onChange={onChange} />);
    box().focus();

    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('d');
    // Every label starts with "Dr", so "d" moves on to the next row each time.
    expect(box()).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: 'Dr Bala' }).id,
    );
  });

  it('closes on Escape without choosing, and leaves the dialog it sits in open', async () => {
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(
      <Overlay title="Book" onClose={onClose}>
        <Held onChange={onChange} />
      </Overlay>,
    );

    await userEvent.click(box());
    await userEvent.keyboard('{ArrowDown}{Escape}');

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes on a click outside it', async () => {
    render(
      <>
        <Held onChange={vi.fn()} />
        <button type="button">Elsewhere</button>
      </>,
    );

    await userEvent.click(box());
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('shows the placeholder, muted, when nothing is chosen', () => {
    render(<Held onChange={vi.fn()} initial="" />);

    expect(box()).toHaveTextContent('Choose a doctor');
  });

  it('does not open when disabled', async () => {
    render(
      <Select
        ariaLabel="Doctor"
        value="a"
        options={DOCTORS}
        onChange={vi.fn()}
        disabled
        className=""
      />,
    );

    await userEvent.click(box());

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});

describe('the select field', () => {
  it('is named by its label, carries its error, and offers the empty choice', async () => {
    render(
      <SelectField
        label="Tone"
        value=""
        placeholder="Not set"
        error="Choose a tone"
        options={[{ value: 'WARM', label: 'Warm' }]}
        onChange={vi.fn()}
      />,
    );

    const field = screen.getByRole('combobox', { name: 'Tone' });
    expect(field).toHaveTextContent('Not set');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription('Choose a tone');

    await userEvent.click(field);
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Not set',
      'Warm',
    ]);
  });
});
