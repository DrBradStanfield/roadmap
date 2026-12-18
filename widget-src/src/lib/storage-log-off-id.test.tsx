// @vitest-environment jsdom
/**
 * US-09 AC2c: a cloud page writes nothing to this device after a log-off on
 * this device, whether or not it heard of the log-off. Every on-device health
 * writer checks one state (healthWritesAllowed): the saved-record mirror, the
 * matrix drafts, the Lp(a) kept answers and the record's device copy. A page
 * writes its device copy under the generation it opened with.
 *
 * Each test is a fresh page: a fresh module graph, loaded after the device's
 * log-off id is set. The id then changes with no storage event, as for a tab
 * that heard nothing. Synthetic values; in-memory cloud; no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { uploadThrough } from '../testing/upload-save-kit';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

const LOG_OFF_ID_KEY = 'health_roadmap_log_off_id';
const BACKEND_KEY = 'health_roadmap_backend';
const MIRROR_KEY = 'health_roadmap_data';
const LPA_KEPT_KEY = 'health_roadmap_lpa_check_kept';
const VITALS_DRAFT_KEY = 'health_roadmap_vitals_draft';
const FILE_KEY = 'health_roadmap_file_v2';

const med = { id: 'm1', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg', updatedAt: '2026-10-20T00:00:00.000Z' } as never;

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  localStorage.setItem(LOG_OFF_ID_KEY, 'id-at-load');
  localStorage.setItem(BACKEND_KEY, 'memory'); // MemoryAdapter's id
});
afterEach(async () => {
  (await import('@testing-library/react')).cleanup();
  localStorage.clear();
});

/** This page opens a cloud record, as the standalone page does at load. */
async function cloudPage() {
  const { RoadmapStore } = await import('../storage/roadmap-store');
  return RoadmapStore.create(new MemoryAdapter(new MemoryCloud()));
}
/** Another tab logs off and the device signs in again; this page hears nothing. */
const logOffElsewhere = () => localStorage.setItem(LOG_OFF_ID_KEY, 'id-after');

async function typeWeight(value: string) {
  const { render, fireEvent } = await import('@testing-library/react');
  const { StartingInfoVitals } = await import('../components/StartingInfoVitals');
  const history: ApiMeasurement[] = [{
    id: 'sys1', metricType: 'systolic_bp', value: 120,
    recordedAt: '2026-09-01T00:00:00.000Z', createdAt: '2026-09-01T00:00:00.000Z', status: 'active',
  }];
  const view = render(<StartingInfoVitals vitalsHistory={history} unitSystem="si"
    onSave={async () => new Map()} formStage={3} plan={null}
    unitOverrides={{}} onToggleFieldUnit={() => {}}/>);
  const row = Array.from(view.container.querySelectorAll<HTMLElement>('.bt-row'))
    .find(r => r.querySelector('.bt-name-label')?.textContent === 'Weight')!;
  fireEvent.change(row.querySelector<HTMLElement>('.bt-cell-draft')!.querySelector('input')!, { target: { value } });
}

