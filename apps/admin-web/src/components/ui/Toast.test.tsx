import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_TOASTS, SUCCESS_TOAST_MS, ToastProvider, useToast } from './Toast';

const Trigger = () => {
  const toast = useToast();

  return (
    <>
      <button
        type="button"
        onClick={() => {
          toast.success('Service added');
        }}
      >
        Succeed
      </button>
      <button
        type="button"
        onClick={() => {
          toast.error('That time was just taken.');
        }}
      >
        Fail
      </button>
      {Array.from({ length: MAX_TOASTS + 1 }, (_, index) => (
        <button
          key={index}
          type="button"
          onClick={() => {
            toast.success(`Saved ${String(index + 1)}`);
          }}
        >
          {`Save ${String(index + 1)}`}
        </button>
      ))}
    </>
  );
};

const setup = () => {
  render(
    <ToastProvider>
      <Trigger />
    </ToastProvider>,
  );
  return within(screen.getByRole('region', { name: 'Notifications' }));
};

// Fake timers with fireEvent, because user-event's own delays would wait on the frozen clock.
const click = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
};

describe('Toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('announces a success politely and an error assertively, each with a text label', () => {
    const region = setup();
    click('Succeed');
    click('Fail');

    const success = region.getByText('Service added');
    const failure = region.getByText('That time was just taken.');
    expect(success).toHaveTextContent('Done: Service added');
    expect(failure).toHaveTextContent('Error: That time was just taken.');
    expect(success.closest('[aria-live]')).toHaveAttribute('aria-live', 'polite');
    expect(failure.closest('[aria-live]')).toHaveAttribute('aria-live', 'assertive');
  });

  it('closes a success after five seconds, and keeps an error until it is dismissed', () => {
    const region = setup();
    click('Succeed');
    click('Fail');

    act(() => {
      vi.advanceTimersByTime(SUCCESS_TOAST_MS);
    });

    expect(region.queryByText('Service added')).not.toBeInTheDocument();
    expect(region.getByText('That time was just taken.')).toBeInTheDocument();

    fireEvent.click(region.getByRole('button', { name: 'Dismiss notification' }));
    expect(region.queryByText('That time was just taken.')).not.toBeInTheDocument();
  });

  it('holds a success open while the pointer is on it', () => {
    const region = setup();
    click('Succeed');

    fireEvent.mouseEnter(region.getByText('Service added'));
    act(() => {
      vi.advanceTimersByTime(SUCCESS_TOAST_MS * 2);
    });
    expect(region.getByText('Service added')).toBeInTheDocument();

    fireEvent.mouseLeave(region.getByText('Service added'));
    act(() => {
      vi.advanceTimersByTime(SUCCESS_TOAST_MS);
    });
    expect(region.queryByText('Service added')).not.toBeInTheDocument();
  });

  it('shows at most three, dropping the oldest', () => {
    const region = setup();

    for (let index = 1; index <= MAX_TOASTS + 1; index += 1) {
      click(`Save ${String(index)}`);
    }

    expect(region.queryByText('Saved 1')).not.toBeInTheDocument();
    expect(region.getAllByRole('button', { name: 'Dismiss notification' })).toHaveLength(
      MAX_TOASTS,
    );
  });

  it('shows the same sentence once when it is raised twice', () => {
    const region = setup();
    click('Succeed');
    click('Succeed');

    expect(region.getAllByText('Service added')).toHaveLength(1);
  });

  it('refuses to be used outside its provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() => render(<Trigger />)).toThrow(/outside ToastProvider/);
  });
});
