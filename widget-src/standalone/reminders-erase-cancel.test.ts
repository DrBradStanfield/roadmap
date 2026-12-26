// @vitest-environment jsdom
/**
 * US-11 AC4b: a Turn off whose cancel request is still out when "Delete all my
 * data" runs writes nothing into the erased record. The real data layer and
 * store run here over an in-memory cloud; only the reminders server is stubbed.
 * Synthetic address and token, no live provider.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';

vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../src/lib/server-api', () => ({ trackProductEvent: vi.fn() }));

const ADDRESS = 'synthetic-person@example.com';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('health_roadmap_backend', 'memory'); // a cloud page, its backend remembered
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('US-11 AC4b: a Turn off in flight during an erase leaves the erased record without the old opt-in', () => {
  // 'shown': the page has caught up with the erase before the cancel answers.
  // Before the fix the write took the shown erase as it landed, the new one,
  // so it was accepted; it now carries the erase shown when Turn off was asked.
  // 'not yet shown': the erase has landed but the page still shows the old
  // one. This passed before the fix too: the store compares the stamp (the
  // old shown erase, passed or defaulted) with the copy's real erase, which
  // has moved. Pinned so work on the store's default stamp (H18-H24) cannot
  // undo it silently.
  it.each([['shown', true], ['not yet shown', false]] as const)('an erase that lands, %s, while the cancel request is out keeps no token or address', async (_case, shown) => {
    const data = await import('../src/lib/roadmap-data');
    const { cancelReminders } = await import('./reminders');
    const cloud = new MemoryCloud();
    await data.initRoadmapStore(new MemoryAdapter(cloud));
    expect(data.setReminderRows([{ status: 'active', token: 'test-token-good', email: ADDRESS, provider: 'dropbox' }], data.getShownErase())).toBe(true);
    await data.flushRoadmapStore();

    let release!: () => void;
    const answered = new Promise<void>((r) => { release = r; });
    let sent!: () => void;
    const cancelSent = new Promise<void>((r) => { sent = r; });
    vi.stubGlobal('fetch', vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (JSON.parse(String(init?.body)).op === 'cancel') { sent(); await answered; }
      return new Response('{}', { status: 200 });
    }));

    const turningOff = cancelReminders();
    await cancelSent;
    // "Delete all my data" runs to the end, and the page may show the erased record.
    const before = data.getEraseIdentity();
    expect((await data.deleteUserData()).success).toBe(true);
    expect(data.getEraseIdentity()).not.toBe(before);
    if (shown) data.markEraseShown(data.getEraseIdentity());
    expect(data.getShownErase() === before).toBe(!shown);
    release();
    await turningOff;
    await data.flushRoadmapStore();

    // Reminders read off (US-11 AC4), with no address or token left.
    const optIn = data.getReminderOptIn();
    expect(optIn?.status).toBe('cancelled');
    expect(optIn?.email ?? '').toBe('');
    expect(optIn?.token ?? '').toBe('');
    const stored = JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
    expect(JSON.stringify(stored)).not.toContain(ADDRESS);
    expect(JSON.stringify(stored)).not.toContain('test-token-good');
  });
});

// US-11 AC4c (lead S59b): an erase cancels every active reminders token it
// sees, from its first read of the opt-in until the swap. Another device's
// Turn on (its own row, token B) can be merged in while the erase waits on
// the Drive proof (W1) or on the chat erase (W2); that row was left live,
// still emailing a person whose record is erased.
const TOKEN_A = 'test-token-good';
const TOKEN_B = 'test-token-b';
const PROOF = 'test-proof-good';
const REMOTE = 'hr:remote-changed';

type Posted = { op: string; token?: string; idToken?: string };

/** The page's cloud, whose record writes can be held: each write awaits `hold`, if set, before it goes.
 *  Built on the adapter module the store loads after resetModules, so its ConflictError is the one the store knows. */
