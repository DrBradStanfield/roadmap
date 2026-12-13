/**
 * @vitest-environment jsdom
 *
 * US-11 AC6, AC18 on the web: each off-file entry (a matrix draft, an Lp(a)
 * kept answer, a stored original) carries the erase it was written under,
 * and the host's clear for an erase removes only the entries written under
 * an earlier one, and only while its store owns that data (lib/storage
 * ownsOffFileData). Entries written before they carried an erase are stamped
 * at the session's open with the erase older pages kept for this store
 * (`health_roadmap_cleared_erase`, `{ lineage, erase }`), or the record's
 * when none is kept. The clear reads back what it removed; a remove the
 * storage refused throws, and the next re-read or load clears again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { RecordSession } from '@roadmap/health-core/record-session';
import { createEmptyFile, createMeasurement } from '@roadmap/health-core/roadmap-file';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

/** The key used by the storefront mirror and to stamp entries older pages wrote. */
const CLEARED_KEY = 'health_roadmap_cleared_erase';
const BACKEND_KEY = 'health_roadmap_backend';
const VITALS_DRAFT_KEY = 'health_roadmap_vitals_draft';
const LPA_CHECK_KEPT_KEY = 'health_roadmap_lpa_check_kept';
const DOC_KEY = 'health_roadmap_doc_v2:Lab results/before.pdf';
const DRAFTS_CLEARED_EVENT = 'hr:drafts-cleared';
const ERASE_FENCE_KEY = 'health_roadmap_local_erase_generation';
const ERASED = JSON.stringify([1, '2026-10-21T10:05:00.000Z']);
const URL = 'data:application/pdf;base64,AAAA';

let webRecordHost: typeof import('./web-record-host').webRecordHost;
let LocalStorageAdapter: typeof import('./local-storage-adapter').LocalStorageAdapter;

// A fresh module graph is a fresh page: the owner rule reads the log-off id the page loaded with.
beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  localStorage.setItem(BACKEND_KEY, 'memory'); // the cloud this browser chose (connect.ts rememberBackend)
  ({ webRecordHost } = await import('./web-record-host'));
  ({ LocalStorageAdapter } = await import('./local-storage-adapter'));
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

/** A cloud record with one row, saved by a session on this device. */
async function savedRecord(cloud = new MemoryCloud()) {
  const session = await RecordSession.open(webRecordHost(new MemoryAdapter(cloud)));
  session.edit((file) => void file.measurements.push(createMeasurement({
    id: 'a', metricType: 'weight', value: 80, recordedAt: '2026-10-01', createdAt: '2026-10-21T10:00:00.000Z',
  })), session.shownErase);
  await session.flush();
  return { cloud, session };
}

/** Another device's erase, written straight into the cloud record. */
function eraseInCloud(cloud: MemoryCloud) {
  const entry = cloud.files.get(ROADMAP_FILE_NAME)!;
  const file = JSON.parse(entry.json);
  Object.assign(file.meta, { eraseEpoch: 1, erasedAt: '2026-10-21T10:05:00.000Z' });
  file.measurements = [];
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: entry.version + 1 });
}

/** The three kinds as a page before entries carried their erase wrote them. */
function legacyData() {
  localStorage.setItem(VITALS_DRAFT_KEY, '{"draft":1}');
  localStorage.setItem(LPA_CHECK_KEPT_KEY, '["row"]');
  localStorage.setItem(DOC_KEY, URL);
}
/** The record this browser has chosen in these tests: the memory cloud, before any log-off. */
const RECORD = JSON.stringify(['memory', null]);
/** The three kinds as this page writes them, under `erase`, on `record`. */
function stampedData(erase: string, record = RECORD) {
  localStorage.setItem(VITALS_DRAFT_KEY, JSON.stringify({ erase, record, value: { draft: 1 } }));
  localStorage.setItem(LPA_CHECK_KEPT_KEY, JSON.stringify([{ id: 'row', erase, record }]));
  localStorage.setItem(DOC_KEY, JSON.stringify({ erase, record, value: URL }));
}
const stored = () => JSON.parse(localStorage.getItem(CLEARED_KEY)!);
const initialKey = { lineage: 'memory', erase: '[0,null]' };
const gone = () => [VITALS_DRAFT_KEY, LPA_CHECK_KEPT_KEY, DOC_KEY].every((key) => localStorage.getItem(key) === null);
/** Each kind's stored erase. */
const stamps = () => [
  JSON.parse(localStorage.getItem(VITALS_DRAFT_KEY)!).erase,
  JSON.parse(localStorage.getItem(LPA_CHECK_KEPT_KEY)!)[0].erase,
  JSON.parse(localStorage.getItem(DOC_KEY)!).erase,
];

