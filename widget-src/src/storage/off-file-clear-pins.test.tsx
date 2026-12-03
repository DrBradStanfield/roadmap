/**
 * @vitest-environment jsdom
 *
 * Root fix R4, PR 2 (lead A23): what each clear of this browser's off-file health data must still remove, pinned
 * before the stored leftovers carry the erase they were written under (docs/drafts/r4-leftover-stamps-design.md).
 *
 * - A matrix draft typed before an erase is gone, whichever tab typed it and whichever took the erase in (US-11 AC1,
 *   AC6). A tab that showed the older erase when it typed counts as before.
 * - Every Lp(a) answer kept before an erase is gone, and a reload asks about its row again (US-11 AC1, AC6; US-05 AC3).
 * - Every stored original the erase did not keep is gone, and the page can no longer read it; one a live document
 *   names after the erase stays readable (US-11 AC6; US-09 AC20, AC23).
 * - Log-off removes all three, even those written after the latest erase (US-09 AC2d).
 *
 * Every leftover is written by the code the page writes it with (the matrix draft hook, the Lp(a) check's answer, a
 * device store's writeDocument), so the pins keep their meaning when that code changes its stored shape. Each page is
 * a fresh module graph, as each tab is in a real browser; jsdom gives every page one window and one localStorage. A
 * matrix is unmounted before the erase it is tested against: one window means another page's clear would drop its
 * screen copy too, and its own effect would then remove the stored draft, hiding a clear that skipped it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemoryCloud as MemoryCloudType } from '@roadmap/health-core/memory-adapter';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { BT_TIMELINE_DRAFT_KEY, DOC_KEY_PREFIX, LPA_CHECK_KEPT_KEY, VITALS_DRAFT_KEY } from '../lib/storage';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));

const BACKEND_KEY = 'health_roadmap_backend';
/** The keys from before stamps (leftover-stamp.ts), and a draft as stored there. */
const OLD_BT_KEY = 'health_roadmap_bt_timeline_draft';
const OLD_LPA_KEY = 'health_roadmap_lpa_check_kept';
const OLD_DOC_PREFIX = 'health_roadmap_doc_v2:';
const LEGACY_DRAFT = JSON.stringify({ draft: { values: { ldl: '2.7' } }, backfills: {}, meta: {} });
const MEMORY = 'memory'; // MemoryAdapter's id
const draftKeys = () => [localStorage.getItem(BT_TIMELINE_DRAFT_KEY), localStorage.getItem(VITALS_DRAFT_KEY)];
const originalKeys = () => Object.keys(localStorage).filter((key) => key.startsWith(DOC_KEY_PREFIX)).sort();
const pdf = (text: string) => new Blob([`%PDF-1.4 ${text}`], { type: 'application/pdf' });
/** Past the re-read's throttle. */
const later = () => vi.setSystemTime(Date.now() + 60_000);

/** An Lp(a) row the check asks about: typed while the field was mislabelled (lpa-unit.ts), on a US-units device. */
const lpaRow = (id: string) => ({
  id, metricType: 'lpa', value: 10, recordedAt: '2026-09-20', createdAt: '2026-09-20T10:00:00.000Z', source: 'manual', status: 'active',
}) as ApiMeasurement;

const unmounts: Array<() => void> = [];