async function heldCloud(cloud: MemoryCloud) {
  const { MemoryAdapter: Adapter } = await import('@roadmap/health-core/memory-adapter');
  return new (class extends Adapter {
    hold: ((body: RoadmapFile) => Promise<void>) | null = null;
    async write(...args: Parameters<MemoryAdapter['write']>) {
      if (args[0] === ROADMAP_FILE_NAME && this.hold) await this.hold(args[1] as RoadmapFile);
      return super.write(...args);
    }
  })(cloud);
}

/** Lets queued work run until `done` holds (at most about two seconds). */
async function settle(done: () => boolean): Promise<void> {
  for (let i = 0; i < 2000 && !done(); i++) await new Promise((r) => setTimeout(r, 1));
}
async function until(done: () => boolean): Promise<void> {
  await settle(done);
  expect(done()).toBe(true);
}

async function eraseSetUp(own = true) {
  const data = await import('../src/lib/roadmap-data');
  const reminders = await import('./reminders');
  const { RoadmapStore } = await import('../src/storage/roadmap-store');
  const { GoogleDriveAdapter } = await import('../src/storage');
  const { ChatSession } = await import('@roadmap/health-core/chat-session');
  const { Sentry } = await import('../src/lib/sentry');
  const { trackProductEvent } = await import('../src/lib/server-api');
  // The page's own store, so the test can run its re-read as the poll would.
  let page!: import('../src/storage/roadmap-store').RoadmapStore;
  vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockImplementation(function (this: import('../src/storage/roadmap-store').RoadmapStore) {
    page = this;
    return () => {};
  });
  const cloud = new MemoryCloud();
  const held = await heldCloud(cloud);
  await data.initRoadmapStore(held);
  data.setPreEraseHook(reminders.cancelRemindersForErase); // as standalone/app.tsx registers it
  if (own) {
    expect(data.setReminderRows([{ status: 'active', token: TOKEN_A, email: ADDRESS, provider: 'google-drive' }], data.getShownErase())).toBe(true);
    await data.flushRoadmapStore();
  }

  const posts: Posted[] = [];
  const keepalive: boolean[] = [];
  const refuse = new Set<string>();
  vi.stubGlobal('fetch', vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Posted;
    posts.push(body);
    keepalive.push(init?.keepalive === true);
    return new Response('{}', { status: body.token && refuse.has(body.token) ? 500 : 200 });
  }));

  /** Another device: its own store over the same cloud, its writes counted apart from the page's, and
   *  its own announces kept off the page's window listeners (US-17 AC19 review, R7). */
  const otherWrites = { count: 0 };
  const otherAnnounced: unknown[] = [];
  const asOtherDevice = async <T>(act: (other: Awaited<ReturnType<typeof RoadmapStore.create>>) => Promise<T>): Promise<T> => {
    const adapter = new MemoryAdapter(cloud);
    const write = adapter.write.bind(adapter);
    adapter.write = (...args: Parameters<typeof adapter.write>) => { otherWrites.count += 1; return write(...args); };
    const other = await RoadmapStore.create(adapter);
    const dispatch = window.dispatchEvent.bind(window);
    const sink = vi.spyOn(window, 'dispatchEvent').mockImplementation((event: Event) =>
      event.type === REMOTE ? (otherAnnounced.push((event as CustomEvent).detail), true) : dispatch(event));
    try { return await act(other); } finally { sink.mockRestore(); }
  };
  /** Another device turns reminders on with its own row, and this page re-reads the cloud. */
  const otherDeviceTurnsOn = async (token = TOKEN_B) => {
    await asOtherDevice(async (other) => {
      expect(other.setReminderRows([{ status: 'active', token, email: ADDRESS, provider: 'dropbox' }], other.shownErase)).toBe(true);
      await other.flush();
    });
    return page.refreshFromRemote();
  };
  /** Another device erases first, then turns reminders on; this page re-reads both in. */
  const otherDeviceErasesThenTurnsOn = async (reread = true) => {
    await asOtherDevice(async (other) => {
      expect((await other.deleteAllData()).success).toBe(true);
      expect(other.setReminderRows([{ status: 'active', token: TOKEN_B, email: ADDRESS, provider: 'dropbox' }], other.eraseIdentity)).toBe(true);
      await other.flush();
    });
    return reread ? page.refreshFromRemote() : false;
  };
  /** Another device turns reminders on, written straight to the cloud, with no re-read here. */
  const otherDeviceWrites = async () => {
    await asOtherDevice(async (other) => {
      expect(other.setReminderRows([{ status: 'active', token: TOKEN_B, email: ADDRESS, provider: 'dropbox' }], other.shownErase)).toBe(true);
      await other.flush();
    });
  };
  const proof = vi.spyOn(GoogleDriveAdapter.prototype, 'getReminderIdToken');
  proof.mockResolvedValue(PROOF);
  return { data, cloud, held, posts, keepalive, refuse, otherDeviceTurnsOn, otherDeviceErasesThenTurnsOn, otherDeviceWrites, otherWrites, otherAnnounced, proof, ChatSession, Sentry, trackProductEvent };
}

