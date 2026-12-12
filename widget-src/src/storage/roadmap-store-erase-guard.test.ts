// @vitest-environment jsdom
/**
 * US-16 AC2a (adversary R6, 2026-10-21): the store refuses a write the page
 * made against an erase it no longer holds. Two cases. While this copy's own
 * erase swaps in and writes, every write is refused. And once the page has
 * marked the erase it shows (`showErase`), a write is refused while this copy
 * is at another one: what the page shows is pre-erase. A refusal is each
 * method's own error answer, never a throw, and leaves the record as it was.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { migrateFile } from '@roadmap/health-core/migrate';
import { rowRootIds } from '@roadmap/health-core/merge';
import type { FileDocument, RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { sha256Blob } from '../lib/archive-payloads';
import { BT_TIMELINE_DRAFT_KEY } from '../lib/storage';
import { REMOTE_CHANGED_EVENT, RoadmapStore } from './roadmap-store';
import { BACKEND_KEY } from './web-record-host';
import { seedDocuments } from '../testing/seed-record';
import { uploadThrough } from '../testing/upload-save-kit';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

const fileOf = (store: RoadmapStore) => (store as unknown as { file: RoadmapFile }).file;
const cloudFile = (cloud: MemoryCloud) => JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;

/** This copy's cloud: `hold` stops the erase at its write until released. */
class HeldCloud extends MemoryAdapter {
  private gate: Promise<void> | null = null;
  private entered: () => void = () => {};
  hold() {
    let release!: () => void;
    this.gate = new Promise<void>((r) => { release = r; });
    const reached = new Promise<void>((r) => { this.entered = r; });
    return { reached, release };
  }
  async write(...args: Parameters<MemoryAdapter['write']>) {
    if (this.gate && args[0] === ROADMAP_FILE_NAME && ((args[1] as RoadmapFile).meta?.eraseEpoch ?? 0) > 0) {
      this.entered();
      await this.gate;
    }
    return super.write(...args);
  }
}

/** A store holding one of everything a write below can touch. */
async function seeded(adapter: MemoryAdapter) {
  const store = await RoadmapStore.create(adapter);
  store.saveChangedMeasurements({ sex: 'male', heightCm: 178 }, {}, store.shownErase);
  const weight = store.addMeasurement('weight', 82, '2026-09-01', store.shownErase);
  store.saveMedication('statin', 'rosuvastatin', 10, 'mg', store.shownErase);
  store.saveSupplement('omega3', 'Omega-3', 1, 'g', undefined, undefined, store.shownErase);
  const saved = await seedDocuments(store, [{
    documentType: 'lab_report', title: 'Synthetic report', documentDate: '2026-09-01',
    contentMd: 'Synthetic fixture', metadata: {}, sourceFileName: 'synthetic.pdf',
  }]);
  await store.flush();
  if (weight.status !== 'inserted') throw new Error('setup failed');
  return { store, weightId: weight.row.id, documentId: saved[0].id };
}