/** A page (a tab) opened on `cloud`, or on this browser's device record when `cloud` is null. */
async function openPage(cloud: MemoryCloudType | null, cloudUnreachable = false) {
  vi.resetModules();
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useMatrixDraft } = await import('../lib/useMatrixDraft');
  const { keepLpaAsIs, lpaRowsToCheck } = await import('../lib/lpa-unit');
  const data = await import('../lib/roadmap-data');
  const { seedDocuments } = await import('../testing/seed-record');
  const { RoadmapStore } = await import('./roadmap-store');
  const { LocalStorageAdapter } = await import('./local-storage-adapter');
  const { MemoryAdapter } = await import('@roadmap/health-core/memory-adapter');
  const opening = vi.spyOn(RoadmapStore, 'create');
  await data.initRoadmapStore(cloud ? new MemoryAdapter(cloud) : new LocalStorageAdapter(), cloudUnreachable);
  const store = await (opening.mock.results.at(-1)!.value as ReturnType<typeof RoadmapStore.create>);
  opening.mockRestore();

  let matrix: ReturnType<typeof useMatrixDraft<'ldl'>> | null = null;
  function Matrix() {
    matrix = useMatrixDraft<'ldl'>(BT_TIMELINE_DRAFT_KEY, { onScreen: () => true, rowsUnder: () => ({}) });
    return null;
  }
  let root: ReturnType<typeof createRoot> | null = null;
  const mount = () => {
    root = createRoot(document.createElement('div'));
    React.act(() => root!.render(React.createElement(Matrix)));
    unmounts.push(() => React.act(() => root?.unmount()));
  };
  return {
    store,
    /** Type into the blood-test matrix's draft column, then leave the matrix. */
    typeDraft(value: string) {
      mount();
      React.act(() => matrix!.type([null, 'ldl'], value));
      React.act(() => root!.unmount());
      root = null;
    },
    /** What the matrix shows when it mounts on this page: the draft it restored, if any. */
    restoredDraft() {
      mount();
      const shown = matrix!.draft.values.ldl ?? null;
      React.act(() => root!.unmount());
      root = null;
      return shown;
    },
    /** The blood-test matrix mounted and left on screen until `unmount`. */
    holdMatrix() {
      mount();
      const held = root!;
      root = null;
      return {
        type: (value: string) => React.act(() => matrix!.type([null, 'ldl'], value)),
        /** Run `step` with the matrix's renders and effects applied, as a browser applies them. */
        within: (step: () => Promise<void>) => React.act(step),
        unmount: () => React.act(() => held.unmount()),
      };
    },
    keepLpa: (id: string) => keepLpaAsIs(id),
    /** The rows among `ids` the Lp(a) check asks about on this page. */
    lpaAsks: (ids: string[]) => lpaRowsToCheck(ids.map(lpaRow), 'conventional').map((check) => check.row.id),
    async upload(name: string): Promise<string> {
      const [row] = await seedDocuments(store, [{
        documentType: 'pathology_report', title: name, documentDate: '2026-11-20', contentMd: 'x', metadata: {},
        sourceFileName: `${name}.pdf`, file: pdf(name),
      }]);
      await store.flush();
      return row.fileRef!;
    },
    /** Whether the page can still read the original stored at `ref`. */
    async readsOriginal(ref: string): Promise<boolean> {
      return store.readDocumentFile(ref).then(() => true, () => false);
    },
  };
}

/** A cloud record with one saved row, chosen by this browser. */
async function chosenCloud(): Promise<MemoryCloudType> {
  const { MemoryCloud } = await import('@roadmap/health-core/memory-adapter');
  const cloud = new MemoryCloud();
  localStorage.setItem(BACKEND_KEY, MEMORY);
  const first = await openPage(cloud);
  first.store.addMeasurement('weight', 80, '2026-11-01T00:00:00.000Z', first.store.shownErase);
  await first.store.flush();
  return cloud;
}

