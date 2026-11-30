import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary';

/** A child that fails with something a real failure could carry: a patient's details. */
const Broken = (): never => {
  throw new Error('Could not render Test Patient One, +919876543210');
};

describe('the error page', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a calm page with a reload and a way home, and never the error itself', () => {
    // React reports a caught render error to the console; that is not what is under test.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument();
    expect(screen.getByText('Your data is safe')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Back to/ })).toHaveAttribute('href', '/');
    expect(document.body.textContent).not.toContain('Test Patient One');
    expect(document.body.textContent).not.toContain('9876543210');
  });
});
