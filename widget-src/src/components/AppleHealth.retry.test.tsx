// @vitest-environment jsdom
/** US-81 AC8a: a failed read of the shared Apple Health days is tried again later, never in a loop. */
import { useRef } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StorageError } from '@roadmap/health-core/adapter';
import { SAVE_RETRY_MS } from '@roadmap/health-core/live-refresh';
import { emptied, turnOn } from '@roadmap/health-core/apple-health-file';
import { BACKEND_KEY, DROPBOX_TOKEN_KEY } from '../lib/browser-keys';
import { Sentry } from '../lib/sentry';
import { DropboxAdapter } from '../storage/dropbox';
import { bootSignIn, resetSignIn } from '../storage/sign-in-state';
import { appleHealthSnapshot, setAppleHealthSource } from '../storage/apple-health-reader';
import { useAppleHealth } from './AppleHealth';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

const erase = '[0,null]';
const file = turnOn(emptied(erase), 'A', erase);
file.days['2026-01-01'] = { at: '2026-01-01T00:00:00Z', g: 1, w: 'A', n: 1, steps: 1 };

// As a browser does, a new watcher answers at once, and again each time the card comes or goes.
let near = true;
const watchers = new Set<() => void>();
class Watcher {
  tell = () => this.notify([{ isIntersecting: near } as IntersectionObserverEntry], this as never);
  constructor(private notify: IntersectionObserverCallback) {}
  observe() { watchers.add(this.tell); queueMicrotask(() => { if (watchers.has(this.tell)) this.tell(); }); }
  disconnect() { watchers.delete(this.tell); }
}
const card = (seen: boolean) => { near = seen; watchers.forEach(tell => tell()); };
const comesBackOnline = () => { window.dispatchEvent(new Event('online')); };
const tab = (visibilityState: string) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: visibilityState });
  document.dispatchEvent(new Event('visibilitychange'));
};
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function Page() {
  const ref = useRef<HTMLDivElement>(null);
  const cards = useAppleHealth(ref, '.topic');
  return <div ref={ref}><div className="topic">{cards.map(c => c.key).join()}</div></div>;
}

beforeEach(() => { vi.useFakeTimers(); near = true; });
afterEach(() => {
  cleanup();
  setAppleHealthSource(null);
  resetSignIn();
  localStorage.clear();
  Reflect.deleteProperty(document, 'visibilityState');
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.mocked(Sentry.captureException).mockClear();
});

/** A page whose reads all fail until `works` is called. */
async function failedPage(watch = true) {
  vi.stubGlobal('IntersectionObserver', watch ? Watcher : undefined);
  localStorage.setItem(BACKEND_KEY, 'dropbox');
  localStorage.setItem(DROPBOX_TOKEN_KEY, JSON.stringify({ refreshToken: 'test-token-good' }));
  const adapter = new DropboxAdapter({ clientId: 'test', redirectUri: 'https://example.test' });
  const read = vi.spyOn(adapter, 'read').mockRejectedValue(new StorageError('offline', undefined, undefined, undefined, undefined, 'no-answer'));
  setAppleHealthSource(adapter, () => erase, asked => asked === erase);
  bootSignIn({ kind: 'signedIn', provider: 'dropbox' });
  const view = render(<Page/>);
  await wait(0);
  expect([read.mock.calls.length, appleHealthSnapshot()?.phase]).toEqual([1, 'failed']);
  return { view, reads: () => read.mock.calls.length, works: () => read.mockResolvedValue({ body: file, version: '1' }) };
}

it.each([['with', true], ['without', false]])('a card in view does not read again by itself, for ten minutes (%s IntersectionObserver)', async (_, watcher) => {
  if (!watcher) vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 50, 300, 100));
  const { view, reads } = await failedPage(watcher);
  expect(watchers.size > 0).toBe(watcher);
  for (let i = 0; i < 10; i++) { view.rerender(<Page/>); await wait(SAVE_RETRY_MS); }
  expect(reads()).toBe(1);
});

it.each<[string, () => void]>([
  ['the browser comes back online', comesBackOnline],
  ['the tab is shown again after a minute', () => { tab('hidden'); vi.advanceTimersByTime(SAVE_RETRY_MS); tab('visible'); }],
  ['the card is seen again after a minute', () => { card(false); vi.advanceTimersByTime(SAVE_RETRY_MS); card(true); }],
])('reads again and shows the days when %s', async (_, back) => {
  const { view, reads, works } = await failedPage();
  works();
  act(back);
  await wait(0);
  expect(view.container.textContent).toBe('steps');
  act(back);
  await wait(0);
  expect(reads()).toBe(2); // Days that were read are kept.
});

it('while reads keep failing, each return makes one more and the failure is reported once', async () => {
  const { reads } = await failedPage();
  for (let i = 0; i < 3; i++) { act(comesBackOnline); await wait(1000); }
  expect(reads()).toBe(4);
  for (let i = 0; i < 20; i++) { act(() => { tab('hidden'); tab('visible'); card(false); card(true); }); await wait(1000); }
  expect(reads()).toBe(4); // Within a minute of the last failure.
  await wait(SAVE_RETRY_MS);
  act(() => tab('hidden'));
  await wait(0);
  expect(reads()).toBe(4);
  act(() => tab('visible'));
  await wait(1000);
  expect(reads()).toBe(5);
  expect(Sentry.captureException).toHaveBeenCalledTimes(1);
});

it('a card out of view waits until it is seen', async () => {
  const { reads } = await failedPage();
  card(false);
  act(comesBackOnline);
  await wait(1000);
  expect(reads()).toBe(1);
  act(() => card(true));
  await wait(0);
  expect(reads()).toBe(2);
});

it('stops listening when the page goes', async () => {
  const { view } = await failedPage();
  view.unmount();
  vi.advanceTimersByTime(SAVE_RETRY_MS);
  comesBackOnline();
  tab('visible');
  expect(appleHealthSnapshot()?.phase).toBe('failed');
});