const ERASED = { ok: false, reason: 'erased', message: 'Failed to save. Please try again.' };
/** Every write the page reaches, each with the answer a refusal gives. */
const WRITES: Array<[string, (s: RoadmapStore, ids: { weightId: string; documentId: string }) => unknown | Promise<unknown>, unknown, unknown?]> = [
  ['addMeasurement', (s) => s.addMeasurement('waist', 90, '2026-09-02', s.shownErase), { status: 'error' }],
  ['correctValue', (s, ids) => s.correctValue(ids.weightId, 81, s.shownErase), 'erased', 'erasing'],
  ['moveBloodTest', (s) => s.moveBloodTest('2026-09-01', '2026-08-30', [], {}, s.shownErase), { status: 'error' }],
  ['saveChangedMeasurements', (s) => s.saveChangedMeasurements({ heightCm: 181 }, { heightCm: 178 }, s.shownErase), { ok: false }],
  ['saveMedication', (s) => s.saveMedication('statin', 'atorvastatin', 20, 'mg', s.shownErase), false],
  ['saveSupplement', (s) => s.saveSupplement('vitd', 'Vitamin D', 25, 'mcg', undefined, undefined, s.shownErase), false],
  ['deleteSupplementApi', (s) => s.deleteSupplementApi('omega3', s.shownErase), false],
  ['saveScreening', (s) => s.saveScreening('colorectal_method', 'fit', s.shownErase), false],
  ['bulkSaveMeasurements', (s) => s.bulkSaveMeasurements([{ metricType: 'waist', value: 90, recordedAt: '2026-09-02', source: 'manual' }], s.shownErase), { saved: [], skippedDuplicates: 0, errorCount: 1, refused: [] }],
  // The two upload writers, now the upload's one Save (storage/upload-save-store.ts): its values, then its document.
  ['bulkSaveLabValues (the upload Save)', (s) => uploadThrough(s, [{ report: 'ferritin.pdf', reportDate: '2026-09-01', values: [{ name: 'Ferritin', value: 75, unit: 'µg/L' }] }]), ERASED],
  ['bulkSaveDocuments (the upload Save)', (s) => uploadThrough(s, [{
    documentType: 'clinic_letter', title: 'Another letter', documentDate: '2026-09-02',
    contentMd: 'Synthetic fixture', metadata: {}, sourceFileName: 'another.pdf',
  }]), ERASED],
  ['deleteDocument', (s, ids) => s.deleteDocument(ids.documentId, s.shownErase), false],
  ['setLpaUnit', (s) => s.setLpaUnit('mg/dL', s.shownErase), false],
  ['markReportEmailCaptured', (s) => s.markReportEmailCaptured(s.shownErase), false],
  ['setReminderRows', (s) => s.setReminderRows([{ status: 'active', token: 't', email: 'a@example.com', provider: 'dropbox' }], s.shownErase), false],
];

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(BACKEND_KEY, 'memory'); // every page here is a cloud page, which runs with its backend remembered
});
afterEach(() => vi.restoreAllMocks());

describe('US-16 AC2a: the store refuses a write made against an erase it no longer holds', () => {
  it.each(WRITES)('%s: refused while the page shows another erase, and the record is unchanged', async (_name, write, refusal) => {
    const { store, ...ids } = await seeded(new MemoryAdapter(new MemoryCloud()));
    store.showErase(store.eraseIdentity);
    expect(store.shownErase).toBe(store.eraseIdentity);
    const before = JSON.stringify(fileOf(store));
    store.showErase('[0,"an erase the page showed"]');
    expect(await write(store, ids)).toEqual(refusal);
    expect(JSON.stringify(fileOf(store))).toBe(before);
  });

  it.each(WRITES)('%s: refused while this copy\'s erase is writing, and the erased record stays empty', async (_name, write, refusal, during = refusal) => {
    const cloud = new MemoryCloud();
    const adapter = new HeldCloud(cloud);
    const { store, ...ids } = await seeded(adapter);
    store.showErase(store.eraseIdentity); // The editor opened before the erase swapped the copy.
    const held = adapter.hold();
    const erase = store.deleteAllData();
    await held.reached;
    const erased = JSON.stringify(fileOf(store));
    expect(await write(store, ids)).toEqual(during);
    expect(JSON.stringify(fileOf(store))).toBe(erased);
    held.release();
    expect((await erase).success).toBe(true);
    const file = cloudFile(cloud);
    expect(file.meta.eraseEpoch).toBe(1);
    expect([file.measurements, file.labValues, file.medications, file.supplements, file.documents]).toEqual([[], [], [], [], []]);
    expect(file.profile).not.toHaveProperty('heightCm');
  });

  it('US-04 AC9: a correction can be retried after the erase cannot read the record', async () => {
    const adapter = new MemoryAdapter(new MemoryCloud());
    const { store, weightId } = await seeded(adapter);
    const opened = store.shownErase;
    vi.spyOn(adapter, 'read').mockRejectedValueOnce(new Error('offline'));
    const erase = store.deleteAllData();
    expect(store.correctValue(weightId, 81, opened)).toBe('erasing');
    expect((await erase).success).toBe(false);
    expect(store.correctValue(weightId, 81, opened)).toBe('ok');
    await store.flush();
  });

  it('with no page mark, and once the erase has written, writes land as before', async () => {
    const cloud = new MemoryCloud();
    const { store } = await seeded(new MemoryAdapter(cloud));
    expect((await store.deleteAllData()).success).toBe(true);
    expect(store.addMeasurement('waist', 90, '2026-09-02', store.shownErase).status).toBe('inserted');
    store.showErase(store.eraseIdentity); // the page shows the erased record
    expect(store.saveMedication('statin', 'atorvastatin', 20, 'mg', store.shownErase)).toBe(true);
  });
});

