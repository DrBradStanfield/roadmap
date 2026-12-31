// @vitest-environment jsdom
/**
 * US-09 AC48 (design §5 test 6, Brad B-1 and Q1 option a): when the page
 * learns a sign-in ended, the storage bar and the reconnect panel change on the
 * same mount, with no reload. Dropbox uses Drive's words with the name
 * swapped, and its button starts the Dropbox sign-in instead of a reload. A
 * Dropbox outage at load keeps "could not be reached" and Retry. The questions
 * before "Use this browser only" name where the record stays (AC49, AC50).
 *
 * Real SyncControl, StorageBar, switch-flow, connect.ts, sign-in state and
 * adapters; the data layer's save facts are stubbed as saved.
 */
import { describe, it, expect, vi, afterAll, afterEach, beforeEach } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';

const flush = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../src/lib/roadmap-data', () => ({
  currentSaveStatus: () => 'saved', currentRetryCanHelp: () => false, currentEraseHeld: () => null, getBackendKind: () => 'local',
  flushRoadmapStore: flush, copyRecordToDevice: vi.fn(async () => undefined),
}));
vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../src/lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('./reminders', () => ({ remindersSupported: () => false, clearAutoEnrolBlock: vi.fn() }));
vi.mock('./reminders-control', () => ({ RemindersControl: () => null }));
// The Drive reconnect panel preloads Google sign-in on mount. The real loader
// polls for 10 s with a live interval that outlives this file's jsdom and then
// throws "window is not defined" into a later file's run (CI unit shard).
const preloadGis = vi.hoisted(() => vi.fn());
vi.mock('../src/storage/drive-gis', async (original) => ({
  ...(await original<typeof import('../src/storage/drive-gis')>()), preloadGis,
}));

import { StorageBar, SyncControl } from './sync-control';
import { resetSwitchFlow } from './switch-flow';
import { bootSignIn, resetSignIn, signInEnded } from '../src/storage/sign-in-state';

const BACKEND_KEY = 'health_roadmap_backend';
let reload: ReturnType<typeof vi.fn>;
let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetSignIn();
  reload = vi.fn();
  assign = vi.fn();
  Object.defineProperty(window, 'location', { value: { ...window.location, reload, assign }, writable: true, configurable: true });
});
afterEach(() => { cleanup(); resetSwitchFlow(); flush.mockClear(); preloadGis.mockClear(); });
// The real loader injects this script before it starts its poll: none means no poll ran.
afterAll(() => expect(document.querySelector('script[src*="gsi/client"]')).toBeNull());

const mount = (backend: 'google-drive' | 'dropbox' | 'local') => render(
  <>
    <StorageBar backend={backend} />
    <SyncControl backend={backend} hasData />
  </>,
);
const stateText = () => document.querySelector('.hr-storage-state')?.textContent;
const bar = () => document.querySelector('button.action-btn-small')?.textContent;
const status = () => document.querySelector('.hr-sync-status')?.textContent;
const panelButton = () => document.querySelector<HTMLButtonElement>('button.hr-sync-btn');
const detail = () => document.querySelector('.hr-sync-detail')?.textContent;