/** Another device erases the cloud record: only the cloud file is shared, so nothing on this browser moves. */
async function eraseElsewhere(cloud: MemoryCloudType): Promise<void> {
  const { MemoryAdapter } = await import('@roadmap/health-core/memory-adapter');
  const elsewhere = new MemoryAdapter(cloud);
  const { body, version } = await elsewhere.read(ROADMAP_FILE_NAME);
  const erased = body as { meta: { eraseEpoch?: number }; measurements: unknown[] };
  await elsewhere.write(ROADMAP_FILE_NAME, { ...erased, measurements: [], meta: { ...erased.meta, eraseEpoch: (erased.meta.eraseEpoch ?? 0) + 1 } }, version);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2026-11-27T10:00:00.000Z'));
  localStorage.clear();
});
afterEach(() => {
  while (unmounts.length) unmounts.pop()!();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('US-11 AC1, AC6: a draft typed before an erase is gone, whichever tab typed it', () => {
  it('typed in the tab that erases: its own erase removes it, and a reload restores nothing', async () => {
    const cloud = await chosenCloud();
    const tab = await openPage(cloud);
    tab.typeDraft('2.7');
    expect(localStorage.getItem(BT_TIMELINE_DRAFT_KEY)).not.toBeNull();

    expect((await tab.store.deleteAllData()).success).toBe(true);

    expect(draftKeys()).toEqual([null, null]);
    expect((await openPage(cloud)).restoredDraft()).toBeNull();
  });

  it('typed in tab A, erased in tab B: gone once B erases, and gone after A takes the erase in', async () => {
    const cloud = await chosenCloud();
    const a = await openPage(cloud);
    const b = await openPage(cloud);
    a.typeDraft('2.7');

    expect((await b.store.deleteAllData()).success).toBe(true);
    expect(draftKeys()).toEqual([null, null]);

    later();
    expect(await a.store.refreshFromRemote()).toBe(true);
    expect(draftKeys()).toEqual([null, null]);
    expect(a.restoredDraft()).toBeNull();
  });

  it('typed in tab A, erased on another device, taken in by tab B: gone, and a reload restores nothing', async () => {
    const cloud = await chosenCloud();
    const a = await openPage(cloud);
    const b = await openPage(cloud);
    a.typeDraft('2.7');
    await eraseElsewhere(cloud);

    later();
    expect(await b.store.refreshFromRemote()).toBe(true);

    expect(draftKeys()).toEqual([null, null]);
    expect((await openPage(cloud)).restoredDraft()).toBeNull();
  });

  it('typed in tab Y while it still showed the older erase, after tab X took the new one in: gone once Y takes it in', async () => {
    const cloud = await chosenCloud();
    const x = await openPage(cloud);
    const y = await openPage(cloud);
    await eraseElsewhere(cloud);
    later();
    expect(await x.store.refreshFromRemote()).toBe(true);
    const older = y.store.shownErase;
    expect(older).not.toBe(x.store.eraseIdentity);

    y.typeDraft('2.7'); // Y shows the erase before the new one
    expect(localStorage.getItem(BT_TIMELINE_DRAFT_KEY)).not.toBeNull();
    later();
    expect(await y.store.refreshFromRemote()).toBe(true);

    expect(draftKeys()).toEqual([null, null]);
    expect((await openPage(cloud)).restoredDraft()).toBeNull();
  });
});

describe('US-11 AC1, AC6; US-05 AC3: every Lp(a) answer kept before an erase is gone', () => {
  it('answers kept in two tabs, then one tab erases: none is stored, and a reload asks about both rows again', async () => {
    const cloud = await chosenCloud();
    const a = await openPage(cloud);
    const b = await openPage(cloud);
    a.keepLpa('row-a');
    b.keepLpa('row-b');
    expect(a.lpaAsks(['row-a', 'row-b'])).toEqual([]);

    expect((await b.store.deleteAllData()).success).toBe(true);

    expect(localStorage.getItem(LPA_CHECK_KEPT_KEY)).toBeNull();
    expect((await openPage(cloud)).lpaAsks(['row-a', 'row-b'])).toEqual(['row-a', 'row-b']);
  });

  it('an answer kept in tab A, erased on another device, taken in by tab B: not stored, and a reload asks again', async () => {
    const cloud = await chosenCloud();
    const a = await openPage(cloud);
    const b = await openPage(cloud);
    a.keepLpa('row-a');
    await eraseElsewhere(cloud);

    later();
    expect(await b.store.refreshFromRemote()).toBe(true);

    expect(localStorage.getItem(LPA_CHECK_KEPT_KEY)).toBeNull();
    expect((await openPage(cloud)).lpaAsks(['row-a'])).toEqual(['row-a']);
  });

  it('an answer kept in tab Y while it still showed the older erase: gone once Y takes the new one in', async () => {
    const cloud = await chosenCloud();
    const x = await openPage(cloud);
    const y = await openPage(cloud);
    await eraseElsewhere(cloud);
    later();
    expect(await x.store.refreshFromRemote()).toBe(true);

    y.keepLpa('row-y');
    expect(localStorage.getItem(LPA_CHECK_KEPT_KEY)).not.toBeNull();
    later();
    expect(await y.store.refreshFromRemote()).toBe(true);

    expect(localStorage.getItem(LPA_CHECK_KEPT_KEY)).toBeNull();
    expect((await openPage(cloud)).lpaAsks(['row-y'])).toEqual(['row-y']);
  });
});

describe('US-11 AC6; US-09 AC20, AC23: every stored original the erase did not keep is gone', () => {
  it('originals stored by two guest tabs before one erases are gone in both; one uploaded after the erase stays readable', async () => {
    const a = await openPage(null);
    const before1 = await a.upload('lipids');
    const b = await openPage(null);
    const before2 = await b.upload('thyroid');
    expect(originalKeys()).toEqual([DOC_KEY_PREFIX + before1, DOC_KEY_PREFIX + before2].sort());

    expect((await b.store.deleteAllData()).success).toBe(true);
    expect(originalKeys()).toEqual([]);
    expect(await b.readsOriginal(before2)).toBe(false);

    const after = await b.upload('kidney'); // after the erase: its row survives, so its original stays
    later();
    expect(await a.store.refreshFromRemote()).toBe(true); // A takes the erase in

    expect(originalKeys()).toEqual([DOC_KEY_PREFIX + after]);
    expect(await a.readsOriginal(before1)).toBe(false);
    expect(await a.readsOriginal(before2)).toBe(false);
    expect(await a.readsOriginal(after)).toBe(true);
  });
});

describe('US-09 AC2d: log-off removes every off-file leftover, those written after the latest erase included', () => {
  it('a draft, an Lp(a) answer and a stored original, all written after an erase: log-off removes them all', async () => {
    const cloud = await chosenCloud();
    const tab = await openPage(cloud);
    expect((await tab.store.deleteAllData()).success).toBe(true); // the latest erase: everything below is newer
    tab.typeDraft('2.7');
    tab.keepLpa('row-a');
    const fallback = await openPage(null, true); // a tab of this browser that could not read the cloud
    const ref = await fallback.upload('lipids');
    expect(localStorage.getItem(BT_TIMELINE_DRAFT_KEY)).not.toBeNull();
    expect(localStorage.getItem(LPA_CHECK_KEPT_KEY)).not.toBeNull();
    expect(originalKeys()).toEqual([DOC_KEY_PREFIX + ref]);

    vi.stubGlobal('location', { reload: vi.fn() });
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('no network in this test'); }));
    const { logOff } = await import('../../standalone/connect');
    await logOff('self-host');

    expect(draftKeys()).toEqual([null, null]);
    expect(localStorage.getItem(LPA_CHECK_KEPT_KEY)).toBeNull();
    expect(originalKeys()).toEqual([]);
    const next = await openPage(null); // the page after the reload: a guest on this browser
    expect(next.restoredDraft()).toBeNull();
    expect(next.lpaAsks(['row-a'])).toEqual(['row-a']);
    expect(await next.readsOriginal(ref)).toBe(false);
  });
});