// Adversary R3: a pass that folds a remote change in, then a later pass that
// fails, left the page unaware of the change until a reload.
/** Another device erases the shared record: `sameEpoch` for a later erase
 *  at the epoch already held (an older app's). It lists only the rows it saw. */
async function otherDeviceErases(cloud: MemoryCloud, sameEpoch = false) {
  const adapter = new MemoryAdapter(cloud);
  const { body, version } = await adapter.read(ROADMAP_FILE_NAME);
  const now = new Date(Date.now() + 1000).toISOString();
  const prior = migrateFile(body, { deviceId: 'other', now });
  const erased = migrateFile(null, { deviceId: 'other', now });
  const epoch = (prior.meta.eraseEpoch ?? 0) + (sameEpoch ? 0 : 1);
  erased.schemaVersion = prior.schemaVersion > 1 ? prior.schemaVersion : 2;
  erased.erasedRows = { fromEpoch: prior.erasedRows?.fromEpoch ?? epoch, ids: [...new Set([...rowRootIds(prior), ...(prior.erasedRows?.ids ?? [])])].sort() };
  erased.meta.eraseEpoch = epoch;
  erased.meta.erasedAt = now;
  await adapter.write(ROADMAP_FILE_NAME, erased, version);
}

// Codex R3, adversary R3: a page mark cannot tell a stale request from a
// fresh one. A write carries the erase the page showed when it was asked for.
describe('US-16 AC2a: a write carries the erase it was asked for under', () => {
  it('a write asked for before an erase is refused after the page has shown that erase; a fresh one lands', async () => {
    const cloud = new MemoryCloud();
    const { store } = await seeded(new MemoryAdapter(cloud));
    store.showErase(store.eraseIdentity);
    const asked = store.shownErase; // a timer armed now
    expect((await store.deleteAllData()).success).toBe(true);
    store.showErase(store.eraseIdentity); // the page shows the erase
    expect(store.saveMedication('statin', 'atorvastatin', 20, 'mg', asked)).toBe(false);
    expect(store.addMeasurement('waist', 90, '2026-09-02', asked)).toEqual({ status: 'error' });
    expect(store.saveMedication('statin', 'atorvastatin', 20, 'mg', store.shownErase)).toBe(true);
  });
});