describe('US-09 AC2c: a cloud page loaded before a log-off writes no health data to this device after it', () => {
  it('a profile save writes no saved-record mirror', async () => {
    await cloudPage();
    const { saveToLocalStorage } = await import('./storage');
    const { writeMirror } = await import('./chat-mirror');
    logOffElsewhere();
    writeMirror({ profile: { heightCm: 175, sex: 'female' } as never });
    saveToLocalStorage('[0,null]', { inputs: { heightCm: 175 }, previousMeasurements: [], medications: [med], screenings: [], labEgfr: null, psa: null });
    expect(localStorage.getItem(MIRROR_KEY)).toBeNull();
  });

  it('a typed vitals value is not kept as a draft', async () => {
    await cloudPage();
    logOffElsewhere();
    await typeWeight('80');
    expect(localStorage.getItem(VITALS_DRAFT_KEY)).toBeNull();
  });

  it("a typed vitals value leaves the draft the device holds since the log-off", async () => {
    await cloudPage();
    logOffElsewhere();
    const theirs = JSON.stringify({ draft: { values: { weight: '79' } }, backfills: {}, meta: {} });
    localStorage.setItem(VITALS_DRAFT_KEY, theirs);
    await typeWeight('81');
    expect(localStorage.getItem(VITALS_DRAFT_KEY)).toBe(theirs);
  });

  it('an Lp(a) answer is not kept on the device', async () => {
    await cloudPage();
    const { keepLpaAsIs } = await import('./lpa-unit');
    logOffElsewhere();
    keepLpaAsIs('lpa-row-1');
    expect(localStorage.getItem(LPA_KEPT_KEY)).toBeNull();
  });

  it("a switch's copy to this device writes no record", async () => {
    const store = await cloudPage();
    store.addMeasurement('weight', 80, '2026-10-01T00:00:00.000Z', store.shownErase);
    await store.flush();
    logOffElsewhere();
    await store.copyToDevice().catch(() => {});
    expect(localStorage.getItem(FILE_KEY)).toBeNull();
  });
});

describe('US-09 AC2c controls', () => {
  it("after this page's own log-off begins, a typed value removes the draft", async () => {
    await cloudPage();
    const { beginRoadmapLogOff } = await import('../storage/web-record-host');
    beginRoadmapLogOff();
    localStorage.setItem(VITALS_DRAFT_KEY, JSON.stringify({ draft: { values: { weight: '79' } }, backfills: {}, meta: {} }));
    await typeWeight('81');
    expect(localStorage.getItem(VITALS_DRAFT_KEY)).toBeNull();
  });

  it('a page that heard a log-off while loading writes nothing when it opens on the device with the same id', async () => {
    const { listenForOtherTabsLogOff, LocalStorageAdapter } = await import('../storage/local-storage-adapter');
    listenForOtherTabsLogOff();
    window.dispatchEvent(Object.assign(new Event('storage'), { key: 'health_roadmap_log_off_signal' }));
    const { RoadmapStore } = await import('../storage/roadmap-store');
    await RoadmapStore.create(new LocalStorageAdapter());
    const { healthWritesAllowed } = await import('./storage');
    const { writeMirror } = await import('./chat-mirror');
    expect(localStorage.getItem(LOG_OFF_ID_KEY)).toBe('id-at-load');
    expect(healthWritesAllowed()).toBe(false);
    writeMirror({ medications: [med] });
    expect(localStorage.getItem(MIRROR_KEY)).toBeNull();
  });

  it('a page that finds the id changed as it opens on the device leaves the draft key alone', async () => {
    const { healthWritesAllowed } = await import('./storage');
    logOffElsewhere();
    const { RoadmapStore } = await import('../storage/roadmap-store');
    const { LocalStorageAdapter } = await import('../storage/local-storage-adapter');
    await RoadmapStore.create(new LocalStorageAdapter());
    expect(healthWritesAllowed()).toBe(false);
    const theirs = JSON.stringify({ draft: { values: { weight: '79' } }, backfills: {}, meta: {} });
    localStorage.setItem(VITALS_DRAFT_KEY, theirs);
    await typeWeight('81');
    expect(localStorage.getItem(VITALS_DRAFT_KEY)).toBe(theirs);
  });

  it('US-09 AC80 a guest page stops writing when the generation changes', async () => {
    localStorage.removeItem(BACKEND_KEY);
    const { RoadmapStore } = await import('../storage/roadmap-store');
    const { LocalStorageAdapter } = await import('../storage/local-storage-adapter');
    const store = await RoadmapStore.create(new LocalStorageAdapter());
    const { saveToLocalStorage } = await import('./storage');
    const { keepLpaAsIs } = await import('./lpa-unit');
    logOffElsewhere();
    saveToLocalStorage(store.eraseIdentity, {
      inputs: {}, previousMeasurements: [], medications: [med], screenings: [], labEgfr: null, psa: null,
    });
    keepLpaAsIs('lpa-row-1');
    await typeWeight('80');
    store.addMeasurement('weight', 80, '2026-10-01T00:00:00.000Z', store.shownErase);
    await store.flush().catch(() => {});
    expect(localStorage.getItem(MIRROR_KEY)).toBeNull();
    // A page whose log-off id changed since load is off the chosen record, so it writes no draft and no
    // Lp(a) answer (US-11 AC6); the answer is kept on the page.
    expect(localStorage.getItem(LPA_KEPT_KEY)).toBeNull();
    expect(localStorage.getItem(VITALS_DRAFT_KEY)).toBeNull();
    expect(localStorage.getItem(FILE_KEY)).toBeNull();
  });

  it('a cloud page loaded after the log-off writes normally', async () => {
    logOffElsewhere();
    const { initRoadmapStore, copyRecordToDevice } = await import('./roadmap-data');
    await initRoadmapStore(new MemoryAdapter(new MemoryCloud()));
    const { writeMirror } = await import('./chat-mirror');
    const { keepLpaAsIs } = await import('./lpa-unit');
    writeMirror({ medications: [med] });
    keepLpaAsIs('lpa-row-1');
    await typeWeight('80');
    await copyRecordToDevice();
    expect(localStorage.getItem(MIRROR_KEY)).not.toBeNull();
    expect(localStorage.getItem(LPA_KEPT_KEY)).not.toBeNull();
    expect(localStorage.getItem(VITALS_DRAFT_KEY)).not.toBeNull();
    expect(localStorage.getItem(FILE_KEY)).not.toBeNull();
  });
});