describe('US-11 AC16: each leftover carries the erase it was written under; a clear removes only older ones', () => {
  it('a tab taking an erase in late keeps the draft and the Lp(a) answer another tab wrote under that erase', async () => {
    const cloud = await chosenCloud();
    const x = await openPage(cloud);
    const y = await openPage(cloud);
    await eraseElsewhere(cloud);
    later();
    expect(await x.store.refreshFromRemote()).toBe(true);
    x.store.showErase(x.store.eraseIdentity); // X's page shows the new erase
    x.typeDraft('3.1');
    x.keepLpa('row-x');

    later();
    expect(await y.store.refreshFromRemote()).toBe(true); // Y takes the same erase in late

    expect((await openPage(cloud)).restoredDraft()).toBe('3.1');
    expect((await openPage(cloud)).lpaAsks(['row-x'])).toEqual([]);
  });

  it('a page showing the newer erase restores nothing of a draft another tab typed under the older one', async () => {
    const cloud = await chosenCloud();
    const x = await openPage(cloud);
    const y = await openPage(cloud);
    await eraseElsewhere(cloud);
    later();
    expect(await x.store.refreshFromRemote()).toBe(true);
    x.store.showErase(x.store.eraseIdentity);

    y.typeDraft('2.7'); // Y still shows the older erase

    expect(x.restoredDraft()).toBeNull();
  });

  it('same tab: both clears of its erase fail; a draft typed after the erase survives the next load', async () => {
    const cloud = await chosenCloud();
    const tab = await openPage(cloud);
    tab.typeDraft('2.7');
    const remove = Storage.prototype.removeItem;
    const refused = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key: string) {
      if (key === BT_TIMELINE_DRAFT_KEY) throw new Error('refused');
      remove.call(this, key);
    });
    expect((await tab.store.deleteAllData()).success).toBe(true);
    tab.store.clearOffFileData(); // the page's second try (roadmap-data.ts clearOffFileAfterErase)
    refused.mockRestore();
    expect(localStorage.getItem(BT_TIMELINE_DRAFT_KEY)).not.toBeNull();
    tab.store.showErase(tab.store.eraseIdentity);

    tab.typeDraft('3.1');

    expect((await openPage(cloud)).restoredDraft()).toBe('3.1');
  });

  it('a draft stored before stamps counts as written under the erase this browser last cleared for', async () => {
    const cloud = await chosenCloud();
    const x = await openPage(cloud);
    const y = await openPage(cloud);
    localStorage.setItem(OLD_BT_KEY, LEGACY_DRAFT);
    await eraseElsewhere(cloud);
    later();
    expect(await x.store.refreshFromRemote()).toBe(true); // from before the erase: gone
    expect(localStorage.getItem(OLD_BT_KEY)).toBeNull();

    localStorage.setItem(OLD_BT_KEY, LEGACY_DRAFT); // stored after X cleared, by a page from before stamps
    later();
    expect(await y.store.refreshFromRemote()).toBe(true); // Y takes the same erase in late: it stays

    expect(localStorage.getItem(OLD_BT_KEY)).toBe(LEGACY_DRAFT);
  });

  it('an original is stored with the record and erase the page shows, and one stored before stamps (a bare data URL) still reads', async () => {
    const tab = await openPage(null);
    const ref = await tab.upload('lipids');
    expect(JSON.parse(localStorage.getItem(DOC_KEY_PREFIX + ref)!)).toMatchObject({ lineage: 'local', erase: tab.store.shownErase });
    localStorage.setItem(`${OLD_DOC_PREFIX}old.pdf`, `data:application/pdf;base64,${btoa('%PDF-1.4 old')}`);
    expect(await tab.readsOriginal(ref)).toBe(true);
    expect(await tab.readsOriginal('old.pdf')).toBe(true);
  });

  it('a guest draft survives connecting a cloud record erased elsewhere: erases of two records are never compared', async () => {
    const cloud = await chosenCloud();
    await eraseElsewhere(cloud); // the cloud record was erased once, on another device
    localStorage.clear(); // a browser that never saw this cloud
    const guest = await openPage(null);
    guest.typeDraft('2.7');
    localStorage.setItem(BACKEND_KEY, MEMORY); // connect

    expect((await openPage(cloud)).restoredDraft()).toBe('2.7');
    expect(localStorage.getItem(BT_TIMELINE_DRAFT_KEY)).not.toBeNull();
  });

  it('a draft typed on the on-device page during an outage comes back on the cloud when no erase came meanwhile', async () => {
    const cloud = await chosenCloud();
    await eraseElsewhere(cloud);
    await openPage(cloud); // this browser's load takes that erase in
    const fallback = await openPage(null, true); // the cloud could not be read
    fallback.typeDraft('3.4');

    expect((await openPage(cloud)).restoredDraft()).toBe('3.4');
  });

  it('a tab still showing the older erase neither restores nor rewrites a draft another tab typed under the newer one', async () => {
    const cloud = await chosenCloud();
    const x = await openPage(cloud);
    const y = await openPage(cloud);
    await eraseElsewhere(cloud);
    later();
    expect(await y.store.refreshFromRemote()).toBe(true);
    y.store.showErase(y.store.eraseIdentity);
    y.typeDraft('3.1');
    const typed = localStorage.getItem(BT_TIMELINE_DRAFT_KEY);

    expect(x.restoredDraft()).toBeNull(); // X remounts its matrix, still on the older erase
    expect(localStorage.getItem(BT_TIMELINE_DRAFT_KEY)).toBe(typed);
    later();
    expect(await x.store.refreshFromRemote()).toBe(true);
    expect((await openPage(cloud)).restoredDraft()).toBe('3.1');
  });

  it('a mounted matrix holding no text, in a tab taking the erase in late, leaves the draft another tab typed after it', async () => {
    const cloud = await chosenCloud();
    const x = await openPage(cloud);
    const y = await openPage(cloud);
    const onScreen = y.holdMatrix();
    await eraseElsewhere(cloud);
    later();
    expect(await x.store.refreshFromRemote()).toBe(true); // one window here: this drops Y's screen too
    onScreen.type('2');
    onScreen.type(''); // typed, then emptied: nothing on screen, still mounted
    x.store.showErase(x.store.eraseIdentity);
    x.typeDraft('3.1');

    later();
    await onScreen.within(async () => expect(await y.store.refreshFromRemote()).toBe(true)); // React runs what it hears
    onScreen.unmount();

    expect((await openPage(cloud)).restoredDraft()).toBe('3.1');
  });

  it('a draft from before stamps that a failed clear left is not restored after the erase, and is gone at the next load', async () => {
    const cloud = await chosenCloud();
    const tab = await openPage(cloud);
    localStorage.setItem(OLD_BT_KEY, LEGACY_DRAFT);
    const remove = Storage.prototype.removeItem;
    const refused = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key: string) {
      if (key === OLD_BT_KEY) throw new Error('refused');
      remove.call(this, key);
    });
    expect((await tab.store.deleteAllData()).success).toBe(true);
    tab.store.clearOffFileData();
    tab.store.showErase(tab.store.eraseIdentity);

    expect(tab.restoredDraft()).toBeNull();
    refused.mockRestore();
    expect((await openPage(cloud)).restoredDraft()).toBeNull();
    expect(localStorage.getItem(OLD_BT_KEY)).toBeNull();
  });

  it('an Lp(a) answer kept on screen only before an erase is not stored as kept under the newer erase', async () => {
    const cloud = await chosenCloud();
    const tab = await openPage(cloud);
    const set = Storage.prototype.setItem;
    const refused = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === LPA_CHECK_KEPT_KEY) throw new Error('full');
      set.call(this, key, value);
    });
    tab.keepLpa('row-old'); // the browser refuses the store: kept on this page only
    refused.mockRestore();
    expect((await tab.store.deleteAllData()).success).toBe(true);
    tab.store.showErase(tab.store.eraseIdentity);

    tab.keepLpa('row-new');

    expect(tab.lpaAsks(['row-old', 'row-new'])).toEqual(['row-old']);
    expect((await openPage(cloud)).lpaAsks(['row-old', 'row-new'])).toEqual(['row-old']);
  });
});