/** Every remove of `key` is refused, silently, as a storage that will not change may do. */
function refuseRemoving(key: string) {
  const remove = Storage.prototype.removeItem;
  return vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, k: string) {
    if (k === key) return;
    remove.call(this, k);
  });
}

describe('US-11 AC6: legacy entries take the erase older pages kept for this store, or the record\'s', () => {
  it('the kept erase: the reload of a record erased since then removes them', async () => {
    const { cloud } = await savedRecord();
    expect(stored()).toStrictEqual(initialKey);
    legacyData();
    eraseInCloud(cloud);
    const session = await RecordSession.open(webRecordHost(new MemoryAdapter(cloud)));
    expect(session.eraseIdentity).toBe(ERASED);
    expect(stored()).toStrictEqual({ lineage: 'memory', erase: ERASED });
    expect(gone()).toBe(true);
  });

  it('no kept erase (a browser from before the key): they take the record\'s and stay', async () => {
    const { cloud } = await savedRecord();
    eraseInCloud(cloud);
    localStorage.removeItem(CLEARED_KEY); // savedRecord opened a modern host. Simulate a browser from before the key.
    legacyData();
    await RecordSession.open(webRecordHost(new MemoryAdapter(cloud)));
    expect(stamps()).toEqual([ERASED, ERASED, ERASED]);
    expect(JSON.parse(localStorage.getItem(VITALS_DRAFT_KEY)!)).toEqual({ erase: ERASED, record: RECORD, value: { draft: 1 } });
  });

  it('a kept erase for another store counts as none', async () => {
    const { cloud } = await savedRecord();
    eraseInCloud(cloud);
    localStorage.setItem(CLEARED_KEY, JSON.stringify({ lineage: 'local', erase: '[0,null]' }));
    legacyData();
    await RecordSession.open(webRecordHost(new MemoryAdapter(cloud)));
    expect(stamps()).toEqual([ERASED, ERASED, ERASED]);
  });

  it('a guest who signs in to an account erased before: what the guest wrote takes the account\'s erase and stays', async () => {
    localStorage.removeItem(BACKEND_KEY); // a guest: the device record is the chosen one
    await RecordSession.open(webRecordHost(new LocalStorageAdapter()));
    expect(stored()).toStrictEqual({ lineage: 'local', erase: '[0,null]' });
    legacyData();
    const account = new MemoryCloud();
    const file = createEmptyFile({ deviceId: 'dev_other', now: '2026-10-21T10:00:00.000Z' });
    Object.assign(file.meta, { eraseEpoch: 2, erasedAt: '2026-10-21T10:06:00.000Z' });
    account.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
    localStorage.setItem(BACKEND_KEY, 'memory'); // the sign-in
    vi.resetModules(); // which reloads the page
    ({ webRecordHost } = await import('./web-record-host'));
    const signedIn = await RecordSession.open(webRecordHost(new MemoryAdapter(account)));
    expect(signedIn.eraseIdentity).toBe('[2,"2026-10-21T10:06:00.000Z"]');
    expect(stored()).toStrictEqual({ lineage: 'memory', erase: signedIn.eraseIdentity });
    expect(stamps()).toEqual([signedIn.eraseIdentity, signedIn.eraseIdentity, signedIn.eraseIdentity]);
  });
});

