// @vitest-environment jsdom
/**
 * US-09 AC68: log-off also removes the chat's guest session, a connect's
 * lift record and a Pages user's Anthropic key, so the next person on this
 * browser starts with none. The reminders switch marker (US-17 AC12) stays. Real
 * connect.ts and storage, fakes only at Sentry, the event
 * sender and fetch.
 * Synthetic values.
 */
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../src/lib/server-api', () => ({ trackProductEvent: vi.fn() }));
const CLEARED = ['health_roadmap_guest_session', 'health_roadmap_lifted_revision', 'hr_anthropic_key', 'hr_reminders_cancel_owed'];

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('location', { reload: vi.fn() });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('no network in this test'); }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('US-09 AC68: log-off clears the chat session, lift and assistant keys', () => {
  it.each(['dropbox', 'local'] as const)('removes all four keys after a log-off from %s; the switch marker stays', async (backend) => {
    for (const key of CLEARED) localStorage.setItem(key, 'test-value');
    localStorage.setItem('health_roadmap_backend', backend);
    localStorage.setItem('hr_reminders_switch_cancelled', 'test-token-kept');
    const connect = await import('./connect');
    const loggingOff = connect.logOff(backend);
    expect(localStorage.getItem('hr_reminders_cancel_owed')).toBeNull();
    await loggingOff;
    expect(CLEARED.filter((key) => localStorage.getItem(key) !== null)).toEqual([]);
    expect(localStorage.getItem('hr_reminders_switch_cancelled')).toBe('test-token-kept'); // US-17 AC12
  });
});

const sessionKeys = ['health_roadmap_gdrive_pkce', 'health_roadmap_dropbox_pkce', 'hr_reminders_notice', 'hr_pe_choice_unit', 'hr_pe_step'];
const preferences = ['health_roadmap_unit_system', 'health_roadmap_unit_overrides', 'hr_plan_ready_seen', 'hr_storage_cta_seen', 'hr_reminders_autoenrol_blocked'];

it('US-09 AC82–85 starts fresh with new ids and both generations', async () => {
  const { getDeviceId } = await import('../src/storage/device-id');
  const api = await vi.importActual<typeof import('../src/lib/server-api')>('../src/lib/server-api');
  const device = getDeviceId();
  const visitor = api.getVisitorId();
  for (const key of preferences) localStorage.setItem(key, 'chosen');
  for (const key of [...sessionKeys, 'other']) sessionStorage.setItem(key, 'chosen');
  const generations = ['health_roadmap_log_off_id', 'health_roadmap_local_erase_generation'];
  for (const key of generations) localStorage.setItem(key, 'first');
  await (await import('./connect')).logOff('local');
  expect(location.reload).toHaveBeenCalledOnce();
  expect(Object.keys(sessionStorage)).toEqual(['other']);
  expect(Object.keys(localStorage).sort()).toEqual(generations.sort());
  for (const key of generations) expect(localStorage.getItem(key)).not.toBe('first');
  getDeviceId(); // A record opening on the departing page.
  expect(localStorage.getItem('health_roadmap_device_id')).toBeNull();
  vi.resetModules();
  expect((await import('../src/storage/device-id')).getDeviceId()).not.toBe(device);
  expect((await vi.importActual<typeof api>('../src/lib/server-api')).getVisitorId()).not.toBe(visitor);
});

it.each(['health_roadmap_log_off_signal', 'health_roadmap_gdrive_tokens', 'health_roadmap_file_v2:chat-history.json', 'health_roadmap_vitals_draft', 'health_roadmap_vitals_draft:one', 'hr_reminders_notice'])(
  'US-09 AC86 offers retry when the browser keeps %s', async (key) => {
    const store = key === 'hr_reminders_notice' ? sessionStorage : localStorage;
    store.setItem(key, 'test-value');
    const remove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, name) {
      if (name !== key) remove.call(this, name);
    });
    const { runMove, getSwitchFlow } = await import('./switch-flow');
    const { logOff } = await import('./connect');
    await runMove({ type: 'logOff' }, () => logOff('local'));
    expect(location.reload).not.toHaveBeenCalled();
    expect(getSwitchFlow()).toMatchObject({ kind: 'idle', error: 'Something went wrong — please retry.' });
    expect(localStorage.getItem('health_roadmap_log_off_signal')).toBe('1');
    vi.mocked(Storage.prototype.removeItem).mockRestore();
    await runMove({ type: 'logOff' }, () => logOff('local'));
    expect(location.reload).toHaveBeenCalledOnce();
    expect(store.getItem(key)).toBeNull();
    expect(localStorage.getItem('health_roadmap_log_off_signal')).toBeNull();
  });

it('US-09 AC86 a fresh boot completes an interrupted cleanup before opening a record', async () => {
  localStorage.setItem('health_roadmap_log_off_signal', '1');
  localStorage.setItem('health_roadmap_file_v2', 'previous');
  const resolve = vi.fn();
  const { boot } = await import('./boot');
  void boot(resolve, vi.fn());
  await vi.waitFor(() => expect(location.reload).toHaveBeenCalledOnce());
  expect(resolve).not.toHaveBeenCalled();
  expect(localStorage.getItem('health_roadmap_file_v2')).toBeNull();
  expect(localStorage.getItem('health_roadmap_log_off_signal')).toBeNull();
});

it('US-09 AC85 keeps the generations and reminder switch marker at log-off', async () => {
  const { local, session } = (await import('../src/lib/browser-keys')).browserKeys;
  for (const key of [...local.clear, local.clearLast, ...Object.keys(local.keep)]) localStorage.setItem(key, 'sample');
  for (const key of session.clear) sessionStorage.setItem(key, 'sample');
  for (const prefix of local.clearPrefixes) localStorage.setItem(prefix + 'sample', 'sample');
  for (const prefix of session.clearPrefixes) sessionStorage.setItem(prefix + 'sample', 'sample');
  await (await import('./connect')).logOff('local');
  expect(Object.keys(sessionStorage)).toEqual([]);
  expect(Object.keys(localStorage).sort()).toEqual([
    'health_roadmap_local_erase_generation', 'health_roadmap_log_off_id', 'hr_reminders_switch_cancelled',
  ]);
});
