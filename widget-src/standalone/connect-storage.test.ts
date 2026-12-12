// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { GitHubAdapter, WebDavAdapter } from '../src/storage';
import { logOffId } from '../src/lib/storage';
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
  vi.spyOn(adapter, 'signIn').mockResolvedValue(true);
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