// A carried entry keeps its own erase: the browser cannot tell a guest's entry from one copied down from this
// same account before its erase, and that one must go. The lifted rows stay; the entries beside them do not.
it('US-11 AC6: a lift into an account erased since keeps the rows and clears the carried entries older than that erase', async () => {
  localStorage.removeItem(BACKEND_KEY);
  const guest = await RecordSession.open(webRecordHost(new LocalStorageAdapter()));
  guest.edit((file) => void file.measurements.push(createMeasurement({
    id: 'row', metricType: 'weight', value: 80, recordedAt: '2026-10-22', createdAt: '2026-10-22T10:00:00.000Z',
  })), guest.shownErase);
  const fileRef = 'Lab results/before.pdf';
  guest.edit((file) => void file.documents.push({
    id: 'doc', title: 'doc', type: 'pathology_report', date: '2026-10-22', fileRef, contentHash: 'sha256-x',
    mimeType: 'application/pdf', extractedText: '', addedAt: '2026-10-22T10:00:00.000Z', metadata: {}, sourceFileName: 'before.pdf',
  }), guest.shownErase);
  await guest.flush();
  const local = JSON.stringify(['local', null]);
  const later = '[3,null]';
  stampedData(guest.eraseIdentity, local);
  // A single list can contain answers from both records. The old cloud answer must still go.
  localStorage.setItem(LPA_CHECK_KEPT_KEY, JSON.stringify([
    { id: 'row', erase: guest.eraseIdentity, record: local },
    { id: 'old', erase: ERASED, record: RECORD },
    { id: 'later', erase: later, record: local },
  ]));
  const cloud = new MemoryCloud();
  const at = '2026-10-21T10:06:00.000Z';
  const file = createEmptyFile({ deviceId: 'other', now: at });
  Object.assign(file.meta, { eraseEpoch: 2, erasedAt: at });
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  localStorage.setItem(BACKEND_KEY, 'memory');
  const { migrateLocalInto } = await import('../../standalone/connect');
  await migrateLocalInto(new MemoryAdapter(cloud));
  vi.resetModules();
  ({ webRecordHost } = await import('./web-record-host'));
  const session = await RecordSession.open(webRecordHost(new MemoryAdapter(cloud)));
  const erase = JSON.stringify([2, at]);
  function checkEntries() {
    expect(session.eraseIdentity).toBe(erase);
    expect(session.file.documents.map((doc) => doc.fileRef)).toEqual([fileRef]);
    expect(session.file.measurements.map((row) => row.id)).toEqual(['row']);
    expect(localStorage.getItem(VITALS_DRAFT_KEY)).toBeNull();
    // An original whose document is still in the record stays with it.
    expect(JSON.parse(localStorage.getItem(DOC_KEY)!)).toEqual({ erase: guest.eraseIdentity, record: RECORD, value: URL });
    expect(JSON.parse(localStorage.getItem(LPA_CHECK_KEPT_KEY)!)).toEqual([{ id: 'later', erase: later, record: RECORD }]);
  }
  checkEntries();
  await session.refreshFromRemote();
  expect(session.lastRefreshAt).toBeGreaterThan(0);
  checkEntries();
});

