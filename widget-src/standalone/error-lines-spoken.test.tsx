// @vitest-environment jsdom
/**
 * US-09 AC79a, US-17 AC21: a failed storage or reminders action is an alert that arrives with its words.
 * `heard` stands in for a live region: it logs the words of each alert that is put on the page or whose text
 * changes. A role added to a line already there logs nothing. jsdom only; no screen reader runs. Synthetic values.
 */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const fails = vi.hoisted(() => ({ logOff: vi.fn(), lift: vi.fn(), cancelReminders: vi.fn(), optInOn: false }));
vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../src/lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../src/lib/roadmap-data', async (original) => ({
  ...(await original<object>()), currentSaveStatus: () => 'saved', currentCloudProof: () => ({ take: async () => null, unread: () => null }),
  flushRoadmapStore: async () => undefined, copyRecordToDevice: async () => undefined, getBackendKind: () => 'cloud',
  getReminderOptIn: () => (fails.optInOn ? { status: 'active', token: 'test-token-good', email: 'person@example.test', provider: 'dropbox', updatedAt: '2026-12-01T00:00:00.000Z', lamport: 1 } : undefined),
}));
vi.mock('./reminders', async (original) => ({ ...(await original<object>()), cancelReminders: fails.cancelReminders, remindersSupported: () => true }));
vi.mock('./connect', async (original) => ({ ...(await original<object>()), logOff: fails.logOff, liftLocalInto: fails.lift }));

import { CrashBoundary, LoadFailureLogOff } from './crash-screen';
import { RemindersControl } from './reminders-control';
import { resetSwitchFlow } from './switch-flow';
import { GIS_LOADING, StorageBar, SyncControl } from './sync-control';
import { openBackendPicker } from '../src/lib/storage-notice';
import { DropboxAdapter, GoogleDriveAdapter } from '../src/storage';
import { currentGis } from '../src/storage/drive-gis';
import { bootSignIn, resetSignIn } from '../src/storage/sign-in-state';

const LOG_OFF_FAILED = 'Synthetic log-off failure.';
const FORGET_FAILED = 'Could not forget Google Drive.';
let heard: string[];
const ALERT = '[role="alert"]';
const log = (records: MutationRecord[]) => {
  const reached = records.flatMap(({ target, addedNodes }) => [
    (target instanceof Element ? target : target.parentElement)?.closest(ALERT),
    ...[...addedNodes].flatMap((n) => (n instanceof Element ? [n.matches(ALERT) ? n : null, ...n.querySelectorAll(ALERT)] : [])),
  ]);
  const roleAdded = new Set(records.filter((r) => r.type === 'attributes').map((r) => r.target));
  for (const alert of new Set(reached)) if (alert?.isConnected && !roleAdded.has(alert)) heard.push(alert.textContent!);
};
const observer = new MutationObserver(log);

const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });
const press = async (name: string | RegExp) => { fireEvent.click(screen.getAllByRole('button', { name }).at(-1)!); await settle(); };
const google = () => vi.stubGlobal('google', { accounts: { oauth2: { initTokenClient: () => ({ requestAccessToken: () => {} }) } } });
/** The whole page's pair: the top bar and the reconnect card of a Drive sign-in that ended. */
const signedOut = () => {
  localStorage.setItem('health_roadmap_backend', 'google-drive');
  bootSignIn({ kind: 'signedOut', provider: 'google-drive' });
  render(<><StorageBar backend="local" /><SyncControl backend="local" /></>);
};

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); });
  HTMLDialogElement.prototype.close = vi.fn();
});
beforeEach(() => {
  localStorage.clear();
  resetSwitchFlow();
  resetSignIn();
  fails.optInOn = false;
  for (const call of [fails.logOff, fails.lift, fails.cancelReminders]) call.mockReset();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  heard = [];
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributeFilter: ['role'] });
});
afterEach(() => {
  observer.disconnect();
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.querySelectorAll('script[src*="gsi/client"]').forEach((s) => s.remove());
});

it('US-09 AC79a: the reconnect card says its own failure, and says it again when it fails again', async () => {
  google();
  vi.spyOn(GoogleDriveAdapter.prototype, 'disconnect').mockRejectedValue(new Error(FORGET_FAILED));
  signedOut();
  await press('Use this browser only');
  expect(screen.getByRole('alert').textContent).toBe(FORGET_FAILED);
  await press('Use this browser only');
  expect(heard).toEqual([FORGET_FAILED, FORGET_FAILED]);
});