describe('US-11 AC4c: an erase cancels every active reminders token it sees (lead S59b)', () => {
  beforeEach(() => vi.clearAllMocks()); // the Sentry and event mocks outlive resetModules
  afterEach(() => vi.restoreAllMocks());

  it.each(['first read', 'conflict retry'])('US-11 AC15 cancels a token first seen on the final save’s %s', async (when) => {
    const t = await eraseSetUp();
    if (when === 'first read') {
      t.proof.mockImplementation(async () => { await t.otherDeviceWrites(); return PROOF; });
    } else {
      t.held.hold = async () => {
        t.held.hold = null;
        await t.otherDeviceWrites();
      };
    }
    expect((await t.data.deleteUserData()).success).toBe(true);
    expect(t.posts).toEqual([{ op: 'cancel', token: TOKEN_B }, { op: 'cancel', token: TOKEN_A, idToken: PROOF }]);
    expect(t.keepalive).toEqual([true, true]);
  });

  it('US-11 AC15 an opt-in first met on the final save leaves the landed erased record with the cancelled marker', async () => {
    const t = await eraseSetUp(false); // this device never saw an opt-in before the swap
    t.held.hold = async () => {
      t.held.hold = null;
      await t.otherDeviceWrites();
    };
    expect((await t.data.deleteUserData()).success).toBe(true);
    expect(t.posts).toEqual([{ op: 'cancel', token: TOKEN_B }]);
    const stored = JSON.parse(t.cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
    expect(stored.reminderOptIn).toMatchObject({ status: 'cancelled', token: '', email: '', provider: 'dropbox' });
    expect(JSON.stringify(stored)).not.toContain(ADDRESS);
    expect(t.data.getReminderOptIn()?.status).toBe('cancelled');
  });

  it('US-11 AC15 an opt-in first met in the device copy while the cloud erase write fails: the mirrored erase carries the marker', async () => {
    const t = await eraseSetUp(false);
    const { LocalStorageAdapter } = await import('../src/storage/local-storage-adapter');
    const { StorageError } = await import('@roadmap/health-core/adapter');
    const { createEmptyFile } = await import('@roadmap/health-core/roadmap-file');
    t.held.hold = async () => {
      t.held.hold = null;
      // Another tab's Turn on waits in this browser's device copy; the cloud is unavailable.
      const device = new LocalStorageAdapter();
      const read = device.readSync(ROADMAP_FILE_NAME);
      const file = (read.body as RoadmapFile | null) ?? createEmptyFile({ deviceId: 'dev_tab', now: new Date().toISOString() });
      file.reminderOptIn = { status: 'active', token: TOKEN_B, email: ADDRESS, provider: 'dropbox', updatedAt: new Date().toISOString(), lamport: 1 };
      await device.write(ROADMAP_FILE_NAME, file, read.version);
      throw new StorageError('Provider unavailable', undefined, undefined, 503, undefined, 'refused');
    };
    await t.data.deleteUserData();
    expect(t.posts).toEqual([{ op: 'cancel', token: TOKEN_B }]);
    const mirrored = new LocalStorageAdapter().readSync(ROADMAP_FILE_NAME).body as RoadmapFile;
    expect(mirrored.meta.eraseEpoch).toBe(1);
    expect(mirrored.reminderOptIn).toMatchObject({ status: 'cancelled', token: '', email: '' });
    expect(JSON.stringify(mirrored)).not.toContain(ADDRESS);
  });

  it('W1: token B, merged in while the erase waits on the Drive proof, is cancelled too', async () => {
    const t = await eraseSetUp();
    let adopted = false;
    t.proof.mockImplementation(async () => {
      adopted = await t.otherDeviceTurnsOn();
      return PROOF;
    });

    expect((await t.data.deleteUserData()).success).toBe(true);

    expect(adopted).toBe(true);
    expect(t.posts.filter((p) => p.op === 'cancel')).toEqual([
      { op: 'cancel', token: TOKEN_B }, // the commit sends in token order
      { op: 'cancel', token: TOKEN_A, idToken: PROOF },
    ]);
    expect(t.keepalive).toEqual([true, true]);
  });

  it('W2: token B, merged in while the erase waits on the chat erase, is cancelled too', async () => {
    const t = await eraseSetUp();
    let adopted = false;
    const eraseChat = t.ChatSession.prototype.eraseAll;
    vi.spyOn(t.ChatSession.prototype, 'eraseAll').mockImplementation(async function (this: import('@roadmap/health-core/chat-session').ChatSession) {
      adopted = await t.otherDeviceTurnsOn();
      return eraseChat.call(this);
    });

    expect((await t.data.deleteUserData()).success).toBe(true);

    expect(adopted).toBe(true);
    expect(t.posts.filter((p) => p.op === 'cancel')).toEqual([
      { op: 'cancel', token: TOKEN_B }, // the commit sends in token order
      { op: 'cancel', token: TOKEN_A, idToken: PROOF },
    ]);
  });

  // D3 (a): the merged-in token comes with another device's erase, so the
  // record leaves the erase this one began at before its swap.
  it.each(['proof', 'chat erase'] as const)('a token merged in with another device\'s erase during the %s wait is cancelled too', async (wait) => {
    const t = await eraseSetUp();
    let adopted = false;
    const before = t.data.getEraseIdentity();
    if (wait === 'proof') {
      t.proof.mockImplementation(async () => {
        adopted = await t.otherDeviceErasesThenTurnsOn();
        return PROOF;
      });
    } else {
      const eraseChat = t.ChatSession.prototype.eraseAll;
      vi.spyOn(t.ChatSession.prototype, 'eraseAll').mockImplementation(async function (this: import('@roadmap/health-core/chat-session').ChatSession) {
        adopted = await t.otherDeviceErasesThenTurnsOn();
        return eraseChat.call(this);
      });
    }

    expect((await t.data.deleteUserData()).success).toBe(true);

    expect(adopted).toBe(true);
    expect(t.data.getEraseIdentity()).not.toBe(before);
    expect(t.posts.filter((p) => p.op === 'cancel')).toEqual([
      { op: 'cancel', token: TOKEN_B }, // the commit sends in token order
      { op: 'cancel', token: TOKEN_A, idToken: PROOF },
    ]);
  });

  // D3 (b): a save that began before Delete has folded token B in (its first
  // pass met B's write), but announces only when its last pass lands, after the swap, when the working copy holds the erased opt-in.
  // Nothing here hears B: it is US-11 AC4c's Limit, lead H126. This pins the
  // limit as it stands; a fix turns the last line into [A, B].
  it('US-11 AC15: a token a running save folded in, announced only after the swap, is cancelled (was the H126 Limit)', async () => {
    const t = await eraseSetUp();
    const before = t.data.getEraseIdentity();
    let foldedSilently = false;
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>((r) => { releaseFirst = r; });
    const epochs: number[] = [];
    t.held.hold = async (body) => {
      epochs.push(body.meta.eraseEpoch ?? 0);
      if (epochs.length === 1) await firstHeld; // pass 1: B writes meanwhile, so it conflicts, re-reads and folds B in
      else if (epochs.length === 3) await settle(() => t.data.getEraseIdentity() !== before); // pass 2: still out at the swap
    };
    const announcedAt: string[] = [];
    const announcer = () => announcedAt.push(t.data.getEraseIdentity());
    window.addEventListener(REMOTE, announcer);
    expect(t.data.setLpaUnit('mg/dL', t.data.getShownErase())).toBe(true);
    const saving = t.data.flushRoadmapStore();
    await until(() => epochs.length === 1);
    expect(t.data.setLpaUnit('mg/L', t.data.getShownErase())).toBe(true); // owes a second pass
    await t.otherDeviceWrites();
    releaseFirst();
    await until(() => epochs.length === 3); // pass 2 is out before the erase begins: none starts while it reads (US-11 AC7a)
    t.proof.mockImplementation(async () => {
      foldedSilently = t.data.getReminderOptIn()?.token === TOKEN_B && announcedAt.length === 0; // folded in, not yet announced
      return PROOF;
    });

    expect((await t.data.deleteUserData()).success).toBe(true);
    await saving;

    // The case itself: pass 1's retry and pass 2 went out before the erased
    // copy, and the one announce came only after the swap.
    expect(foldedSilently).toBe(true);
    expect(epochs.slice(0, 3)).toEqual([0, 0, 0]);
    expect(announcedAt.length).toBeGreaterThan(0);
    expect(announcedAt.every((at) => at !== before)).toBe(true);
    expect(t.data.getEraseIdentity()).not.toBe(before);
    // The swap hands the teardown every row the working copy took in, announced or not (US-11 AC15).
    expect(t.posts.filter((p) => p.op === 'cancel')).toEqual([{ op: 'cancel', token: TOKEN_B }, { op: 'cancel', token: TOKEN_A, idToken: PROOF }]);
    // Writes and announces by store: the other device wrote once and told this page nothing.
    expect(t.otherWrites.count).toBe(1);
    expect(t.otherAnnounced).toEqual([]);
    window.removeEventListener(REMOTE, announcer);
  });

  it('US-11 AC15, AC7a: a token a running save reads during the proof wait, that save still out at the swap, is cancelled', async () => {
    const t = await eraseSetUp();
    const before = t.data.getEraseIdentity();
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>((r) => { releaseFirst = r; });
    const epochs: number[] = [];
    t.held.hold = async (body) => {
      epochs.push(body.meta.eraseEpoch ?? 0);
      if (epochs.length === 1) await firstHeld; // B writes meanwhile, so this write conflicts and the save reads again
      else if (epochs.length === 2) await settle(() => t.data.getEraseIdentity() !== before); // still out at the swap
    };
    expect(t.data.setLpaUnit('mg/dL', t.data.getShownErase())).toBe(true);
    const saving = t.data.flushRoadmapStore();
    await until(() => epochs.length === 1);
    t.proof.mockImplementation(async () => {
      await t.otherDeviceWrites();
      releaseFirst();
      await until(() => epochs.length === 2);
      return PROOF;
    });

    expect((await t.data.deleteUserData()).success).toBe(true);
    await saving;

    expect(epochs).toEqual([0, 0, 1]); // the running save and the erase's own; none began while it read
    expect(t.posts.filter((p) => p.op === 'cancel')).toEqual([{ op: 'cancel', token: TOKEN_B }, { op: 'cancel', token: TOKEN_A, idToken: PROOF }]);
  });

  // Re-check F1 / Codex R1: a token merged in after the swap, while the
  // erased copy uploads, can survive the erase (another device erased to the
  // same epoch, then turned reminders on: the newer opt-in wins the merge).
  // The record keeps it active, so its row is not cancelled.
  it('a token the erased record still holds active once the erase lands is not cancelled', async () => {
    const t = await eraseSetUp();
    let raced = false;
    t.held.hold = async (body) => {
      if (raced || (body.meta.eraseEpoch ?? 0) !== 1) return;
      raced = true; // the erased copy's first upload: B erases and turns on before it lands
      await t.otherDeviceErasesThenTurnsOn(false);
    };

    expect((await t.data.deleteUserData()).success).toBe(true);

    expect(raced).toBe(true);
    expect(t.data.getReminderOptIn()).toMatchObject({ status: 'active', token: TOKEN_B });
    expect(t.posts.filter((p) => p.op === 'cancel')).toEqual([{ op: 'cancel', token: TOKEN_A, idToken: PROOF }]);
  });

  it('a refused erase posts nothing, then or at the next re-read', async () => {
    const erase = await import('@roadmap/health-core/erase');
    const t = await eraseSetUp();
    vi.spyOn(erase, 'buildErasedFile').mockImplementation(() => { throw new Error('build failed'); });
    const before = t.data.getEraseIdentity();

    expect((await t.data.deleteUserData()).success).toBe(false);
    expect(t.data.getEraseIdentity()).toBe(before);
    expect(await t.otherDeviceTurnsOn()).toBe(true);

    expect(t.posts).toEqual([]);
    // Review R4: the Drive proof lived in that erase's closure; no module state holds it after.
    const teardown = await import('./reminders-erase-cancel');
    expect(Object.keys(teardown).sort()).toEqual(['eraseCancelTransition']);
  });

  it('a prepare that throws posts nothing', async () => {
    const t = await eraseSetUp();
    // Thrown before any promise exists, so it escapes the lookup's own catch.
    t.proof.mockImplementation(() => { throw new Error('proof lookup broke'); });

    expect((await t.data.deleteUserData()).success).toBe(true);

    expect(t.posts).toEqual([]);
  });

  it('no token or proof reaches the console, Sentry or a product event during the erase', async () => {
    const t = await eraseSetUp();
    t.proof.mockImplementation(async () => {
      await t.otherDeviceTurnsOn();
      return PROOF;
    });
    t.refuse.add(TOKEN_A).add(TOKEN_B); // both cancels fail, so both are reported
    const consoleCalls = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));

    expect((await t.data.deleteUserData()).success).toBe(true);

    expect(t.posts.filter((p) => p.op === 'cancel')).toHaveLength(2);
    const said = JSON.stringify([
      ...consoleCalls.flatMap((spy) => spy.mock.calls),
      ...vi.mocked(t.Sentry.captureException).mock.calls,
      ...vi.mocked(t.trackProductEvent).mock.calls,
    ], (_key, value: unknown) => (value instanceof Error ? `${value.message} ${value.stack}` : value));
    for (const secret of [TOKEN_A, TOKEN_B, PROOF, ADDRESS]) expect(said).not.toContain(secret);
  });

  it('an extra token whose cancel fails is reported by its HTTP status alone', async () => {
    const t = await eraseSetUp();
    t.proof.mockImplementation(async () => {
      await t.otherDeviceTurnsOn();
      return PROOF;
    });
    t.refuse.add(TOKEN_B);

    expect((await t.data.deleteUserData()).success).toBe(true);

    const reports = vi.mocked(t.Sentry.captureException).mock.calls
      .filter(([, at]) => (at as { tags?: { op?: string } } | undefined)?.tags?.op === 'erase-cancel');
    expect(reports.map(([e]) => (e as Error).message)).toEqual(['Reminder row delete failed (500).']);
  });
});
