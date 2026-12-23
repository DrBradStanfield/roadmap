import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { inFlight, type SaveOutcome as SharedOutcome, type UploadState } from '@roadmap/health-core/upload-flow';
import type { ChoiceChange } from '@roadmap/health-core/upload-choices';
import { reviewedWrites, uploadReview, type UploadReview } from '@roadmap/health-core/upload-review';
import { uploadSave } from '@roadmap/health-core/upload-save';
import type { ScreeningPerson } from '@roadmap/health-core/upload-screening';
import { deleteUserData, flushRoadmapStore, getShownErase, initRoadmapStore, recordFileSync } from '../lib/roadmap-data';
import { sharedSave } from '../lib/upload-shared-save';
import { uploadScreens } from '../lib/upload-screens';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { BACKEND_KEY } from '../storage/web-record-host';
import { RoadmapStore } from '../storage/roadmap-store';
import type { labImport } from '../lib/upload-api';
import { UNDATED_PREVIOUS } from '@roadmap/health-core/lab-extraction';
import { drive } from './upload-driver';
import { stamped } from './upload-save-kit';
import type { HealthUploadAPI } from '../upload-entry';

/** Picked file name and READS key (or ZIP members). */
export type Pick = { name: string; read: string } | { name: string; members: Array<{ name: string; read: string }> };

export interface Seed {
  name: string;
  cloud: boolean;
  /** The cloud refuses every original. */
  failWrite?: boolean;
  /** Runs between plan and commit at the first original write unless beforeValues is set. */
  midway?: () => Promise<void>;
  /** Runs at the first original write with the cloud, for a synced edit. */
  beforeValues?: (cloud: MemoryCloud) => Promise<void>;
  /** Reject the first Save and retry from saveFailed. */
  failFirst?: boolean;
  record?: (store: RoadmapStore) => void | Promise<void>;
  files: Pick[];
  person?: ScreeningPerson;
  /** File index in picked order and change. */
  choices?: (review: UploadReview, s: UploadState) => Array<{ file: number; change: ChoiceChange }>;
}

export interface Counts { values: number; documents: number; skipped: number; refused: number }
export interface Side { record: Snapshot; events: Array<[string, unknown]>; sentry: number; done: boolean; counts: Counts | null }

// The caller mocks transport, hashing, analytics and Sentry.
export interface Probes {
  tracked: Array<[string, unknown]>;
  sentryCalls: () => number;
  failNext: { shared: boolean };
}

class SeedCloud extends MemoryAdapter {
  constructor(cloud: MemoryCloud, private readonly seed: Seed) { super(cloud); }
  private reached = false;
  async writeDocument(ref: string, bytes: Blob): Promise<void> {
    const midway = this.seed.beforeValues ?? this.seed.midway;
    if (midway && !this.reached) { this.reached = true; await midway(this.cloud); }
    if (this.seed.failWrite) throw new Error('Synthetic test: the cloud refused the original');
    return super.writeDocument(ref, bytes);
  }
}

export async function eraseHere(): Promise<void> {
  const erase = await deleteUserData();
  if (!erase.success) throw new Error(`Synthetic test: the erase was refused: ${erase.error}`);
}

async function open(seed: Seed): Promise<MemoryCloud | null> {
  localStorage.clear();
  // Remember the backend so the cloud page may erase this device's off-file data.
  if (seed.cloud) localStorage.setItem(BACKEND_KEY, 'memory');
  const cloud = new MemoryCloud();
  const first = await RoadmapStore.create(seed.cloud ? new MemoryAdapter(cloud) : new LocalStorageAdapter());
  await seed.record?.(first);
  await first.flush();
  await initRoadmapStore(seed.cloud ? new SeedCloud(cloud, seed) : new LocalStorageAdapter());
  return seed.cloud ? cloud : null;
}

const fileOf = (p: Pick) => new File([`read:${'read' in p ? p.read : p.members.map((m) => m.read).join(',')}`], p.name, { type: p.name.endsWith('.zip') ? 'application/zip' : 'application/pdf' });