describe('US-11 AC16, US-09 AC2d: each stamped leftover carries the log-off id it was written under', () => {
  const LOG_OFF_ID_KEY = 'health_roadmap_log_off_id';
  const stored = (ref: string) => [localStorage.getItem(BT_TIMELINE_DRAFT_KEY), localStorage.getItem(LPA_CHECK_KEPT_KEY), localStorage.getItem(DOC_KEY_PREFIX + ref)];

  it('a log-off that changes the id and leaves the stamped keys (a page from before stamps): the next load restores, shows and keeps nothing', async () => {
    localStorage.setItem(LOG_OFF_ID_KEY, 'log-off-one');
    const tab = await openPage(null);
    tab.typeDraft('2.7');
    tab.keepLpa('row-a');
    const ref = await tab.upload('lipids');
    expect(stored(ref)).not.toContain(null);

    localStorage.setItem(LOG_OFF_ID_KEY, 'log-off-two'); // that page's log-off: the id moves; the stamped keys stay

    const next = await openPage(null);
    expect(stored(ref)).toEqual([null, null, null]);
    expect(next.restoredDraft()).toBeNull();
    expect(next.lpaAsks(['row-a'])).toEqual(['row-a']);
    expect(await next.readsOriginal(ref)).toBe(false);
  });

  it('with no log-off since they were written, the next load restores all three', async () => {
    localStorage.setItem(LOG_OFF_ID_KEY, 'log-off-one');
    const tab = await openPage(null);
    tab.typeDraft('2.7');
    tab.keepLpa('row-a');
    const ref = await tab.upload('lipids');

    const next = await openPage(null);
    expect(stored(ref)).not.toContain(null);
    expect(next.restoredDraft()).toBe('2.7');
    expect(next.lpaAsks(['row-a'])).toEqual([]);
    expect(await next.readsOriginal(ref)).toBe(true);
  });
});

