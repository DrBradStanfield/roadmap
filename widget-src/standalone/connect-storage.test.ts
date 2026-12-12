// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { GitHubAdapter, WebDavAdapter } from '../src/storage';
import { logOffId, writeSignIn } from '../src/lib/storage';
import { CONFIG_KEY as GITHUB_KEY } from '../src/storage/github';
import { CONFIG_KEY as WEBDAV_KEY } from '../src/storage/webdav';
import { trackProductEvent } from '../src/lib/server-api';
import { BACKEND_KEY, finishFormConnect } from './connect';
import { getSwitchFlow, resetSwitchFlow, runMove } from './switch-flow';

vi.mock('../src/lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  resetSwitchFlow();
});

const full = "This browser's storage is full, so your sign-in could not be kept.";
it.each(['github', 'self-host'] as const)('US-09 AC77 shows only a full provider write for %s', async backend => {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  const adapter = backend === 'github' ? new GitHubAdapter() : new WebDavAdapter();
  vi.spyOn(adapter, 'signIn').mockResolvedValue('saved');
  const move = () => runMove({ type: 'start', to: backend, step: backend }, ({ gen }) => finishFormConnect(adapter, backend, gen));
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
  await move();
  expect(write).toHaveBeenCalledWith(BACKEND_KEY, backend);
  expect(getSwitchFlow()).toMatchObject({ kind: 'idle', error: full });
  expect(reload).not.toHaveBeenCalled();
  write.mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
  await move();
  expect(reload).toHaveBeenCalledTimes(1);
  expect(getSwitchFlow()).toMatchObject({ kind: 'navigating' });
  write.mockClear();
  await finishFormConnect(adapter, backend, 'older');
  expect(logOffId()).toBeNull();
  expect(write).not.toHaveBeenCalled();
  expect(reload).toHaveBeenCalledTimes(2);
  expect(trackProductEvent).not.toHaveBeenCalled();
});

const KEY = { github: GITHUB_KEY, 'self-host': WEBDAV_KEY } as const;
const other = { github: 'self-host', 'self-host': 'github' } as const;
/** A form connect whose adapter saves its own sign-in (fake, no network) and whose provider-choice write the store refuses as full. */
function fullAtChoice(backend: 'github' | 'self-host') {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  const adapter = backend === 'github' ? new GitHubAdapter() : new WebDavAdapter();
  vi.spyOn(adapter, 'signIn').mockImplementation(async () => writeSignIn(KEY[backend], { user: 'someone' }, logOffId()));
  const real = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (key === BACKEND_KEY) throw new DOMException('full', 'QuotaExceededError');
    real.call(this, key, value);
  });
  const move = () => runMove({ type: 'start', to: backend, step: backend }, ({ gen }) => finishFormConnect(adapter, backend, gen));
  return { adapter, reload, move };
}

it.each(['github', 'self-host'] as const)('US-09 AC77 takes back the %s sign-in a full store could not keep as the chosen provider', async backend => {
  const earlier = JSON.stringify({ user: 'earlier', gen: null });
  localStorage.setItem(KEY[other[backend]], earlier);
  localStorage.setItem(BACKEND_KEY, other[backend]);
  const { reload, move } = fullAtChoice(backend);
  await move();
  expect(localStorage.getItem(KEY[backend])).toBeNull();
  expect(getSwitchFlow()).toMatchObject({ kind: 'idle', error: full });
  expect(reload).not.toHaveBeenCalled();
  expect(localStorage.getItem(KEY[other[backend]])).toBe(earlier);
  expect(localStorage.getItem(BACKEND_KEY)).toBe(other[backend]);
});

it.each(['github', 'self-host'] as const)('US-09 AC77 shows the line when the %s take-back itself fails', async backend => {
  const { adapter, reload, move } = fullAtChoice(backend);
  vi.spyOn(adapter, 'disconnect').mockRejectedValue(new Error('take-back failed'));
  await move();
  expect(getSwitchFlow()).toMatchObject({ kind: 'idle', error: full });
  expect(reload).not.toHaveBeenCalled();
});

it.each(['github', 'self-host'] as const)('US-09 AC77 says so when a full store refuses the %s sign-in itself', async backend => {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ private: true }), { status: backend === 'github' ? 200 : 207 })));
  const adapter = backend === 'github'
    ? new GitHubAdapter({ token: 'test-token-good', owner: 'someone', repo: 'health' })
    : new WebDavAdapter({ url: 'https://dav.example.test/health/', username: 'someone', password: 'test-pass-this' });
  localStorage.setItem(BACKEND_KEY, other[backend]);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
  await runMove({ type: 'start', to: backend, step: backend }, ({ gen }) => finishFormConnect(adapter, backend, gen));
  expect(getSwitchFlow()).toMatchObject({ kind: 'idle', error: full });
  expect(reload).not.toHaveBeenCalled();
  expect(localStorage.getItem(KEY[backend])).toBeNull();
});

it.each(['github', 'self-host'] as const)('US-09 AC77 keeps a fresh %s sign-in when it was already the chosen provider', async backend => {
  localStorage.setItem(BACKEND_KEY, backend);
  const { reload, move } = fullAtChoice(backend);
  await move();
  expect(localStorage.getItem(KEY[backend])).toContain('someone');
  expect(reload).toHaveBeenCalledTimes(1);
  expect(getSwitchFlow()).toMatchObject({ kind: 'navigating' });
});