export async function adapterSave(seed: Seed, upload: HealthUploadAPI, probes: Probes): Promise<Side> {
  const cloud = await open(seed);
  probes.tracked.length = 0;
  const sentry0 = probes.sentryCalls();
  const run = drive(upload, seed.files.map(fileOf));
  for (let i = 0; i < 200 && !(run.state().phase === 'open' && inFlight(run.state()) === 0); i++) await new Promise((r) => setTimeout(r, 0));
  const now = new Date().toISOString();
  const ids = run.state().phase === 'choosing' ? [] : (run.state() as Extract<UploadState, { files: unknown }>).files.map((f) => f.id);
  for (const { file, change } of seed.choices?.(uploadReview(run.state(), recordFileSync()!, now), run.state()) ?? []) {
    run.send({ type: 'chose', id: ids[file], change, now });
  }
  const { review, view } = uploadScreens(upload, run.state(), recordFileSync()!, now, seed.cloud, () => 'si', seed.person);
  let outcome: SharedOutcome | null = null;
  if (view.save.enabled) {
    probes.failNext.shared = !!seed.failFirst;
    for (let attempt = 0; attempt < 2 && run.state().phase !== 'done'; attempt++) {
      run.send({ type: 'saveStarted', reviewed: reviewedWrites(review) });
      const s = run.state();
      if (s.phase !== 'saving') break;
      const event = await sharedSave(upload, stamped(s, getShownErase()), run.held, seed.person, () => {});
      run.send(event);
      if (event.type === 'saved') outcome = event.outcome;
      else if (!seed.failFirst) break;
    }
  }
  await flushRoadmapStore().catch(() => {});
  return {
    record: await snapshot(recordFileSync()!, cloud), events: [...probes.tracked], sentry: probes.sentryCalls() - sentry0, done: outcome !== null,
    counts: outcome ? { values: outcome.values, documents: outcome.documents, skipped: (outcome.skippedValues ?? 0) + (outcome.skippedLabValues ?? 0), refused: outcome.refused?.length ?? 0 } : null,
  };
}

export type Snapshot = Awaited<ReturnType<typeof snapshot>>;
const STAMPS = new Set(['createdAt', 'addedAt', 'updatedAt', 'lamport', 'deviceId', 'lastDeviceId']);
export async function snapshot(written: RoadmapFile, cloud: MemoryCloud | null) {
  const form = (at: string) => (/^\d{4}-\d{2}-\d{2}$/.test(at) ? 'day' : /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/.test(at) ? 'iso-midnight' : `other ${at}`);
  // A bare day and ISO midnight name one slot. Preserve the upload's forms separately.
  const dayForms = [...new Set([...written.measurements, ...written.labValues].filter((r) => r.source.startsWith('lab_import')).map((r) => form(r.recordedAt)))].sort();
  const file: RoadmapFile = JSON.parse(JSON.stringify(written).replace(/"recordedAt":"(\d{4}-\d{2}-\d{2})T00:00:00\.000Z"/g, '"recordedAt":"$1"'));
  const name = new Map<string, string>();
  for (const m of file.measurements) name.set(m.id, `${m.metricType}|${m.recordedAt}|${m.value}|${m.status}`);
  for (const l of file.labValues) name.set(l.id, `${l.metricName}|${l.recordedAt}|${l.value}|${l.unit}|${l.status}`);
  const table = (rows: object[]) => rows.map((row) => JSON.stringify(row, (key, v) => {
    if (STAMPS.has(key)) return undefined;
    if ((key === 'id' || key === 'correctsId') && typeof v === 'string') return name.get(v) ?? `another ${key}`;
    if (key === 'rows' && Array.isArray(v)) return v.map((id: string) => name.get(id) ?? 'unknown row').sort();
    return v;
  })).sort();
  const originals = await Promise.all(file.documents.filter((d) => d.fileRef).map(async (d) => {
    const blob = cloud?.docs.get(d.fileRef);
    return `${d.fileRef}: ${blob ? `${blob.type || '(no type)'} ${await blob.text()}` : 'missing'}`;
  }));
  return {
    measurements: table(file.measurements),
    labValues: table(file.labValues),
    documents: table(file.documents),
    originals: originals.sort(),
    screenings: Object.fromEntries(Object.entries(file.screenings).filter(([k, v]) => /LastDate$/.test(k) && v)),
    dayForms,
  };
}