describe('US-09 AC2c: document originals on a page that runs on its device copy', () => {
  const DOC_PREFIX = 'health_roadmap_doc_v2:';
  const scan = () => [{ documentType: 'other', title: 'Synthetic scan', documentDate: '2026-10-01', contentMd: '',
    metadata: {}, sourceFileName: 'synthetic-scan.pdf', file: new Blob(['synthetic'], { type: 'application/pdf' }) }];
  const storedOriginals = () => Object.keys(localStorage).filter((key) => key.startsWith(DOC_PREFIX));
  async function devicePage() {
    const { RoadmapStore } = await import('../storage/roadmap-store');
    const { LocalStorageAdapter } = await import('../storage/local-storage-adapter');
    return RoadmapStore.create(new LocalStorageAdapter());
  }

  it('a fallback page that saves a document after a log-off elsewhere stores no original, and the save still answers', async () => {
    const store = await devicePage(); // the chosen cloud ('memory') could not be read
    logOffElsewhere();
    const result = await uploadThrough(store, scan());
    expect(storedOriginals()).toEqual([]);
    expect(result).toMatchObject({ ok: true, outcome: { documents: 1, unstored: 1 } }); // the details stand on the page; the record write is refused
  });

  it('control: a guest page still stores the original', async () => {
    localStorage.removeItem(BACKEND_KEY);
    const store = await devicePage();
    expect(await uploadThrough(store, scan())).toMatchObject({ ok: true, outcome: { unstored: 0 } });
    expect(storedOriginals()).toHaveLength(1);
  });
});

