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
const OWED_KEY = 'hr_reminders_cancel_owed';
const T = (n: number) => `2026-11-0${n}T00:00:00.000Z`;
const row = (token: string, status: 'active' | 'cancelled', n: number, provider: ReminderTokenRow['provider'] = 'dropbox'): ReminderTokenRow =>
  ({ status, token, email: ADDRESS, provider, updatedAt: T(n), lamport: n });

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

/** One app open: fresh modules over the same cloud and the same browser storage. */
async function open(cloud: MemoryCloud) {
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
  await data.initRoadmapStore(new MemoryAdapter(cloud));
  data.setPreEraseHook(reminders.cancelRemindersForErase); // as standalone/app.tsx registers it
  posts.length = 0;
  return { data, reminders };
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
      cloudWrites(cloud, { status: 'cancelled', token: '', email: '', provider: 'dropbox', updatedAt: T(5), lamport: 5 }, (f) => { f.meta.eraseEpoch = 1; });
      return new Response(JSON.stringify({ token: B, email: OTHER }));
    };
    await expect(first.reminders.optInToReminders(backend, { email: OTHER })).rejects.toThrow(/superseded/);
    expect(cancels().map((p) => p.token)).toEqual([B]);
    // Kept on this device: the token and its provider, nothing else.
    expect(JSON.parse(localStorage.getItem(OWED_KEY)!)).toEqual([{ token: B, provider: backend }]);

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

  it('an owed token the record holds active at the next open is live consent: no cancel, no longer owed (I3)', async () => {
    const cloud = seed(row(B, 'active', 2));
    localStorage.setItem(OWED_KEY, JSON.stringify([{ token: B, provider: 'dropbox' }]));
    const next = await open(cloud);
    await next.reminders.autoEnrolReminders('dropbox');
    expect(cancels()).toEqual([]);
    expect(localStorage.getItem(OWED_KEY)).toBeNull();
    expect(next.data.getReminderOptIn()).toMatchObject({ status: 'active', token: B });
  });
});