type Import = Awaited<ReturnType<typeof labImport>>;
const core = (metric: string, v: number, more: object = {}) => ({ metric, valueSI: v, displayValue: v, displayUnit: metric.endsWith('_bp') ? 'mmHg' : 'mmol/L', displaySystem: 'si', confidence: 'high', ...more });
const lab = (reportDate: string | null, values: unknown[], additionalValues: unknown[] = [], more: object = {}) =>
  ({ result: { classification: 'lab_report', document: null, reportDate, values, additionalValues, ...more } }) as unknown as Import;
const letter = (title: string, documentDate: string, metadata: Record<string, unknown> = {}) => ({ result: {
  classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [],
  document: { classification: 'clinic_letter', title, documentDate, contentMarkdown: 'Synthetic letter text', metadata },
} }) as unknown as Import;
export const READS: Record<string, Import> = {
  labA: lab('2025-09-02', [core('ldl', 2.8), core('hdl', 1.4), core('systolic_bp', 120), core('diastolic_bp', 80)], [{ name: 'Ferritin', value: 90, unit: 'µg/L', referenceLow: 30, referenceHigh: 300 }]),
  labB: lab('2025-10-02', [core('ldl', 2.6)], [{ name: 'Ferritin', value: 70, unit: 'µg/L' }]),
  labPrevUndated: lab('2025-09-02', [core('ldl', 2.8), core('ldl', 3.3, { recordedAt: UNDATED_PREVIOUS })]),
  labPrev: lab('2025-09-02', [core('ldl', 2.8), core('ldl', 3.3, { recordedAt: '2025-03-01' })], [{ name: 'Ferritin', value: 85, unit: 'µg/L', recordedAt: '2025-03-01' }]),
  labUndated: lab(null, [core('ldl', 3.1)], [{ name: 'Ferritin', value: 60, unit: 'µg/L' }]),
  labRefused: lab('2025-09-02', [core('hdl', 1.4)], [{ name: 'Ferritin', value: 90, unit: 'mmol/L' }], { refusedValues: [{ metric: 'creatinine', value: 80, unit: 'mg/g', reason: 'This is a urine test.' }] }),
  labBP: lab('2025-09-02', [core('systolic_bp', 120), core('diastolic_bp', 80)], [{ name: 'Ferritin', value: 90, unit: 'µg/L' }]),
  labConflict: lab('2025-09-02', [core('ldl', 3.5), core('hdl', 1.4)]),
  labOutOfRange: lab('2025-09-02', [core('ldl', 95), core('hdl', 1.4)]),
  letterA: letter('Synthetic letter A', '2025-08-01'),
  letterC1: letter('Synthetic colonoscopy one', '2025-05-10', { screeningType: 'colorectal' }),
  letterC2: letter('Synthetic colonoscopy two', '2025-06-12', { screeningType: 'colorectal' }),
  letterOther: letter('Synthetic other check', '2025-04-04', { screeningType: 'thyroid' }),
};

export const parityBundle = () => ({
  extractFromPdf: async (f: File) => ({ pages: [{ type: 'text', content: await f.text() }], truncated: false }),
  isPdf: (f: File) => f.name.endsWith('.pdf'), isZip: (f: File) => f.name.endsWith('.zip'), isImage: () => false,
  resizeImage: async () => 'base64', docxToText: async () => ({ text: '', truncated: false }),
  uploadSave, uploadReview, loadPdfReader: async () => {}, loadZipReader: async () => {},
  getZipEntries: async (zip: File) => (await zip.text()).slice('read:'.length).split(',').map((read, i) => ({
    name: `member-${i}-${read}.pdf`, bytes: 12, entry: { async: async () => new Blob([`read:${read}`]) },
  })),
}) as unknown as HealthUploadAPI;

export const readFor = (pages: unknown) => READS[((pages as Array<{ content: string }>)[0].content).slice('read:'.length)];