describe('US-11 AC16: a load removes what an older erase of its record left', () => {
  const left = () => [localStorage.getItem(BT_TIMELINE_DRAFT_KEY), localStorage.getItem(LPA_CHECK_KEPT_KEY)];

  it('a draft and an Lp(a) answer a lagging tab wrote under the older erase, after another tab cleared, do not stay past the next load', async () => {
    const cloud = await chosenCloud();
    const x = await openPage(cloud);
    const y = await openPage(cloud);
    await eraseElsewhere(cloud);
    later();
    expect(await x.store.refreshFromRemote()).toBe(true); // X clears; the kept erase moves
    y.typeDraft('2.7'); // Y still shows the older erase, and closes before it re-reads
    y.keepLpa('row-y');
    expect(left()).not.toContain(null);

    const next = await openPage(cloud);
    expect(left()).toEqual([null, null]);
    expect(next.lpaAsks(['row-y'])).toEqual(['row-y']);
    expect(next.restoredDraft()).toBeNull();
  });

  it('the same after an erase made by a page from before stamps, which moved the kept erase and left the stamped keys', async () => {
    const cloud = await chosenCloud();
    const tab = await openPage(cloud);
    tab.typeDraft('2.7');
    tab.keepLpa('row-a');
    await eraseElsewhere(cloud);
    const { MemoryAdapter } = await import('@roadmap/health-core/memory-adapter');
    const { eraseIdentityOf } = await import('@roadmap/health-core/erase-identity');
    const { body } = await new MemoryAdapter(cloud).read(ROADMAP_FILE_NAME);
    localStorage.setItem('health_roadmap_cleared_erase', JSON.stringify({ lineage: MEMORY, erase: eraseIdentityOf(body as never) }));

    const next = await openPage(cloud);
    expect(left()).toEqual([null, null]);
    expect(next.lpaAsks(['row-a'])).toEqual(['row-a']);
    expect(next.restoredDraft()).toBeNull();
  });

  it('an on-device page standing in for its cloud restores nothing a lagging tab wrote under the older cloud erase, and stores it as nothing of its own', async () => {
    const cloud = await chosenCloud();
    const x = await openPage(cloud);
    const y = await openPage(cloud);
    await eraseElsewhere(cloud);
    later();
    expect(await x.store.refreshFromRemote()).toBe(true);
    y.typeDraft('2.7');
    y.keepLpa('row-y');

    const fallback = await openPage(null, true); // the cloud could not be read
    expect(fallback.restoredDraft()).toBeNull();
    expect(fallback.lpaAsks(['row-y'])).toEqual(['row-y']);

    const back = await openPage(cloud);
    expect(left()).toEqual([null, null]);
    expect(back.restoredDraft()).toBeNull();
  });
});