// Codex R1/R2, adversary R4: an upload stands for the erase it started under.
describe('US-16 AC2a: a document upload refused at its commit', () => {
  class HeldBlobs extends MemoryAdapter {
    private gate: Promise<void> | null = null;
    private entered: () => void = () => {};
    hold() {
      let release!: () => void;
      this.gate = new Promise<void>((r) => { release = r; });
      const reached = new Promise<void>((r) => { this.entered = r; });
      return { reached, release };
    }
    async writeDocument(ref: string, bytes: Blob) {
      if (this.gate) { this.entered(); await this.gate; }
      return super.writeDocument(ref, bytes);
    }
  }
  const upload = (bytes: Blob) => [{
    documentType: 'pathology_report', title: 'Held report', documentDate: '2026-09-03',
    contentMd: 'Synthetic fixture', metadata: {}, sourceFileName: 'held.pdf', file: bytes,
  }];

  it('a blob upload that lands after the erase appends nothing', async () => {
    const cloud = new MemoryCloud();
    const adapter = new HeldBlobs(cloud);
    const { store } = await seeded(adapter);
    const held = adapter.hold();
    const pending = uploadThrough(store, upload(new Blob(['held bytes'], { type: 'application/pdf' })));
    await held.reached;
    expect((await store.deleteAllData()).success).toBe(true);
    held.release();
    expect(await pending).toEqual(ERASED);
    expect(fileOf(store).documents).toEqual([]);
    await store.flush();
    expect(cloudFile(cloud).documents).toEqual([]);
  });

  it('a refused archive upgrade leaves the connector\'s metadata-only row as it was', async () => {
    const cloud = new MemoryCloud();
    const adapter = new HeldBlobs(cloud);
    const store = await RoadmapStore.create(adapter);
    const bytes = new Blob(['connector bytes'], { type: 'application/pdf' });
    const row: FileDocument = {
      id: 'connector-row', title: 'Connector report', type: 'pathology_report', date: '2026-09-01',
      fileRef: '', contentHash: await sha256Blob(bytes), mimeType: '', extractedText: 'Synthetic fixture',
      addedAt: new Date().toISOString(), metadata: {}, sourceFileName: 'connector.pdf',
    };
    fileOf(store).documents.push(row); // never seen by the other device, so its erase does not list it
    const held = adapter.hold();
    const pending = uploadThrough(store, upload(bytes));
    await held.reached;
    await otherDeviceErases(cloud);
    expect(await store.refreshFromRemote()).toBe(true);
    held.release();
    expect(await pending).toEqual(ERASED);
    const kept = fileOf(store).documents.filter((d) => d.id === 'connector-row');
    expect(kept).toHaveLength(1);
    expect(kept[0].deleted).toBeFalsy();
  });
});

// Adversary R6: an erase from elsewhere at the epoch already held moves the
// erase too, and the matrices' drafts belong to the record it erased.
describe('US-11: a later erase at the same epoch clears the matrices\' drafts', () => {
  it('drops the drafts when the re-read takes it in', async () => {
    const cloud = new MemoryCloud();
    const { store } = await seeded(new MemoryAdapter(cloud));
    expect((await store.deleteAllData()).success).toBe(true);
    localStorage.setItem(BT_TIMELINE_DRAFT_KEY, '{"draft":{"values":{"ldl":"3.2"}}}');
    await otherDeviceErases(cloud, true);
    expect(await store.refreshFromRemote()).toBe(true);
    expect(localStorage.getItem(BT_TIMELINE_DRAFT_KEY)).toBeNull();
  });
});

describe('US-34 AC1: a save that folds a remote change in announces it even when a later pass fails', () => {
  it('fires the remote-change event when the second pass throws', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));
    store.addMeasurement('weight', 82, '2026-09-01', store.shownErase);
    await store.flush();
    // Another device saves a waist.
    const other = await RoadmapStore.create(new MemoryAdapter(cloud));
    other.addMeasurement('waist', 90, '2026-09-01', other.shownErase);
    await other.flush();
    // This copy saves; while its first write is in flight it changes again,
    // so the save goes round, and that second write fails.
    let writes = 0;
    const write = MemoryAdapter.prototype.write;
    vi.spyOn(MemoryAdapter.prototype, 'write').mockImplementation(async function (this: MemoryAdapter, ...args) {
      writes += 1;
      if (writes === 1) {
        store.addMeasurement('weight', 83, '2026-09-02', store.shownErase);
        return write.apply(this, args);
      }
      throw new Error('cloud did not answer');
    });
    const heard = vi.fn();
    window.addEventListener(REMOTE_CHANGED_EVENT, heard);
    try {
      store.addMeasurement('ldl', 3.1, '2026-09-01', store.shownErase);
      await expect(store.flush()).rejects.toThrow();
    } finally {
      window.removeEventListener(REMOTE_CHANGED_EVENT, heard);
    }
    expect(store.loadAllHistory().some((m) => m.metricType === 'waist')).toBe(true);
    expect(heard).toHaveBeenCalled();
  });
});
