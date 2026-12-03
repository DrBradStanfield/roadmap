// @vitest-environment jsdom
/**
 * US-09 AC15 — a refused connect is SAID, above the widget where every connect
 * path lands, with the way back into the picker. A refusal the user never sees
 * reads as "the connect just did nothing".
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { OPEN_PICKER_EVENT } from '../src/lib/storage-notice';
import { ConnectRefusedNotice } from './connect-refused';

vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../src/lib/server-api', () => ({ trackProductEvent: vi.fn() }));

const STORAGE_FULL = "This browser's storage is full, so your sign-in could not be kept.";
const LOGGED_OFF = 'Sign-in did not finish because this browser was logged off. Please try again.';

afterEach(cleanup);

describe('ConnectRefusedNotice (US-09 AC15)', () => {
  it('shows the refusal, and "Try again" opens the storage picker', () => {
    const opened = vi.fn();
    window.addEventListener(OPEN_PICKER_EVENT, opened);
    const { getByRole, getByText } = render(<ConnectRefusedNotice message="Google Drive was not connected." />);

    expect(getByRole('alert').textContent).toContain('Google Drive was not connected.');
    fireEvent.click(getByText('Try again'));
    expect(opened).toHaveBeenCalledTimes(1);
    window.removeEventListener(OPEN_PICKER_EVENT, opened);
  });

  it('can be dismissed', () => {
    const { getByText, queryByRole } = render(<ConnectRefusedNotice message="x" />);
    fireEvent.click(getByText('Dismiss'));
    expect(queryByRole('alert')).toBeNull();
  });

  it('US-09 AC71: the full-store line has no Try again, since a retry cannot succeed while the store is full; Dismiss stays', () => {
    const { getByRole, queryByText, getByText } = render(<ConnectRefusedNotice message={STORAGE_FULL} />);
    expect(getByRole('alert').textContent).toContain(STORAGE_FULL);
    expect(queryByText('Try again')).toBeNull();
    expect(getByText('Dismiss')).not.toBeNull();
  });

  it('US-09 AC71: every other line keeps its Try again, the log-off line among them', () => {
    for (const message of [LOGGED_OFF, 'Google Drive was not connected.']) {
      const { getByText, unmount } = render(<ConnectRefusedNotice message={message} />);
      expect(getByText('Try again')).not.toBeNull();
      unmount();
    }
  });
});
