// @vitest-environment jsdom
/**
 * US-11 AC20: a superseded enrolment's server cancel that fails is sent again
 * on the next app open, until it lands. Each "open" re-imports the modules and
 * loads the record from the same in-memory cloud, with the same browser
 * storage, as a reload does. The real data layer and store run; only the
 * reminders server and the providers' lookups are stubbed. Fake tokens and
 * addresses only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { rowsOf } from '@roadmap/health-core/reminder-rows';
import { createEmptyFile, type FileReminderOptIn, type ReminderTokenRow, type RoadmapFile } from '@roadmap/health-core/roadmap-file';

vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../src/lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../src/lib/build-flags', () => ({ SHOPIFY_SURFACE: true, LOCAL_FIRST: true }));
vi.mock('./google-config', () => ({ googleDriveConfig: () => ({}) }));
vi.mock('./dropbox-config', () => ({ dropboxConfig: () => ({}) }));

const A = 'test-token-a';
const B = 'test-token-b';
const ADDRESS = 'old-address@example.test';
const OTHER = 'new-address@example.test';
const PROOF = 'test-proof';
const KEPT_AT = Date.now();
const OWED_KEY = 'hr_reminders_cancel_owed';
/** The record this browser has chosen in these tests: the store and the sign-in (`chosenRecord`, US-11 AC6). */
const RECORD = JSON.stringify(['memory', null]);
const T = (n: number) => `2026-11-0${n}T00:00:00.000Z`;
const row = (token: string, status: 'active' | 'cancelled', n: number, provider: ReminderTokenRow['provider'] = 'dropbox'): ReminderTokenRow =>
  ({ status, token, email: ADDRESS, provider, updatedAt: T(n), lamport: n });
const ERASED: FileReminderOptIn = { status: 'cancelled', token: '', email: '', provider: 'dropbox', updatedAt: T(5), lamport: 5 };

type Posted = { op: string; token?: string; idToken?: string };
const posts: Posted[] = [];
const cancels = () => posts.filter((p) => p.op === 'cancel');
let answer: (body: Posted) => Response | Promise<Response> = () => new Response('{}', { status: 200 });

function seed(optIn?: FileReminderOptIn): MemoryCloud {
  const cloud = new MemoryCloud();
  const file = createEmptyFile({ deviceId: 'dev_seed', now: T(1) });
  if (optIn) file.reminderOptIn = optIn;
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  return cloud;
}

/** Another device's save, straight into the cloud copy. */
function cloudWrites(cloud: MemoryCloud, next: FileReminderOptIn | undefined, change: (f: RoadmapFile) => void = () => {}) {
  const entry = cloud.files.get(ROADMAP_FILE_NAME)!;
  const file = JSON.parse(entry.json) as RoadmapFile;
  file.reminderOptIn = next;
  change(file);
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: entry.version + 1 });
}

/** One app open: fresh modules over the same cloud and the same browser storage. `failLoad`: the
 *  chosen cloud cannot be read, so boot's real `startOnBackend` runs the page on the device record. */
async function open(cloud: MemoryCloud, failLoad = false) {
  vi.resetModules();
  vi.restoreAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const data = await import('../src/lib/roadmap-data');
  const reminders = await import('./reminders');
  const { RoadmapStore } = await import('../src/storage/roadmap-store');
  const storage = await import('../src/storage');
  const { MemoryAdapter } = await import('@roadmap/health-core/memory-adapter');
  vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockImplementation(() => () => {});
  vi.spyOn(storage.DropboxAdapter.prototype, 'accountEmail').mockResolvedValue(OTHER);
  vi.spyOn(storage.GitHubAdapter.prototype, 'accountEmail').mockResolvedValue(OTHER);
  vi.spyOn(storage.GoogleDriveAdapter.prototype, 'getReminderIdToken').mockResolvedValue(PROOF);
  const adapter = new MemoryAdapter(cloud);
  if (failLoad) {
    // The class from this open's module graph, so connect's isStorageFailure() takes it.
    const { StorageError } = await import('@roadmap/health-core/adapter');
    vi.spyOn(adapter, 'read').mockRejectedValue(new StorageError('Drive unreachable (test)', undefined, undefined, 503, undefined, 'no-answer'));
    const { startOnBackend } = await import('./connect');
    expect((await startOnBackend({ adapter, backend: 'google-drive' }, data.initRoadmapStore)).backend).toBe('local');
  } else await data.initRoadmapStore(adapter);
  data.setPreEraseHook(reminders.cancelRemindersForErase); // as standalone/app.tsx registers it
  posts.length = 0;
  return { data, reminders, storage };
}