describe('US-11 AC16: readers meet what the load did not remove', () => {
  it('a draft or an original from another log-off, met after the load, is absent, and the original goes', async () => {
    const tab = await openPage(null);
    const ref = await tab.upload('lipids');
    const other = (raw: string) => JSON.stringify({ ...JSON.parse(raw), gen: 'another-log-off' });
    localStorage.setItem(DOC_KEY_PREFIX + ref, other(localStorage.getItem(DOC_KEY_PREFIX + ref)!));
    localStorage.setItem(BT_TIMELINE_DRAFT_KEY, JSON.stringify({ lineage: 'local', erase: tab.store.shownErase, gen: 'another-log-off', value: JSON.parse(LEGACY_DRAFT) }));

    expect(await tab.readsOriginal(ref)).toBe(false);
    expect(localStorage.getItem(DOC_KEY_PREFIX + ref)).toBeNull();
    expect(tab.restoredDraft()).toBeNull();
  });

  it('a draft from before stamps stays under its old key when the stamped copy cannot be stored', async () => {
    const tab = await openPage(null);
    localStorage.setItem(OLD_BT_KEY, LEGACY_DRAFT);
    const set = Storage.prototype.setItem;
    const refused = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === BT_TIMELINE_DRAFT_KEY) throw new Error('full');
      set.call(this, key, value);
    });
    expect(tab.restoredDraft()).toBe('2.7');
    refused.mockRestore();
    expect(localStorage.getItem(OLD_BT_KEY)).toBe(LEGACY_DRAFT);
  });
});

