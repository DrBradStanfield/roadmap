/**
 * US-09 AC45: a cloud sign-in that began before a log-off on this device, in
 * any tab, does not complete. One tab starts a Dropbox or Google Drive sign-in
 * and leaves for the provider; another tab logs off; the first tab comes back
 * as a fresh page and opens as a guest, with nothing saved. A log-off and an
 * erase both keep the log-off id, and the id names no account.
 *
 * Real pkce, adapters, connect.ts, boot() and resolveBackend(); fakes only at
 * fetch, Sentry and reload. Each module graph stands in for one page, sharing
 * one window and localStorage. Each tab owns its pending sign-in. Synthetic tokens; no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const capture = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn(), Sentry: { captureException: capture } }));
vi.mock('../src/lib/server-api', () => ({ trackProductEvent: vi.fn() }));

const BACKEND_KEY = 'health_roadmap_backend';
const SIGN_IN_UNFINISHED = 'Sign-in did not finish because this browser was logged off. Please try again.';
const STORAGE_FULL = "This browser's storage is full, so your sign-in could not be kept.";
const LOG_OFF_ID_KEY = 'health_roadmap_log_off_id';
const EMAIL = 'person@example.test';
const DRIVE_SCOPE = 'openid email https://www.googleapis.com/auth/drive.file';
const PROVIDER = {
  dropbox: { pkce: 'health_roadmap_dropbox_pkce', saved: ['health_roadmap_dropbox_tokens', 'health_roadmap_dropbox'], exchange: 'https://api.dropboxapi.com/oauth2/token' },
  'google-drive': { pkce: 'health_roadmap_gdrive_pkce', saved: ['health_roadmap_gdrive_tokens', 'health_roadmap_gdrive'], exchange: '/api/google-token' },
} as const;
type Cloud = keyof typeof PROVIDER;

// Refuses every write to refusedKey whatever its size (a real full store refuses only a write that grows it), and only that key (real blocked storage refuses every write), so these rows reach wider than a real browser does.
function makeStorage(onChange: (key: string) => void): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    key: (i: number) => [...values.keys()][i] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (key === refusedKey) throw refused === 'full' ? new DOMException('full', 'QuotaExceededError') : new DOMException('blocked', 'SecurityError');
      const changed = values.get(key) !== String(value);
      values.set(key, String(value));
      if (changed) onChange(key);
      if (key === logOffAfterKey) values.set(LOG_OFF_ID_KEY, 'other-tab-log-off'); // another tab's log-off, in that instant
    },
    removeItem: (key: string) => {
      if (values.delete(key)) onChange(key);
    },
    clear: () => values.clear(),
  } as unknown as Storage;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const idToken = () => `h.${btoa(JSON.stringify({ email: EMAIL, email_verified: true })).replace(/=+$/, '')}.s`;

let calls: string[];
/** Set to log off in the other tab while the code exchange is out. */
let logOffDuringExchange = false;
/** A key this browser refuses to store, as a full or a blocked device store does. */
let refusedKey: string | null = null;
let refused: 'full' | 'blocked' = 'full';
/** A key whose write another tab's log-off follows at once. */
let logOffAfterKey: string | null = null;
async function fakeFetch(input: RequestInfo | URL): Promise<Response> {
  const url = String(input);
  calls.push(url);
  if (logOffDuringExchange && (url === PROVIDER.dropbox.exchange || url.endsWith(PROVIDER['google-drive'].exchange))) await other.logOff('local');
  if (url === PROVIDER.dropbox.exchange) return json({ access_token: 'at-new', refresh_token: 'rt-new', expires_in: 14400 });
  if (url.endsWith(PROVIDER['google-drive'].exchange)) return json({ accessToken: 'at-new', refreshToken: 'rt-new', expiresIn: 3600, idToken: idToken() });
  return json({ error_summary: 'path/not_found/..' }, 409);
}

let session: Map<string, string>;
/** The tab that logs off. */
let other: typeof import('./connect');

beforeEach(async () => {
  vi.resetModules();
  const page = Object.assign(new EventTarget(), {
    location: { search: '', origin: 'https://example.test', pathname: '/roadmap/', hash: '' },
    history: { state: null, replaceState: vi.fn() },
  });
  vi.stubGlobal('window', page);
  vi.stubGlobal('location', Object.assign(page.location, { reload: vi.fn(), assign: vi.fn() }));
  vi.stubGlobal('history', page.history);
  vi.stubGlobal('localStorage', makeStorage((key) => {
    window.dispatchEvent(Object.assign(new Event('storage'), { key }));
  }));
  session = new Map();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => session.get(k) ?? null,
    setItem: (k: string, v: string) => void session.set(k, v),
    removeItem: (k: string) => void session.delete(k),
  });
  const document = new EventTarget();
  Object.defineProperty(document, 'visibilityState', { value: 'hidden' });
  vi.stubGlobal('document', document);
  calls = [];
  logOffDuringExchange = false;
  refusedKey = null;
  refused = 'full';
  logOffAfterKey = null;
  capture.mockClear();
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  other = await import('./connect');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A tab presses connect and leaves for the provider. */
async function startSignIn(cloud: Cloud): Promise<void> {
  vi.resetModules();
  const { adapterFor } = await import('./connect');
  void adapterFor(cloud)!.connect();
  await vi.waitFor(() => expect(location.assign).toHaveBeenCalled());
}