describe('US-11 AC6: pages that do not own the off-file data, on the web', () => {
  it('a fallback page (a cloud chosen, the device record open) stamps and removes nothing', async () => {
    const { cloud } = await savedRecord();
    eraseInCloud(cloud);
    const kept = localStorage.getItem(CLEARED_KEY);
    legacyData();
    await RecordSession.open(webRecordHost(new LocalStorageAdapter()), { cloudUnreachable: true });
    expect(localStorage.getItem(VITALS_DRAFT_KEY)).toBe('{"draft":1}');
    expect(localStorage.getItem(DOC_KEY)).toBe(URL);
    expect(localStorage.getItem(CLEARED_KEY)).toBe(kept);
  });

  it('a page left on a cloud this browser moved away from takes an erase in: its screen drops its draft, the stores stay', async () => {
    const { cloud, session } = await savedRecord();
    stampedData('[0,null]');
    expect(stored()).toStrictEqual(initialKey);
    session.showErase(session.eraseIdentity); // what the page shows, as roadmap-data marks it at open
    localStorage.setItem(BACKEND_KEY, 'another-cloud'); // another tab switched
    eraseInCloud(cloud);
    const dropped = vi.fn();
    window.addEventListener(DRAFTS_CLEARED_EVENT, dropped);
    try {
      vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-21T11:00:00.000Z')); // past the re-read throttle
      expect(await session.refreshFromRemote()).toBe(true);
    } finally {
      window.removeEventListener(DRAFTS_CLEARED_EVENT, dropped);
    }
    expect(dropped).toHaveBeenCalledTimes(1);
    expect(stored()).toStrictEqual(initialKey);
    expect(stamps()).toEqual(['[0,null]', '[0,null]', '[0,null]']);
  });
});

describe('US-11 AC6: the screen drops its drafts only for a later erase than it shows', () => {
  it('a clear for the erase the page shows drops nothing; one for a later erase drops', () => {
    const host = webRecordHost(new MemoryAdapter(new MemoryCloud()));
    const dropped = vi.fn();
    window.addEventListener(DRAFTS_CLEARED_EVENT, dropped);
    try {
      host.clearOffFileData(new Set(), '[0,null]', '[0,null]');
      host.clearOffFileData(new Set(), ERASED, null); // a page still loading shows none
      expect(dropped).not.toHaveBeenCalled();
      host.clearOffFileData(new Set(), ERASED, '[0,null]');
      expect(dropped).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(DRAFTS_CLEARED_EVENT, dropped);
    }
  });
});

