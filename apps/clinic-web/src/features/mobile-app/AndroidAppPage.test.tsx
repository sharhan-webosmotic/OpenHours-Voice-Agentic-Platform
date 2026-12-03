import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AndroidAppPage } from './AndroidAppPage';

vi.mock('../../config', () => ({ config: {} }));

describe('the Android download', () => {
  it('links to the configured APK', () => {
    const apkUrl = 'https://downloads.example.test/clinicai.apk';
    render(<AndroidAppPage apkUrl={apkUrl} />);

    const download = screen.getByRole('link', { name: 'Download Android APK' });
    expect(download).toHaveAttribute('href', apkUrl);
    expect(download).toHaveAttribute('download');
  });

  it('shows that the download is unavailable when no release is configured', () => {
    render(<AndroidAppPage />);

    expect(screen.queryByRole('link', { name: 'Download Android APK' })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'The Android download is currently unavailable.',
    );
  });
});