/** The same tab back from the provider: a fresh page on the redirect URL. */
async function returningTab(cloud: Cloud) {
  const { state } = JSON.parse(session.get(PROVIDER[cloud].pkce) ?? '{}') as { state?: string };
  const scope = cloud === 'google-drive' ? `&scope=${encodeURIComponent(DRIVE_SCOPE)}` : '';
  location.search = `?code=c&state=${state}${scope}`;
  vi.resetModules();
  const { boot } = await import('./boot');
  const { resolveBackend } = await import('./resolve-backend');
  return boot(resolveBackend, async () => undefined);
}

const saved = (cloud: Cloud) => [...PROVIDER[cloud].saved, BACKEND_KEY].map((key) => localStorage.getItem(key));

describe.each(['dropbox', 'google-drive'] as const)('US-09 AC45: a %s sign-in across a log-off in another tab', (cloud) => {
  it('a return whose sign-in began before the log-off saves nothing and opens as a guest', async () => {
    await startSignIn(cloud);
    // US-09 AC82: the tab at the provider keeps its own session until its return.
    const returningSession = session;
    session = new Map();
    try { await other.logOff('local'); } finally { session = returningSession; }

    const booted = await returningTab(cloud);
    expect(booted.backend).toBe('local');
    expect((await import('../src/storage/sign-in-state')).currentSignIn()).toEqual({ kind: 'none' }); // a guest (US-09 AC48)
    expect(booted.refused).toBe(SIGN_IN_UNFINISHED); // said, not reported (lead C29)
    expect(saved(cloud)).toEqual(saved(cloud).map(() => null));
    expect(calls.some((url) => url.endsWith(PROVIDER[cloud].exchange))).toBe(false);
    expect(session.get(PROVIDER[cloud].pkce)).toBeUndefined();
    expect(capture).not.toHaveBeenCalled();
  });

  it('US-09 AC60: a log-off while the code exchange is out saves nothing and says the sign-in did not finish', async () => {
    await startSignIn(cloud);
    logOffDuringExchange = true;

    const booted = await returningTab(cloud);
    expect(booted.backend).toBe('local');
    expect(booted.refused).toBe(SIGN_IN_UNFINISHED);
    expect(calls.some((url) => url.endsWith(PROVIDER[cloud].exchange))).toBe(true);
    expect(saved(cloud)).toEqual(saved(cloud).map(() => null));
    expect(capture).not.toHaveBeenCalled();
  });

  it('US-09 AC71: a sign-in a full store cannot keep, with no log-off, opens as a guest and says the storage is full', async () => {
    await startSignIn(cloud);
    refusedKey = PROVIDER[cloud].saved.at(-1)!; // the last entry: the first is saved, then taken back
    refused = 'full';

    const booted = await returningTab(cloud);
    expect(booted.backend).toBe('local');
    expect(booted.refused).toBe(STORAGE_FULL);
    expect(calls.some((url) => url.endsWith(PROVIDER[cloud].exchange))).toBe(true);
    expect(saved(cloud)).toEqual(saved(cloud).map(() => null));
    expect(capture).not.toHaveBeenCalled(); // a full device store is not a defect
  });

  it('US-09 AC71: a sign-in blocked storage refuses, not full, ends as before, with no line', async () => {
    await startSignIn(cloud);
    refusedKey = PROVIDER[cloud].saved[0];
    refused = 'blocked';

    const booted = await returningTab(cloud);
    expect(booted.backend).toBe('local');
    expect(booted.refused).toBeUndefined();
    expect(calls.some((url) => url.endsWith(PROVIDER[cloud].exchange))).toBe(true);
    expect(saved(cloud)).toEqual(saved(cloud).map(() => null));
  });

  describe.each([
    { cause: 'a full store', line: STORAGE_FULL, loggedOff: false, refuse: () => { refusedKey = BACKEND_KEY; refused = 'full'; } },
    { cause: 'blocked storage', line: undefined, loggedOff: false, refuse: () => { refusedKey = BACKEND_KEY; refused = 'blocked'; } },
    { cause: 'a log-off in another tab right after the tokens are saved', line: undefined, loggedOff: true, refuse: () => { logOffAfterKey = PROVIDER[cloud].saved.at(-1)!; } },
  ])('US-09 AC72: the chosen provider refused by $cause', ({ line, loggedOff, refuse }) => {
    it('opens as a guest, takes back the tokens this return saved, and shows the full-store line only for a full store', async () => {
      await startSignIn(cloud);
      refuse();

      const booted = await returningTab(cloud);
      expect(booted.backend).toBe('local');
      expect(booted.refused).toBe(line);
      expect(saved(cloud)).toEqual(saved(cloud).map(() => null)); // no tokens, no choice
      expect(capture).not.toHaveBeenCalled(); // not a defect
    });

    it("leaves a different remembered provider's tokens and choice untouched", async () => {
      const kept = cloud === 'dropbox' ? 'google-drive' : 'dropbox';
      const keptTokens = JSON.stringify({ accessToken: 'at-old', refreshToken: 'rt-old', expiresAt: Date.now() + 3_600_000 });
      localStorage.setItem(PROVIDER[kept].saved[0], keptTokens);
      localStorage.setItem(PROVIDER[kept].saved[1], '{}');
      localStorage.setItem(BACKEND_KEY, kept);
      await startSignIn(cloud);
      refuse();

      const booted = await returningTab(cloud);
      expect(booted.refused).toBe(line);
      expect(booted.backend).toBe(loggedOff ? 'local' : kept); // opens on the remembered provider
      expect(PROVIDER[cloud].saved.map((key) => localStorage.getItem(key))).toEqual([null, null]);
      expect(PROVIDER[kept].saved.map((key) => localStorage.getItem(key))).toEqual([keptTokens, '{}']);
      // After a log-off the old choice's sign-in is stale, so the load forgets the choice
      // (resolveRemembered, as any load after a log-off does), not the take-back.
      expect(localStorage.getItem(BACKEND_KEY)).toBe(loggedOff ? null : kept);
    });
  });

  it.each(['full', 'blocked'] as const)('US-09 AC72: a Reconnect to the provider already chosen (US-09 AC48) whose choice write is refused (%s) opens connected, with no line', async (how) => {
    localStorage.setItem(BACKEND_KEY, cloud); // the choice and config kept, the tokens gone
    localStorage.setItem(PROVIDER[cloud].saved[1], '{}');
    await startSignIn(cloud);
    refusedKey = BACKEND_KEY;
    refused = how;

    const booted = await returningTab(cloud);
    expect(booted.backend).toBe(cloud);
    expect(booted.refused).toBeUndefined();
    expect(JSON.parse(localStorage.getItem(PROVIDER[cloud].saved[0]) ?? 'null')).toMatchObject({ accessToken: 'at-new', refreshToken: 'rt-new' });
    expect(localStorage.getItem(BACKEND_KEY)).toBe(cloud);
  });

  it('control: a return with no log-off in between signs in', async () => {
    await other.logOff('local'); // an earlier log-off, before the sign-in began
    await startSignIn(cloud);

    const booted = await returningTab(cloud);
    expect(booted.backend).toBe(cloud);
    expect(JSON.parse(localStorage.getItem(PROVIDER[cloud].saved[0]) ?? 'null')).toMatchObject({ accessToken: 'at-new', refreshToken: 'rt-new' });
    expect(localStorage.getItem(BACKEND_KEY)).toBe(cloud);
    if (cloud === 'google-drive') expect(localStorage.getItem('health_roadmap_gdrive')).toContain(EMAIL);
  });
});