describe('US-11 AC6: a clear whose read-back fails, on the web', () => {
  it('the host\'s clear throws when a remove the storage refused left its key, and not when every earlier entry went', () => {
    const host = webRecordHost(new MemoryAdapter(new MemoryCloud()));
    stampedData('[0,null]');
    const refusing = refuseRemoving(VITALS_DRAFT_KEY);
    expect(() => host.clearOffFileData(new Set(), ERASED, null)).toThrow();
    expect(localStorage.getItem(CLEARED_KEY)).toBeNull();
    refusing.mockRestore();
    localStorage.setItem('health_roadmap_doc_v2:kept.pdf', JSON.stringify({ erase: '[0,null]', record: RECORD, value: URL }));
    expect(() => host.clearOffFileData(new Set(['kept.pdf']), ERASED, null)).not.toThrow();
    expect(gone()).toBe(true);
    expect(localStorage.getItem('health_roadmap_doc_v2:kept.pdf')).not.toBeNull();
    const kept = { lineage: 'memory', erase: ERASED };
    expect(JSON.parse(localStorage.getItem(CLEARED_KEY)!)).toEqual(kept);
    host.clearOffFileData(new Set(['kept.pdf']), '[0,null]', null);
    expect(JSON.parse(localStorage.getItem(CLEARED_KEY)!)).toEqual(kept);
  });

  it('a refused removal on reload leaves the existing key at the previous erase', async () => {
    const { cloud } = await savedRecord();
    expect(stored()).toStrictEqual(initialKey);
    stampedData('[0,null]');
    eraseInCloud(cloud);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    refuseRemoving(VITALS_DRAFT_KEY);
    const session = await RecordSession.open(webRecordHost(new MemoryAdapter(cloud)));
    expect(session.eraseIdentity).toBe(ERASED);
    expect(localStorage.getItem(VITALS_DRAFT_KEY)).not.toBeNull();
    expect(stored()).toStrictEqual(initialKey);
  });

  it('a refused removal during a cloud erase leaves the key until a reload clears successfully', async () => {
    const { cloud, session } = await savedRecord();
    expect(stored()).toStrictEqual(initialKey);
    stampedData('[0,null]');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refusing = refuseRemoving(VITALS_DRAFT_KEY);
    expect((await session.erase()).success).toBe(true);
    expect(localStorage.getItem(VITALS_DRAFT_KEY)).not.toBeNull();
    expect(stored()).toStrictEqual(initialKey);
    refusing.mockRestore();
    await RecordSession.open(webRecordHost(new MemoryAdapter(cloud)));
    expect(gone()).toBe(true);
    expect(stored()).toStrictEqual({ lineage: 'memory', erase: session.eraseIdentity });
  });

  it('a throwing read and an unlistable store each fail the clear and leave the existing key unchanged', async () => {
    const { cloud } = await savedRecord();
    expect(stored()).toStrictEqual(initialKey);
    eraseInCloud(cloud);
    const host = webRecordHost(new MemoryAdapter(cloud));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stampedData('[0,null]');
    const get = Storage.prototype.getItem;
    const reading = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, k: string) {
      if (k === VITALS_DRAFT_KEY) throw new DOMException('refused', 'SecurityError');
      return get.call(this, k);
    });
    expect(() => host.clearOffFileData(new Set(), ERASED, null)).toThrow();
    expect((await RecordSession.open(host)).eraseIdentity).toBe(ERASED);
    reading.mockRestore();
    expect(stored()).toStrictEqual(initialKey);
    const unlistable = new Proxy(localStorage, {
      ownKeys() { throw new DOMException('refused', 'SecurityError'); },
      get(target, prop) {
        const value = Reflect.get(target, prop);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    vi.stubGlobal('localStorage', unlistable);
    try {
      expect(() => host.clearOffFileData(new Set(), ERASED, null)).toThrow();
      expect((await RecordSession.open(webRecordHost(new MemoryAdapter(cloud)))).eraseIdentity).toBe(ERASED);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(stored()).toStrictEqual(initialKey);
  });

  it('an erase made on this device whose clear does not read back still moves the chat-history fence and says nothing raw', async () => {
    localStorage.removeItem(BACKEND_KEY); // a guest: the device record is the chosen one
    const session = await RecordSession.open(webRecordHost(new LocalStorageAdapter()));
    session.edit((file) => void file.measurements.push(createMeasurement({
      id: 'a', metricType: 'weight', value: 80, recordedAt: '2026-10-01', createdAt: '2026-10-21T10:00:00.000Z',
    })), session.shownErase);
    await session.flush();
    expect(stored()).toStrictEqual({ lineage: 'local', erase: '[0,null]' });
    const fence = localStorage.getItem(ERASE_FENCE_KEY);
    stampedData(session.shownErase, JSON.stringify(['local', null]));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    refuseRemoving(VITALS_DRAFT_KEY);
    const result = await session.erase();
    expect(result.success).toBe(true);
    expect(JSON.stringify(result)).not.toContain('still stored');
    expect(localStorage.getItem(ERASE_FENCE_KEY)).not.toBe(fence);
    expect(localStorage.getItem(ERASE_FENCE_KEY)).not.toBeNull();
    expect(stored()).toStrictEqual({ lineage: 'local', erase: '[0,null]' });
  });
});

describe('US-11 AC6: a page still loading when its record opens at a later erase', () => {
  it('keeps what its screen holds, typed after, and removes the stored data written before it', async () => {
    const { cloud } = await savedRecord();
    stampedData('[0,null]');
    eraseInCloud(cloud);
    const dropped = vi.fn();
    window.addEventListener(DRAFTS_CLEARED_EVENT, dropped);
    try {
      await RecordSession.open(webRecordHost(new MemoryAdapter(cloud)));
    } finally {
      window.removeEventListener(DRAFTS_CLEARED_EVENT, dropped);
    }
    expect(dropped).not.toHaveBeenCalled(); // the page shows no erase yet
    expect(gone()).toBe(true);
  });
});
