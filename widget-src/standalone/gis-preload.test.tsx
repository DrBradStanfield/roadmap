// @vitest-environment jsdom
/**
 * US-09 AC30: "Sign in to Google Drive again" from the top bar, through the real
 * GoogleDriveAdapter and the real GIS loader; only the Google script itself is
 * stood in for. A script that loads after the click can outlast the click's
 * user activation and the popup is blocked, so GIS loads when the bar mounts,
 * and a click that still beats it says so instead of starting a doomed popup.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, fireEvent, cleanup } from '@testing-library/react';

vi.mock('./google-config', () => ({
  googleDriveConfig: () => ({ clientId: 'test-client', redirectUri: 'http://localhost/', exchangeUrl: 'http://localhost/x', scope: 'https://www.googleapis.com/auth/drive.file' }),
}));
vi.mock('../src/lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('./reminders', () => ({ remindersSupported: () => false }));
vi.mock('./reminders-control', () => ({ RemindersControl: () => null }));
vi.mock('./connect', async (original) => ({
  ...(await original<typeof import('./connect')>()),
  liftLocalInto: vi.fn(),
  rememberSignIn: vi.fn(() => true),
}));

import { GIS_LOADING, StorageBar, SyncControl } from './sync-control';
import { GIS_FAILED, gisTransition } from '../src/storage/drive-gis';
import { bootSignIn, resetSignIn } from '../src/storage/sign-in-state';
import { resetSwitchFlow } from './switch-flow';

// The GIS loader polls for window.google every 50 ms for up to 10 s, and the
// script never arrives here. On real timers those polls outlive the file and
// fire after jsdom has gone ("window is not defined", flaky in CI), so they run
// on fake timers and are dropped after each test.
beforeEach(() => {
  vi.useFakeTimers();
  resetSignIn();
  bootSignIn({ kind: 'signedOut', provider: 'google-drive' }); // the load's answer (US-09 AC48)
});

afterEach(() => {
  cleanup();
  vi.advanceTimersByTime(10_050);
  vi.clearAllTimers();
  vi.useRealTimers();
  resetSwitchFlow(); // a reconnect a test started holds the one move, which outlives the test
  vi.unstubAllGlobals();
  delete (window as unknown as { google?: unknown }).google;
  document.querySelectorAll('script[src*="gsi/client"]').forEach((s) => s.remove());
});

const bar = () => document.querySelector('button.action-btn-small') as HTMLButtonElement;

describe('US-09 AC30 — the Drive popup opens inside the click', () => {
  it('starts loading GIS as soon as the bar shows the Drive reconnect', () => {
    render(<StorageBar backend="local" />);
    expect(bar().textContent).toBe('Sign in to Google Drive again');
    expect(document.querySelector('script[src="https://accounts.google.com/gsi/client"]')).not.toBeNull();
  });

  it('a click before GIS has loaded says so and opens nothing; once loaded, the next click asks Google at once', () => {
    render(<StorageBar backend="local" />);
    fireEvent.click(bar());
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(GIS_LOADING);

    // The Google script arrives.
    const requestAccessToken = vi.fn();
    const initTokenClient = vi.fn(() => ({ requestAccessToken }));
    (window as unknown as { google: unknown }).google = { accounts: { oauth2: { initTokenClient } } };

    fireEvent.click(bar());
    // Synchronously, inside the click: no await between the tap and the popup.
    expect(initTokenClient).toHaveBeenCalledWith(expect.objectContaining({ client_id: 'test-client' }));
    expect(requestAccessToken).toHaveBeenCalledTimes(1);
  });

  it('a Google script that failed to load is fetched again by the next tap, not waited on forever (US-09 AC30a)', () => {
    // The bar shows "Sign in to Google Drive again" because Drive could not be
    // reached at page load, which is when the preload is most likely to fail.
    render(<StorageBar backend="local" />);
    const failed = document.querySelector('script[src*="gsi/client"]')!;
    act(() => { failed.dispatchEvent(new Event('error')); }); // the network was down

    // The network is back. The tap still beats the new load, so it says so...
    fireEvent.click(bar());
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(GIS_LOADING);
    // ...but it has asked for the script again, in place of the dead one.
    const scripts = document.querySelectorAll('script[src="https://accounts.google.com/gsi/client"]');
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).not.toBe(failed);

    // A second failure is fetched again too: every tap can recover, not one.
    act(() => { scripts[0].dispatchEvent(new Event('error')); });
    fireEvent.click(bar());
    const again = document.querySelectorAll('script[src*="gsi/client"]');
    expect(again).toHaveLength(1);
    expect(again[0]).not.toBe(scripts[0]);
  });

  it('a script still loading is not fetched twice', () => {
    render(<StorageBar backend="local" />);
    const loading = document.querySelector('script[src*="gsi/client"]');
    fireEvent.click(bar());
    fireEvent.click(bar());
    const scripts = document.querySelectorAll('script[src*="gsi/client"]');
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toBe(loading);
  });
});

describe('US-09 AC79', () => {
  const pending = Promise.resolve();
  const loading = { kind: 'loading', pending, tapped: false } as const;
  it.each([
    [{ kind: 'idle' }, { type: 'start', pending }, loading],
    [loading, { type: 'tap' }, { ...loading, tapped: true }],
    [loading, { type: 'fail' }, { kind: 'failed', tapped: false }],
    [{ ...loading, tapped: true }, { type: 'fail' }, { kind: 'failed', tapped: true }],
    [{ kind: 'failed', tapped: true }, { type: 'start', pending }, loading],
    [loading, { type: 'ready' }, { kind: 'ready' }],
    [{ kind: 'failed', tapped: false }, { type: 'ready' }, { kind: 'ready' }],
  ] as const)('%j with %j', (state, event, expected) => {
    expect(gisTransition(state, event)).toEqual(expected);
  });

  it('shows no alert when the preload times out before a tap', () => {
    const view = render(<><StorageBar backend="local" /><SyncControl backend="local" hasData /></>);
    act(() => vi.advanceTimersByTime(10_000));
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('shows the alert if a tap retries a silent failure and the retry fails too', () => {
    const view = render(<StorageBar backend="local" />);
    const script = () => document.querySelector('script[src*="gsi/client"]')!;
    fireEvent.error(script());
    expect(view.queryByRole('alert')).toBeNull();
    fireEvent.click(bar());
    expect(view.getByRole('alert').textContent).toBe(GIS_LOADING);
    fireEvent.error(script());
    expect(view.getByRole('alert').textContent).toBe(GIS_FAILED);
  });

  it('shows the timeout after a tap and clears it when Google finishes loading', () => {
    const view = render(<StorageBar backend="local" />);
    fireEvent.click(bar());
    const script = document.querySelector('script[src*="gsi/client"]')!;
    act(() => vi.advanceTimersByTime(10_000));
    expect(view.getByRole('alert').textContent).toBe(GIS_FAILED);
    vi.stubGlobal('google', { accounts: { oauth2: {} } });
    fireEvent.load(script);
    expect(view.queryByRole('alert')).toBeNull();
  });

  it.each(['error', 'timeout'])('both controls report a script %s and recover on retry', (cause) => {
    const view = render(<><StorageBar backend="local" /><SyncControl backend="local" hasData /></>);
    const script = () => document.querySelector('script[src*="gsi/client"]')!;
    const first = script();
    fireEvent.click(bar());
    expect(view.getByRole('alert').textContent).toBe(GIS_LOADING);
    act(() => {
      if (cause === 'error') first.dispatchEvent(new Event('error'));
      else vi.advanceTimersByTime(10_000);
    });
    const failure = 'Google sign-in did not load. Check your connection, then tap again.';
    expect(view.getAllByText(failure)).toHaveLength(2);
    expect(view.queryByText(GIS_LOADING)).toBeNull();

    fireEvent.click(view.getByText('Reconnect Google Drive'));
    expect(script()).not.toBe(first);
    expect(view.queryByText(failure)).toBeNull();
    const initTokenClient = vi.fn(() => ({ requestAccessToken: vi.fn() }));
    vi.stubGlobal('google', { accounts: { oauth2: { initTokenClient } } });
    act(() => vi.advanceTimersByTime(50));
    expect(view.queryByText(GIS_LOADING)).toBeNull();
    expect(initTokenClient).not.toHaveBeenCalled();
    fireEvent.click(bar());
    expect(initTokenClient).toHaveBeenCalledOnce();
  });
});