it('US-09 AC79a: the line the top bar and the card share is said once, by the bar', async () => {
  signedOut();
  await press('Reconnect Google Drive');
  expect(screen.getAllByText(GIS_LOADING)).toHaveLength(2);
  expect(screen.getByRole('alert').closest('.hr-sync')).toBeNull();
  expect(heard).toEqual([GIS_LOADING]);
  google(); // the loader polls for it, and would outlive this file
  await vi.waitFor(() => expect(currentGis().kind).toBe('ready'));
});

it('US-09 AC79a: the picker says a failed switch, and says it again when it fails again', async () => {
  localStorage.setItem('health_roadmap_backend', 'dropbox');
  vi.spyOn(DropboxAdapter.prototype, 'connect').mockRejectedValue(new Error('Synthetic connect failure.'));
  render(<SyncControl backend="local" />);
  act(() => openBackendPicker());
  await press(/^Dropbox/);
  expect(document.querySelector('dialog')!.contains(screen.getByRole('alert'))).toBe(true);
  await press(/^Dropbox/);
  expect(heard).toEqual(['Synthetic connect failure.', 'Synthetic connect failure.']);
});

it('US-09 AC79a: with the picker open over the card, the one line outside the inert page is the picker\'s', async () => {
  google();
  let fail!: (e: Error) => void;
  vi.spyOn(GoogleDriveAdapter.prototype, 'disconnect').mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  signedOut();
  await press('Use this browser only');
  act(() => openBackendPicker());
  await act(async () => fail(new Error(FORGET_FAILED)));
  await settle();
  const dialog = document.querySelector('dialog')!;
  expect(screen.getAllByText(FORGET_FAILED)).toHaveLength(2); // the card, and the picker above it
  expect(screen.getAllByRole('alert').filter((line) => dialog.contains(line))).toHaveLength(1);
  // showModal, not show or an open attribute, is what makes the card under it inert.
  expect(vi.mocked(HTMLDialogElement.prototype.showModal).mock.contexts.at(-1)).toBe(dialog);
});

it.each([
  ['the crash screen', () => <CrashBoundary backend="dropbox"><Crash /></CrashBoundary>],
  ['a record that did not load', () => <LoadFailureLogOff />],
])('US-09 AC79a: %s says a failed log-off, and says it again when it fails again', async (_name, page) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.setItem('health_roadmap_backend', 'dropbox');
  bootSignIn({ kind: 'signedIn', provider: 'dropbox' });
  let refuse!: (e: Error) => void;
  fails.logOff.mockImplementation(() => new Promise((_, reject) => { refuse = reject; }));
  const logOff = async () => { await press('Log off'); await act(async () => refuse(new Error(LOG_OFF_FAILED))); };
  render(page());
  await press('Log off this device');
  await logOff();
  expect(screen.getByRole('alert').textContent).toBe(LOG_OFF_FAILED);
  await logOff();
  expect(heard).toEqual([LOG_OFF_FAILED, LOG_OFF_FAILED]);
});
function Crash(): never { throw new Error('render crash (test)'); }

it('US-17 AC21: a Turn off that fails is said, and said again when it fails again', async () => {
  fails.optInOn = true;
  fails.cancelReminders.mockRejectedValue(new Error('Synthetic reminders failure.'));
  render(<RemindersControl backend="dropbox" />);
  await press('Turn off');
  expect(screen.getByRole('alert').textContent).toBe('Synthetic reminders failure.');
  await press('Turn off');
  expect(heard).toEqual(['Synthetic reminders failure.', 'Synthetic reminders failure.']);
});

it('US-17 AC21: the same refused address is said at each press, and not while the person types', async () => {
  const refused = 'That email doesn’t look right — please check it (or untick the box).';
  render(<RemindersControl backend="dropbox" />);
  await press('Turn on email health reminders');
  fireEvent.click(screen.getByRole('checkbox'));
  const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });
  type('not-an-address');
  await press('Turn on reminders');
  type('still-not-an-address');
  await settle();
  expect(heard).toEqual([refused]);
  await press('Turn on reminders');
  expect(heard).toEqual([refused, refused]);
});