describe('US-11 AC16: stamped leftovers live under their own keys', () => {
  it('a page from before stamps finds none of them under the keys it reads', async () => {
    const tab = await openPage(null);
    tab.typeDraft('2.7');
    tab.keepLpa('row-a');
    const ref = await tab.upload('lipids');

    expect([localStorage.getItem(OLD_BT_KEY), localStorage.getItem(OLD_LPA_KEY), localStorage.getItem(OLD_DOC_PREFIX + ref)]).toEqual([null, null, null]);
    expect([localStorage.getItem(BT_TIMELINE_DRAFT_KEY), localStorage.getItem(LPA_CHECK_KEPT_KEY), localStorage.getItem(DOC_KEY_PREFIX + ref)]).not.toContain(null);
  });

  it('an erase and log-off remove what is stored under the keys from before stamps too', async () => {
    const seedOld = () => {
      localStorage.setItem(OLD_BT_KEY, LEGACY_DRAFT);
      localStorage.setItem(OLD_LPA_KEY, '["row-a"]');
      localStorage.setItem(`${OLD_DOC_PREFIX}old.pdf`, 'data:application/pdf;base64,AAAA');
    };
    const oldKeys = () => [localStorage.getItem(OLD_BT_KEY), localStorage.getItem(OLD_LPA_KEY), localStorage.getItem(`${OLD_DOC_PREFIX}old.pdf`)];
    const cloud = await chosenCloud();
    const tab = await openPage(cloud);
    seedOld();
    tab.typeDraft('2.7');
    expect((await tab.store.deleteAllData()).success).toBe(true);
    expect(oldKeys()).toEqual([null, null, null]);
    expect(localStorage.getItem(BT_TIMELINE_DRAFT_KEY)).toBeNull();

    seedOld();
    tab.typeDraft('3.1');
    vi.stubGlobal('location', { reload: vi.fn() });
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('no network in this test'); }));
    const { logOff } = await import('../../standalone/connect');
    await logOff('self-host');
    expect(oldKeys()).toEqual([null, null, null]);
    expect(localStorage.getItem(BT_TIMELINE_DRAFT_KEY)).toBeNull();
  });
});