describe('US-09 AC48: the bar and the panel change in place when the sign-in ends', () => {
  it('Google Drive', () => {
    localStorage.setItem(BACKEND_KEY, 'google-drive');
    bootSignIn({ kind: 'signedIn', provider: 'google-drive' });
    const view = mount('google-drive');
    expect(stateText()).toBe('Synced to Google Drive');
    act(() => signInEnded('google-drive', null));
    expect(view.container.isConnected).toBe(true); // the same mount
    expect(bar()).toBe('Sign in to Google Drive again');
    expect(status()).toBe('Google Drive is signed out');
    expect(panelButton()?.textContent).toBe('Reconnect Google Drive');
    expect(preloadGis).toHaveBeenCalled(); // the signed-out panel's preload, stubbed
    expect(reload).not.toHaveBeenCalled();
  });

  it('Dropbox, in Drive\'s words with the name swapped (Brad, Q1 option a)', () => {
    localStorage.setItem(BACKEND_KEY, 'dropbox');
    bootSignIn({ kind: 'signedIn', provider: 'dropbox' });
    mount('dropbox');
    expect(stateText()).toBe('Synced to Dropbox');
    act(() => signInEnded('dropbox', null));
    expect(bar()).toBe('Sign in to Dropbox again');
    expect(status()).toBe('Dropbox is signed out');
    expect(panelButton()?.textContent).toBe('Reconnect Dropbox');
    expect(detail()).toBe('Your record is safe in your Dropbox. Sign in again to keep syncing. Anything you change meanwhile is kept in this browser and merges when you reconnect.');
    expect(reload).not.toHaveBeenCalled();
  });

  it('"Reconnect Dropbox" saves the session, then starts the Dropbox sign-in: a redirect, not a reload', async () => {
    localStorage.setItem(BACKEND_KEY, 'dropbox');
    bootSignIn({ kind: 'signedIn', provider: 'dropbox' });
    mount('dropbox');
    act(() => signInEnded('dropbox', null));
    fireEvent.click(panelButton()!);
    await vi.waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(flush).toHaveBeenCalledTimes(1);
    expect(flush.mock.invocationCallOrder[0]).toBeLessThan(assign.mock.invocationCallOrder[0]);
    expect(String(assign.mock.calls[0][0])).toMatch(/^https:\/\/www\.dropbox\.com\/oauth2\/authorize\?/);
    expect(reload).not.toHaveBeenCalled();
  });

  it('a Dropbox sign-in refused at load shows the same words', () => {
    bootSignIn({ kind: 'signedOut', provider: 'dropbox' });
    mount('local');
    expect([bar(), status(), panelButton()?.textContent]).toEqual(['Sign in to Dropbox again', 'Dropbox is signed out', 'Reconnect Dropbox']);
  });

  it('a Dropbox that could not be reached at load keeps its outage words, and Retry reloads', () => {
    bootSignIn({ kind: 'unreachable', provider: 'dropbox' });
    mount('local');
    expect([bar(), status(), panelButton()?.textContent]).toEqual(['Retry', 'Dropbox could not be reached', 'Retry']);
    fireEvent.click(panelButton()!);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a raise for a provider this page is not on changes nothing', () => {
    localStorage.setItem(BACKEND_KEY, 'google-drive');
    bootSignIn({ kind: 'signedIn', provider: 'google-drive' });
    mount('google-drive');
    act(() => signInEnded('dropbox', null));
    expect(stateText()).toBe('Synced to Google Drive');
  });
});

describe('US-09 AC76: the sync words, one set with the iPhone\'s, each state drawn in full', () => {
  const ROWS = [
    [{ kind: 'signedOut', provider: 'google-drive' }, 'Sign in to Google Drive again', 'Google Drive is signed out',
      'Your record is safe in your Google Drive. Sign in again to keep syncing. Anything you change meanwhile is kept in this browser and merges when you reconnect.'],
    [{ kind: 'signedOut', provider: 'dropbox' }, 'Sign in to Dropbox again', 'Dropbox is signed out',
      'Your record is safe in your Dropbox. Sign in again to keep syncing. Anything you change meanwhile is kept in this browser and merges when you reconnect.'],
    [{ kind: 'unreachable', provider: 'google-drive' }, 'Retry', 'Google Drive could not be reached',
      'Your record is safe in your Google Drive. Your changes are on this browser, and go up when it answers.'],
    [{ kind: 'unreachable', provider: 'dropbox' }, 'Retry', 'Dropbox could not be reached',
      'Your record is safe in your Dropbox. Your changes are on this browser, and go up when it answers.'],
  ] as const;

  it.each(ROWS)('%o', (lost, barWords, statusWords, detailWords) => {
    bootSignIn(lost);
    mount('local');
    expect([bar(), status(), detail()]).toEqual([barWords, statusWords, detailWords]);
  });
});

