import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { AppSplash } from './AppSplash';
import { DelayedLoading, Loading } from './Loading';
import { ListSkeleton, PageSkeleton, TableSkeleton } from './Skeleton';

describe('Loading', () => {
  it('announces what is loading, with no words on screen', () => {
    render(<Loading label="Loading the call" />);
    expect(screen.getByRole('status', { name: 'Loading the call' })).toBeInTheDocument();
    expect(screen.queryByText('Loading the call')).not.toBeInTheDocument();
  });

  it('waits before showing anything, so a quick screen change does not flicker', () => {
    vi.useFakeTimers();
    try {
      render(<DelayedLoading label="Loading the page" />);
      expect(screen.queryByRole('status')).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(299);
      });
      expect(screen.queryByRole('status')).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(screen.getByRole('status', { name: 'Loading the page' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('AppSplash', () => {
  it('is the same screen whatever the step, with the step read aloud only', () => {
    const { rerender } = render(<AppSplash label="Restoring your session" />);
    const first = screen.getByRole('status', { name: 'Restoring your session' }).innerHTML;

    rerender(<AppSplash label="Loading ClinicAI" />);
    expect(screen.getByRole('status', { name: 'Loading ClinicAI' }).innerHTML).toBe(first);
    expect(screen.queryByText(/Restoring|Loading/)).not.toBeInTheDocument();
  });
});

describe('skeletons', () => {
  it('are one busy region each, named for what is coming', () => {
    render(<TableSkeleton label="Loading the patients" columns={4} rows={3} />);

    const region = screen.getByRole('status', { name: 'Loading the patients' });
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('keep a list inside a larger shape silent, so the page is announced once', () => {
    render(<PageSkeleton label="Loading the patient" cards={2} />);
    expect(screen.getAllByRole('status')).toHaveLength(1);

    const { container } = render(<ListSkeleton rows={3} />);
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });

  it('announce a list that stands alone', () => {
    render(<ListSkeleton label="Loading the calls" rows={2} />);
    expect(screen.getByRole('status', { name: 'Loading the calls' })).toBeInTheDocument();
  });
});