describe('US-09 AC2h: a page whose record is still opening', () => {
  /** A page that learns it is a device page only when its record opens; `logOff` runs while it is still opening. */
  async function devicePageOpening(logOff: boolean) {
    localStorage.removeItem(BACKEND_KEY); // this browser's own record is the chosen one
    const { writeMirror } = await import('./chat-mirror');
    const { keepLpaAsIs } = await import('./lpa-unit');
    const { initRoadmapStore } = await import('./roadmap-data');
    const { LocalStorageAdapter } = await import('../storage/local-storage-adapter');
    if (logOff) logOffElsewhere();
    await initRoadmapStore(new LocalStorageAdapter());
    writeMirror({ medications: [med] });
    keepLpaAsIs('lpa-row-1');
  }

  it('writes no health data after a log-off elsewhere, before it knows it is a device page', async () => {
    await devicePageOpening(true);
    expect(localStorage.getItem(MIRROR_KEY)).toBeNull();
    expect(localStorage.getItem(LPA_KEPT_KEY)).toBeNull();
  });

  it('control: the same page with no log-off writes the mirror and the kept answer', async () => {
    await devicePageOpening(false);
    expect(localStorage.getItem(MIRROR_KEY)).not.toBeNull();
    expect(localStorage.getItem(LPA_KEPT_KEY)).not.toBeNull();
  });

  it('publishes no context while the record is still opening', async () => {
    const { writeMirror } = await import('./chat-mirror');
    writeMirror({ medications: [med] });
    expect((await import('./storage')).healthWritesAllowed()).toBe(true);
    expect(localStorage.getItem(MIRROR_KEY)).toBeNull();
  });

  it('a page that never opens a record (the chat embed, the blog bubble) writes only while the id is the one it loaded with', async () => {
    const { healthWritesAllowed } = await import('./storage');
    const { writeMirror } = await import('./chat-mirror');
    writeMirror({ medications: [med] });
    expect((await import('./storage')).healthWritesAllowed()).toBe(true);
    expect(localStorage.getItem(MIRROR_KEY)).toBeNull();
    logOffElsewhere();
    writeMirror({ medications: [med] });
    expect(localStorage.getItem(MIRROR_KEY)).toBeNull();
    expect(healthWritesAllowed()).toBe(false);
  });
});

describe('US-09 AC2c: a cloud page restored from the back-forward cache', () => {
  it('still writes nothing after a log-off elsewhere while it was away', async () => {
    await cloudPage();
    const { healthWritesAllowed } = await import('./storage');
    const { writeMirror } = await import('./chat-mirror');
    logOffElsewhere();
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(healthWritesAllowed()).toBe(false);
    writeMirror({ medications: [med] });
    expect(localStorage.getItem(MIRROR_KEY)).toBeNull();
  });
});