/** An erase from another device lands while this page's automatic Turn on is out; the cancel of the token it got fails. */
async function oweAfterErase(cloud: MemoryCloud, backend: 'dropbox' | 'google-drive') {
  const page = await open(cloud);
  answer = (body) => {
    if (body.op === 'cancel') return new Response('{}', { status: 503 });
    cloudWrites(cloud, ERASED, (f) => { f.meta.eraseEpoch = 1; });
    return new Response(JSON.stringify({ token: B, email: OTHER }));
  };
  await expect(page.reminders.optInToReminders(backend, { silent: { from: undefined } })).rejects.toThrow(/superseded/);
  expect(JSON.parse(localStorage.getItem(OWED_KEY)!)).toEqual([{ token: B, provider: backend, record: RECORD, keptAt: expect.any(Number) }]);
  answer = () => new Response('{}', { status: 200 });
  return page;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('health_roadmap_backend', 'memory');
  answer = () => new Response('{}', { status: 200 });
  vi.stubGlobal('fetch', vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Posted;
    posts.push(body);
    return answer(body);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('US-11 AC20: a failed cancel of a superseded enrolment is sent again on the next open', () => {
  it.each([
    ['dropbox', undefined],
    ['google-drive', PROOF],
  ] as const)('an erase during a %s Turn on: the cancel is retried on each open until it lands, then never again', async (backend, idToken) => {
    const cloud = seed();
    const first = await open(cloud);
    answer = (body) => {
      if (body.op === 'cancel') return new Response('{}', { status: 503 });
      // Another device erases while the enrolment is out.
      cloudWrites(cloud, ERASED, (f) => { f.meta.eraseEpoch = 1; });
      return new Response(JSON.stringify({ token: B, email: OTHER }));
    };
    await expect(first.reminders.optInToReminders(backend, { email: OTHER })).rejects.toThrow(/superseded/);
    expect(cancels().map((p) => p.token)).toEqual([B]);
    // Kept on this device: the token, its provider, the chosen record and when it was kept.
    expect(JSON.parse(localStorage.getItem(OWED_KEY)!)).toEqual([{ token: B, provider: backend, record: RECORD, keptAt: expect.any(Number) }]);

    // Next open: no answer again; still owed.
    answer = (body) => { if (body.op === 'cancel') throw new TypeError('Failed to fetch'); return new Response('{}'); };
    await (await open(cloud)).reminders.autoEnrolReminders(backend);
    expect(cancels().map((p) => p.token)).toEqual([B]);

    // The open after: it lands, with the Drive proof when the row was Drive's.
    answer = () => new Response('{}', { status: 200 });
    await (await open(cloud)).reminders.autoEnrolReminders(backend);
    expect(cancels()).toEqual([{ op: 'cancel', token: B, ...(idToken ? { idToken } : {}) }]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();

    // Once landed, no later open sends it.
    await (await open(cloud)).reminders.autoEnrolReminders(backend);
    expect(cancels()).toEqual([]);
  });

  it('a Turn off during a cloud switch\'s enrolment: the new token\'s failed cancel lands on the next open', async () => {
    const cloud = seed(row(A, 'active', 1));
    const first = await open(cloud);
    answer = async (body) => {
      if (body.op === 'cancel') return new Response('{}', { status: body.token === B ? 500 : 200 });
      // The person turns reminders off while the new cloud's enrolment is out.
      await first.reminders.cancelReminders();
      return new Response(JSON.stringify({ token: B, email: OTHER }));
    };
    await first.reminders.autoEnrolReminders('github');
    expect(cancels().map((p) => p.token)).toEqual([A, A, B]);
    expect(rowsOf(first.data.getReminderOptIn()).map((r) => [r.token, r.status])).toEqual([[A, 'cancelled']]);

    answer = () => new Response('{}', { status: 200 });
    await (await open(cloud)).reminders.autoEnrolReminders('github');
    expect(cancels().map((p) => p.token)).toEqual([B]);
    await (await open(cloud)).reminders.autoEnrolReminders('github');
    expect(cancels()).toEqual([]);
  });

  it('drops a cancel older than 30 days unsent and sends one exactly 30 days old', async () => {
    const { reminders } = await open(seed(ERASED));
    vi.spyOn(Date, 'now').mockReturnValue(KEPT_AT);
    const cutoff = KEPT_AT - 30 * 24 * 60 * 60 * 1000;
    localStorage.setItem(OWED_KEY, JSON.stringify([
      { token: A, provider: 'dropbox', record: RECORD, keptAt: cutoff - 1 },
      { token: B, provider: 'dropbox', record: RECORD, keptAt: cutoff },
    ]));
    await reminders.autoEnrolReminders('dropbox');
    expect(cancels()).toEqual([{ op: 'cancel', token: B }]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
  });

  it('an owed token the record holds active at the next open is live consent: no cancel, no longer owed (I3)', async () => {
    const cloud = seed(row(B, 'active', 2));
    localStorage.setItem(OWED_KEY, JSON.stringify([{ token: B, provider: 'dropbox', record: RECORD, keptAt: KEPT_AT }]));
    const next = await open(cloud);
    await next.reminders.autoEnrolReminders('dropbox');
    expect(cancels()).toEqual([]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
    expect(next.data.getReminderOptIn()).toMatchObject({ status: 'active', token: B });
  });

  it('an owed token held active in a row beneath a newer one is live consent too (US-17 AC19)', async () => {
    const cloud = seed({ ...row(A, 'active', 3), tokens: [row(B, 'active', 2)] });
    localStorage.setItem(OWED_KEY, JSON.stringify([{ token: B, provider: 'dropbox', record: RECORD, keptAt: KEPT_AT }]));
    await (await open(cloud)).reminders.autoEnrolReminders('dropbox');
    expect(cancels()).toEqual([]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
  });

  it('another token held active is not consent for the owed one: the owed token is still cancelled (I3 reads the token)', async () => {
    const cloud = seed(row(A, 'active', 3));
    localStorage.setItem(OWED_KEY, JSON.stringify([{ token: B, provider: 'dropbox', record: RECORD, keptAt: KEPT_AT }]));
    await (await open(cloud)).reminders.autoEnrolReminders('dropbox');
    expect(cancels().map((p) => p.token)).toEqual([B]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
  });

  it('a Drive token the record turns active while its proof is fetched gets no cancel (I3: decided after the proof)', async () => {
    const cloud = seed(row(A, 'active', 1, 'google-drive'));
    localStorage.setItem(OWED_KEY, JSON.stringify([{ token: B, provider: 'google-drive', record: RECORD, keptAt: KEPT_AT }]));
    const next = await open(cloud);
    vi.spyOn(next.storage.GoogleDriveAdapter.prototype, 'getReminderIdToken').mockImplementation(async () => {
      next.data.setReminderRows([{ status: 'active', token: B, email: ADDRESS, provider: 'google-drive' }], next.data.getShownErase());
      return PROOF;
    });
    await next.reminders.autoEnrolReminders('google-drive');
    expect(cancels()).toEqual([]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
  });

  it('another tab\'s accepted Turn on while this open fetches the Drive proof: the owed cancel is not sent', async () => {
    const cloud = seed();
    await oweAfterErase(cloud, 'google-drive');
    const page = await open(cloud);
    vi.spyOn(page.storage.GoogleDriveAdapter.prototype, 'getReminderIdToken').mockImplementation(async () => {
      localStorage.removeItem(OWED_KEY); // the other tab's forgetOwedCancels
      return PROOF;
    });
    await page.reminders.autoEnrolReminders('google-drive');
    expect(cancels()).toEqual([]);
  });

  it('a Turn on the server takes drops every owed cancel: a refreshed row may be the one it turned back on (I3)', async () => {
    const cloud = seed();
    const page = await oweAfterErase(cloud, 'dropbox');
    // Rows are keyed by address: the server turns row B back on and returns no token, so nothing is written.
    answer = (body) => new Response(JSON.stringify(body.op === 'optin' ? { email: OTHER } : {}));
    expect(await page.reminders.optInToReminders('dropbox')).toEqual({ email: OTHER, refreshed: true });
    await (await open(cloud)).reminders.autoEnrolReminders('dropbox');
    expect(cancels()).toEqual([]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
  });

  it('an owed cancel is sent only while its own record is open: another store\'s record leaves it owed', async () => {
    const cloud = seed();
    await oweAfterErase(cloud, 'google-drive');
    // Turned on with Drive again elsewhere: the verified lane gives back the same token, now active in the record.
    cloudWrites(cloud, row(B, 'active', 6, 'google-drive'));
    localStorage.setItem('health_roadmap_backend', 'test-other-store');
    await (await open(seed(row(A, 'active', 1)))).reminders.autoEnrolReminders('dropbox');
    expect(cancels()).toEqual([]);
    expect(JSON.parse(localStorage.getItem(OWED_KEY)!)).toEqual([{ token: B, provider: 'google-drive', record: RECORD, keptAt: expect.any(Number) }]);
    // Back on its own record, which holds it active: no cancel, no longer owed.
    localStorage.setItem('health_roadmap_backend', 'memory');
    await (await open(cloud)).reminders.autoEnrolReminders('google-drive');
    expect(cancels()).toEqual([]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
  });

  it('an open whose Drive record cannot be read runs on the device record: the owed cancel waits for an open of the Drive record', async () => {
    const cloud = seed();
    await oweAfterErase(cloud, 'google-drive');
    // Turned on with Drive again elsewhere: the verified lane gives back the same token, now active in the record.
    cloudWrites(cloud, row(B, 'active', 6, 'google-drive'));
    // The next open cannot read the Drive file and falls back on-device; the device record holds no token.
    const fallback = await open(cloud, true);
    await fallback.reminders.autoEnrolReminders('local');
    expect(cancels()).toEqual([]);
    expect(JSON.parse(localStorage.getItem(OWED_KEY)!)).toEqual([{ token: B, provider: 'google-drive', record: RECORD, keptAt: expect.any(Number) }]);
    // The open after reads the Drive record, which holds it active: no cancel, no longer owed.
    await (await open(cloud)).reminders.autoEnrolReminders('google-drive');
    expect(cancels()).toEqual([]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
  });

  it('after a log-off every later sign-in is another record: the owed cancel is dropped unsent', async () => {
    const cloud = seed();
    await oweAfterErase(cloud, 'dropbox');
    localStorage.setItem('health_roadmap_log_off_id', 'test-sign-in-2');
    await (await open(cloud)).reminders.autoEnrolReminders('dropbox');
    expect(cancels()).toEqual([]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
  });

  it('after a log-off, an open on the device record drops the owed cancel unsent too', async () => {
    const cloud = seed();
    await oweAfterErase(cloud, 'dropbox');
    localStorage.setItem('health_roadmap_log_off_id', 'test-sign-in-2');
    await (await open(cloud, true)).reminders.autoEnrolReminders('local');
    expect(cancels()).toEqual([]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
  });

  it('another tab switches this browser to another store after this page loaded: that store\'s kept cancel is not sent from this page, nor its Drive proof looked up', async () => {
    const Y = JSON.stringify(['test-store-y', null]);
    localStorage.setItem(OWED_KEY, JSON.stringify([{ token: 'test-token-c', provider: 'google-drive', record: Y, keptAt: KEPT_AT }]));
    const page = await open(seed(row(A, 'active', 1)));
    localStorage.setItem('health_roadmap_backend', 'test-store-y'); // the other tab's switch
    await page.reminders.autoEnrolReminders('dropbox');
    expect(cancels()).toEqual([]);
    expect(page.storage.GoogleDriveAdapter.prototype.getReminderIdToken).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(OWED_KEY)!)).toEqual([{ token: 'test-token-c', provider: 'google-drive', record: Y, keptAt: KEPT_AT }]);
  });

  it('another tab\'s store switch during this open\'s Drive proof lookup: nothing is sent and both entries are kept for their own opens', async () => {
    const Y = JSON.stringify(['test-store-y', null]);
    const kept = [{ token: B, provider: 'google-drive', record: RECORD, keptAt: KEPT_AT }, { token: 'test-token-c', provider: 'dropbox', record: Y, keptAt: KEPT_AT }];
    localStorage.setItem(OWED_KEY, JSON.stringify(kept));
    const page = await open(seed(row(A, 'active', 1)));
    vi.spyOn(page.storage.GoogleDriveAdapter.prototype, 'getReminderIdToken').mockImplementation(async () => {
      localStorage.setItem('health_roadmap_backend', 'test-store-y');
      return PROOF;
    });
    await page.reminders.autoEnrolReminders('dropbox');
    expect(cancels()).toEqual([]);
    expect(JSON.parse(localStorage.getItem(OWED_KEY)!)).toEqual(kept);
  });

  it('an on-device fallback page of the chosen cloud sends nothing, though that cloud is still the chosen store (control)', async () => {
    localStorage.setItem(OWED_KEY, JSON.stringify([{ token: B, provider: 'google-drive', record: RECORD, keptAt: KEPT_AT }]));
    await (await open(seed(), true)).reminders.autoEnrolReminders('local');
    expect(cancels()).toEqual([]);
    expect(JSON.parse(localStorage.getItem(OWED_KEY)!)).toEqual([{ token: B, provider: 'google-drive', record: RECORD, keptAt: expect.any(Number) }]);
  });

  it('another tab switches this browser to another store while this page\'s Turn on is out: the failed cancel is not kept under that store', async () => {
    const cloud = seed();
    const page = await open(cloud);
    answer = (body) => {
      if (body.op === 'cancel') return new Response('{}', { status: 503 });
      cloudWrites(cloud, ERASED, (f) => { f.meta.eraseEpoch = 1; });
      localStorage.setItem('health_roadmap_backend', 'test-store-y'); // the other tab's switch
      return new Response(JSON.stringify({ token: B, email: OTHER }));
    };
    await expect(page.reminders.optInToReminders('dropbox', { email: OTHER })).rejects.toThrow(/superseded/);
    expect(cancels().map((p) => p.token)).toEqual([B]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
  });
});