describe('US-09 AC49 (lead A28): the question before an empty exit names where the record stays, for every provider', () => {
  const ROWS = [
    [{ kind: 'signedOut', provider: 'google-drive' }, 'This browser has no copy of your record yet. It stays safe in your Google Drive. Start empty in this browser?'],
    [{ kind: 'signedOut', provider: 'dropbox' }, 'This browser has no copy of your record yet. It stays safe in your Dropbox. Start empty in this browser?'],
    [{ kind: 'unreachable', provider: 'github' }, 'This browser has no copy of your record yet. It stays safe in your GitHub. Start empty in this browser?'],
    [{ kind: 'unreachable', provider: 'self-host' }, 'This browser has no copy of your record yet. It stays safe on your own server. Start empty in this browser?'],
  ] as const;

  it.each(ROWS)('%o', (lost, text) => {
    bootSignIn(lost);
    mount('local'); // a load-time fallback: no device file, nothing unsaved
    fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Use this browser only')!);
    const shown = [...document.querySelectorAll('.hr-sync-detail')].map((el) => el.textContent);
    expect(shown).toContain(text);
    expect(reload).not.toHaveBeenCalled();
  });

  const DETAIL_ROWS = [
    [{ kind: 'signedOut', provider: 'google-drive' }, 'Your record is safe in your Google Drive. Sign in again to keep syncing.'],
    [{ kind: 'signedOut', provider: 'dropbox' }, 'Your record is safe in your Dropbox. Sign in again to keep syncing.'],
    [{ kind: 'unreachable', provider: 'github' }, 'Your record is safe in your GitHub.'],
    [{ kind: 'unreachable', provider: 'self-host' }, 'Your record is safe on your own server.'],
  ] as const;

  it.each(DETAIL_ROWS)('the panel\'s detail line, %o', (lost, start) => {
    bootSignIn(lost);
    mount('local');
    expect(detail()).toMatch(new RegExp(`^${start.replace(/\./g, '\\.')}( Anything| Your changes|$)`));
  });
});

describe('US-09 AC50 (lead A30, Brad 13 Nov 2026): the question before an exit onto a copy the cloud was never read into names where the full record stays', () => {
  const ROWS = [
    [{ kind: 'signedOut', provider: 'google-drive' }, 'This browser\'s copy of your record may be out of date. Your full record stays safe in your Google Drive. Continue with this browser\'s copy?'],
    [{ kind: 'signedOut', provider: 'dropbox' }, 'This browser\'s copy of your record may be out of date. Your full record stays safe in your Dropbox. Continue with this browser\'s copy?'],
    [{ kind: 'unreachable', provider: 'github' }, 'This browser\'s copy of your record may be out of date. Your full record stays safe in your GitHub. Continue with this browser\'s copy?'],
    [{ kind: 'unreachable', provider: 'self-host' }, 'This browser\'s copy of your record may be out of date. Your full record stays safe on your own server. Continue with this browser\'s copy?'],
  ] as const;

  it.each(ROWS)('%o', (lost, text) => {
    bootSignIn(lost);
    localStorage.setItem('health_roadmap_file_v2', '{}'); // a copy an earlier visit stored here
    mount('local');
    fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Use this browser only')!);
    const shown = [...document.querySelectorAll('.hr-sync-detail')].map((el) => el.textContent);
    expect(shown).toContain(text);
    expect(shown.some((line) => line?.startsWith('This browser has no copy'))).toBe(false);
    expect([...document.querySelectorAll('.hr-sync-more button')].map((b) => b.textContent)).toEqual(['Use this browser only', 'Cancel', 'Log off this device']);
    expect(reload).not.toHaveBeenCalled();
  });
});