describe('US-09 AC45: the log-off id', () => {
  it('survives an erase and a log-off', async () => {
    await other.logOff('local');
    const id = localStorage.getItem(LOG_OFF_ID_KEY);
    expect(id).not.toBeNull();

    vi.resetModules();
    const { RoadmapStore } = await import('../src/storage/roadmap-store');
    const { LocalStorageAdapter } = await import('../src/storage/local-storage-adapter');
    const store = await RoadmapStore.create(new LocalStorageAdapter());
    store.addMeasurement('weight', 80, '2026-01-01', store.shownErase);
    await store.flush();
    expect((await store.deleteAllData()).success).toBe(true);
    expect(localStorage.getItem('health_roadmap_local_erase_generation')).not.toBeNull(); // the erase ran its device wipe
    expect(localStorage.getItem(LOG_OFF_ID_KEY)).toBe(id);

    await other.logOff('local');
    const next = localStorage.getItem(LOG_OFF_ID_KEY);
    expect(next).not.toBeNull();
    expect(next).not.toBe(id);
  });

  it('holds no account or token, only a random id, after a sign-in and a log-off', async () => {
    await startSignIn('google-drive');
    await returningTab('google-drive');
    expect(localStorage.getItem('health_roadmap_gdrive')).toContain(EMAIL);

    await other.logOff('google-drive');
    const id = localStorage.getItem(LOG_OFF_ID_KEY) ?? '';
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(id).not.toContain(EMAIL);
    expect(id).not.toContain('at-new');
    expect(id).not.toContain('rt-new');
  });
});