describe('US-09 AC2c, AC2h: the health-write state', () => {
  const quiet = { mode: 'loading', logOffHeard: false } as const;
  const heard = { mode: 'loading', logOffHeard: true } as const;
  const device = { mode: 'device' } as const;
  const fallback = { mode: 'fallback', backend: 'memory' } as const;
  const cloud = { mode: 'cloud', storeId: 'memory' } as const;
  const otherCloud = { mode: 'cloud', storeId: 'google-drive' } as const;
  const stopped = { mode: 'stopped' } as const;
  // A page opening on the device: a guest (no cloud chosen) or a cloud's fallback, same id or changed.
  const guest = { type: 'deviceOpened', sameSignIn: true, chosen: 'local' } as const;
  const guestChanged = { type: 'deviceOpened', sameSignIn: false, chosen: 'local' } as const;
  const fellBack = { type: 'deviceOpened', sameSignIn: true, chosen: 'memory' } as const;
  const fellBackChanged = { type: 'deviceOpened', sameSignIn: false, chosen: 'memory' } as const;
  const opened = { type: 'cloudOpened', storeId: 'memory' } as const;
  const otherOpened = { type: 'cloudOpened', storeId: 'google-drive' } as const;
  const hear = { type: 'logOffHeard' } as const;
  const stop = { type: 'stop' } as const;
  it.each([
    [quiet, guest, device],
    [quiet, guestChanged, stopped],
    [quiet, fellBack, fallback],
    [quiet, fellBackChanged, stopped],
    [quiet, opened, cloud],
    [quiet, hear, heard],
    [quiet, stop, stopped],
    [heard, guest, stopped],
    [heard, guestChanged, stopped],
    [heard, fellBack, stopped],
    [heard, fellBackChanged, stopped],
    [heard, opened, stopped],
    [heard, hear, heard],
    [heard, stop, stopped],
    [device, guest, device],
    [device, guestChanged, device],
    [device, fellBack, device], // a second host on a guest page (the chat history's) keeps the guest rule
    [device, fellBackChanged, device],
    [device, opened, cloud],
    [device, hear, device],
    [device, stop, stopped],
    [fallback, guest, fallback], // a second host on a fallback page changes nothing
    [fallback, guestChanged, fallback],
    [fallback, fellBack, fallback],
    [fallback, fellBackChanged, fallback],
    [fallback, opened, cloud],
    [fallback, hear, stopped],
    [fallback, stop, stopped],
    [cloud, guest, device],
    [cloud, guestChanged, stopped],
    [cloud, fellBack, fallback],
    [cloud, fellBackChanged, stopped],
    [cloud, opened, cloud],
    [cloud, otherOpened, otherCloud], // two cloud hosts in a row (the OAuth return's lift, then the store): the last one's id
    [cloud, hear, stopped],
    [cloud, stop, stopped],
    [stopped, guest, stopped],
    [stopped, guestChanged, stopped],
    [stopped, fellBack, stopped],
    [stopped, fellBackChanged, stopped],
    [stopped, opened, stopped],
    [stopped, otherOpened, stopped],
    [stopped, hear, stopped],
    [stopped, stop, stopped],
  ] as const)('%o + %o -> %o', async (state, event, next) => {
    const { healthWritesTransition } = await import('./storage');
    expect(healthWritesTransition(state, event)).toEqual(next);
  });

  it('PIN: a guest that connects without a reload takes the cloud rule (device + cloudOpened -> cloud)', async () => {
    const { healthWritesTransition } = await import('./storage');
    expect(healthWritesTransition(device, opened)).toEqual(cloud);
  });
});

describe('US-09 AC80 hidden tabs wait for both cleanup and their own save', () => {
  const stopped = { mode: 'stopped' } as const;
  const saving = { ...stopped, phase: 'saving' } as const;
  const cleared = { ...stopped, phase: 'savingAfterCleanup' } as const;
  const cleanup = { ...stopped, phase: 'cleanup' } as const;
  const reload = { ...stopped, phase: 'reload' } as const;
  const failed = { ...stopped, phase: 'cloudStopped' } as const;
  const hide = { type: 'hide', backend: 'cloud', status: 'saving' } as const;
  it.each([
    [{ mode: 'cloud', storeId: 'memory' }, hide, saving],
    [{ mode: 'device' }, { ...hide, backend: 'local' }, cleanup],
    [stopped, { ...hide, status: 'saved' }, cleanup],
    [{ mode: 'cloud', storeId: 'google-drive' }, { ...hide, status: 'not-saved' }, saving],
    [stopped, { ...hide, status: 'not-saved' }, saving],
    [saving, { ...hide, status: 'not-saved' }, saving],
    [stopped, { ...hide, status: 'not-saved-on-device' }, failed],
    [stopped, { ...hide, backend: 'local', status: 'not-saved' }, { ...stopped, phase: 'deviceStopped' }],
    [saving, hide, saving],
    [saving, { type: 'saved' }, cleanup],
    [saving, { type: 'cleared' }, cleared],
    [saving, { type: 'failed' }, failed],
    [cleared, { type: 'saved' }, reload],
    [cleared, { type: 'failed' }, failed],
    [cleanup, { type: 'cleared' }, reload],
    [failed, { type: 'cleared' }, failed],
    [failed, hide, failed],
    [reload, hide, reload],
  ] as const)('%o + %o -> %o', async (state, event, next) => {
    const { healthWritesTransition } = await import('./storage');
    expect(healthWritesTransition(state, event)).toEqual(next);
  });
});
