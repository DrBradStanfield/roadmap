// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { turnOn, emptied } from '@roadmap/health-core/apple-health-file';
import { BACKEND_KEY, DROPBOX_TOKEN_KEY } from '../lib/browser-keys';
import { DropboxAdapter } from './dropbox';
import { bootSignIn, resetSignIn } from './sign-in-state';
import { appleHealthSnapshot, readAppleHealth, setAppleHealthSource, subscribeAppleHealth, transition } from './apple-health-reader';

afterEach(() => {
  setAppleHealthSource(null);
  resetSignIn();
  localStorage.clear();
});

const initial = '[0,null]';
const file = turnOn(emptied(initial), 'A', initial);
file.days['2026-01-01'] = { at: '2026-01-01T00:00:00Z', g: 1, w: 'A', n: 1, steps: 1 };

function connect() {
  localStorage.setItem(BACKEND_KEY, 'dropbox');
  localStorage.setItem(DROPBOX_TOKEN_KEY, JSON.stringify({ refreshToken: 'test-token-good' }));
  const adapter = new DropboxAdapter({ clientId: 'test', redirectUri: 'https://example.test' });
  const read = vi.spyOn(adapter, 'read').mockResolvedValue({ body: file, version: '1' });
  let erase = initial;
  setAppleHealthSource(adapter, () => erase, asked => asked === erase);
  return { read, change: () => { erase = '[0,"2026-01-01T00:00:00Z"]'; } };
}

it('US-81 AC8 does not read signed out, drops a replaced Dropbox account and refuses a second read', async () => {
  const { read } = connect();
  await readAppleHealth();
  expect(read).not.toHaveBeenCalled();
  bootSignIn({ kind: 'signedIn', provider: 'dropbox' });
  const stop = subscribeAppleHealth(() => {});
  try {
    await readAppleHealth();
    expect(appleHealthSnapshot()).toMatchObject({ phase: 'done', days: file.days });
    localStorage.setItem(DROPBOX_TOKEN_KEY, JSON.stringify({ refreshToken: 'test-token-other' }));
    window.dispatchEvent(new StorageEvent('storage', { key: DROPBOX_TOKEN_KEY }));
    expect(appleHealthSnapshot()).toBeNull();
    await readAppleHealth();
    expect(read).toHaveBeenCalledTimes(1);
  } finally { stop(); }
});

it('US-81 AC8 a changed erase time at the same count rejects an outstanding answer', async () => {
  const { change } = connect();
  bootSignIn({ kind: 'signedIn', provider: 'dropbox' });
  const pending = readAppleHealth();
  change();
  await pending;
  expect(appleHealthSnapshot()).toEqual({ phase: 'idle' });
  await readAppleHealth();
  expect(appleHealthSnapshot()).toMatchObject({ phase: 'done', days: {} });
});

it('US-81 AC8 an old request cannot answer a new one at the same erase', () => {
  const read = { type: 'read', erase: initial, now: 0 } as const;
  const first = transition({ phase: 'idle' }, read);
  expect(transition(first, read)).toBe(first);
  const second = transition(transition(first, { type: 'drop' }), read);
  expect(transition(second, { type: 'answer', request: first, days: file.days })).toBe(second);
  const done = transition(second, { type: 'answer', request: second, days: file.days });
  expect(transition(done, read)).toBe(done);
});

it('US-81 AC8a a late failure ends nothing but its own read, and a changed erase drops a failed one', async () => {
  const read = { type: 'read', erase: initial, now: 0 } as const;
  const first = transition({ phase: 'idle' }, read);
  const second = transition(transition(first, { type: 'drop' }), read);
  expect(transition(second, { type: 'fail', request: first, now: 0 })).toBe(second);
  const { read: load, change } = connect();
  load.mockRejectedValueOnce(new Error('private'));
  bootSignIn({ kind: 'signedIn', provider: 'dropbox' });
  await readAppleHealth();
  expect(appleHealthSnapshot()).toMatchObject({ phase: 'failed' });
  change();
  expect(appleHealthSnapshot()).toBeNull();
});
