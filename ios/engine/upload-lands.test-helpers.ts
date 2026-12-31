// US-13 AC32. One invented upload, driven from the review as first drawn, through Save, to My health, on each client's own path.
import { expect } from 'vitest';
import type { UnifiedExtractionResult } from '../../packages/health-core/src/lab-extraction';
import { DOCUMENT_TYPE_LABELS } from '../../packages/health-core/src/document-path';
import { documentShelf } from '../../packages/health-core/src/record-documents';
import { buildRecordScreen, type RecordScreen } from '../../packages/health-core/src/record-screen';
import { createEmptyFile, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { setScreening } from '../../packages/health-core/src/state-edits';
import { NO_CHOICES, type DocumentFix } from '../../packages/health-core/src/upload-choices';
import type { UploadState } from '../../packages/health-core/src/upload-flow';
import type { FitLine, ListPage } from '../../packages/health-core/src/upload-list-page';
import type { UploadView } from '../../packages/health-core/src/upload-view';
import { reviewedWrites, uploadReview } from '../../packages/health-core/src/upload-review';
import { uploadSave } from '../../packages/health-core/src/upload-save';
import { screeningRowSummary } from '../../packages/health-core/src/screening-row';
import { longDate } from '../../packages/health-core/src/upload-text';
import { cellUnitFor } from '../../packages/health-core/src/record-display-units';
import type { MetricType } from '../../packages/health-core/src/units';
import { recordRows } from '../../widget-src/src/components/MyDataRows';
import { subjectKey } from '../../widget-src/src/lib/my-data-rows';
import { uploadScreens } from '../../widget-src/src/lib/upload-screens';
import { FakeDropbox, NOW, phone, type Engine } from './cloud.test-helpers';
import type { ShownDocument } from './documents';
import { screenJson } from './entry';
import { uploadSaveJson, uploadStepJson, uploadViewJson } from './upload-doors.test-helpers';

export type Client = 'web' | 'phone';
export const CLIENTS: readonly Client[] = ['web', 'phone'];
export const DAY = '2026-10-02';
type Sex = 'male' | 'female';

/** A person of 60, in the ages of every screening rule. */
export const personRecord = (sex: Sex, screenings: Record<string, string> = {}): RoadmapFile => Object.entries(screenings).reduce(
  (file, [key, value]) => setScreening(file, key, value, '2026-01-02T00:00:00.000Z'),
  { ...createEmptyFile({ deviceId: 'phone', now: '2026-01-01T00:00:00.000Z' }), profile: { sex, birthYear: 1966, birthMonth: 1, heightCm: 170 } } as RoadmapFile);

const base = { classification: 'lab_report', reportDate: DAY, values: [], additionalValues: [], unrecognized: [], document: null };
export const report = (more: object) => ({ ...base, ...more }) as unknown as UnifiedExtractionResult;
export const letter = (classification: string, metadata: Record<string, unknown> = {}) => report({
  classification, reportDate: null, document: { classification, title: `Invented ${classification}`, documentDate: DAY, contentMarkdown: 'Invented text.', metadata },
});

const opened = (platform: Client, extraction: UnifiedExtractionResult): UploadState => ({
  phase: 'open', platform, run: 1, started: NOW, firstRead: NOW,
  files: [{ id: 'f', name: 'invented.pdf', bytes: 4, hash: 'abcdef0123456789', pages: { count: 1, truncated: false }, status: { s: 'read', extraction, choices: NO_CHOICES } }],
});

export interface DrawnRow { topic: string; key: string; text: string; day: string | null }
export interface Review { view: UploadView; fits: FitLine[]; letters: Array<Pick<ListPage['letters'][number], 'fileId' | 'screening' | 'line'>> }
export interface Landed {
  /** The review as first drawn. */
  review: Review;
  record: RoadmapFile;
  /** The originals the cloud holds, by path. */
  originals: string[];
  /** The rows My health draws, each under its topic. A derived row carries the row it opens. */
  rows: DrawnRow[];
  shelf: { scans: Array<{ title: string; label?: string }>; others: Array<{ title: string; label?: string }> };
  /** What a screening's row on My health says of the record. Null is a row with no answer. */
  screening: (id: string) => string | null | undefined;
}

/** `answer` is what the person fixes on the review before Save. */
export async function land(client: Client, record: RoadmapFile, extraction: UnifiedExtractionResult, answer?: DocumentFix): Promise<Landed> {
  return client === 'web' ? landWeb(record, extraction, answer) : landPhone(record, extraction, answer);
}

async function landWeb(record: RoadmapFile, extraction: UnifiedExtractionResult, answer?: DocumentFix): Promise<Landed> {
  const person = { age: 60, sex: record.profile.sex };
  const unitOf = (m: MetricType) => cellUnitFor(record, m);
  const see = (s: UploadState) => {
    const { view, page } = uploadScreens({ uploadReview }, s, record, NOW, true, unitOf, person);
    return { view, fits: page.fits ?? [], letters: page.letters };
  };
  let open = opened('web', extraction) as Extract<UploadState, { phase: 'open' }>;
  const review = see(open);
  if (answer) open = { ...open, files: open.files.map((f) => ({ ...f, status: { s: 'read', extraction, choices: { ...NO_CHOICES, document: answer } } })) };
  const originals: string[] = [];
  const saved = await uploadSave({ ...open, phase: 'saving', attempt: 1, reviewed: reviewedWrites(uploadReview(open, record, NOW)),
    reviewedFits: see(open).fits.filter((f) => f.ready).map((f) => f.fileId) }, record, NOW, true, {
    holds: () => true, original: () => 'bytes', mimeType: () => 'application/pdf', stopped: () => false, write: async (ref) => { originals.push(ref); },
  }, person);
  if (!saved.ok) throw new Error(saved.message);
  const file = saved.commit(record).file;
  const screen = buildRecordScreen(file, NOW, {}, { idOf: subjectKey, documentShelf: (f) => documentShelf(f, (d) => ({ title: d.title, label: DOCUMENT_TYPE_LABELS[d.documentType] })) });
  const rows: DrawnRow[] = Object.entries(recordRows(screen, { whtr: [] }, false)).flatMap(([topic, list]) =>
    list.map((r) => ({ topic, key: subjectKey(r.subject), text: `${r.latest} ${r.unit}`, day: r.day })));
  // The web asks a PSA inside its screening question once the person screens.
  const { psa } = screen.myData;
  if (groupOf(screen, 'prostate')?.fields.some((f) => f.kind === 'measurement' && f.metric === 'psa')) rows.push({ topic: 'screening', key: 'psa', text: `${psa.latest?.value} ${psa.unit}`, day: psa.latest?.day ?? null });
  return { review, record: file, originals, rows, shelf: screen.myData.documents, screening: (id) => {
    const group = groupOf(screen, id);
    if (!group) return undefined;
    const summary = screeningRowSummary(group, screen.myData.screeningHistory[id as 'colorectal'] ?? [], group.fields);
    return summary && (summary.kind === 'test' ? summary.parts.map((p) => (p === summary.month ? longDate(p) : p)).join(' · ') : summary.value);
  } };
}

const groupOf = (screen: RecordScreen<unknown>, id: string) => screen.myData.screenings.flatMap((s) => s.groups).find((g) => g.id === id);

async function landPhone(record: RoadmapFile, extraction: UnifiedExtractionResult, answer?: DocumentFix): Promise<Landed> {
  const dropbox = new FakeDropbox();
  dropbox.put(record);
  const { engine } = await phone(dropbox);
  const { erase } = JSON.parse(await engine.cloudOpen('dropbox', 'phone', false, false)) as { erase: string };
  const text = JSON.stringify(record);
  type Page = UploadView & { fits?: FitLine[]; letters?: FitLine[] };
  const see = (s: UploadState) => JSON.parse(uploadViewJson(JSON.stringify(s), text, NOW, true, 'phone', true, true)) as Page;
  const step = (s: UploadState, event: object) => {
    const answered = JSON.parse(uploadStepJson(JSON.stringify(s), JSON.stringify(event), text, 'phone', true, true)) as { state?: UploadState; reason?: string };
    if (!answered.state) throw new Error(answered.reason);
    return answered.state;
  };
  const ready = (list: FitLine[]) => list.filter((f) => f.ready).map((f) => f.fileId);
  let state = opened('phone', extraction);
  const first = see(state);
  if (answer) state = step(state, { type: 'chose', id: 'f', now: NOW, change: { document: answer } });
  const page = see(state);
  state = step(state, { type: 'saveStarted', reviewed: page.reviewed, ...(page.fits && { reviewedFits: ready(page.fits) }), ...(page.letters && { reviewedLetters: ready(page.letters) }) });
  const save = (engine as Engine & { uploadSaveJson: typeof uploadSaveJson }).uploadSaveJson;
  const saved = JSON.parse(await save(JSON.stringify(state), '', erase, NOW, 'phone', '{"f":"application/pdf"}', () => new ArrayBuffer(4), true, true)) as { ok: boolean; record: string };
  expect(saved.ok, JSON.stringify(saved)).toBe(true);
  type Screen = RecordScreen<{ scans: ShownDocument[]; others: ShownDocument[] }>;
  const screen = JSON.parse(screenJson(saved.record, NOW, 'phone', '{}', false, 'NZ', true)) as Screen;
  const data = screen.myData;
  const known = new Map([...data.vitals, ...data.bloodTests, data.psa, ...data.labTests].map((r) => [r.series ? `lab:${r.metric}` : r.metric, r]));
  const drawn = (topic: string, id: string): DrawnRow => {
    const row = known.get(id)!;
    return { topic, key: id === 'blood_pressure' ? 'bp' : id, text: `${row.latest?.value} ${row.unit}`, day: row.latest?.day ?? null };
  };
  const lines = screen.layout!.topics.flatMap((t) => t.groups.flatMap((g) => g.lines.map((line) => ({ topic: t.id, line }))));
  const rows = lines.flatMap(({ topic, line: l }) => {
    if (l.kind === 'row') return [drawn(topic, l.id)];
    if (l.kind === 'screening') return l.row ? [drawn(topic, l.row)] : [];
    return l.kind === 'derived' && l.id === 'egfr' ? [{ topic, key: l.opens, text: `${data.egfr!.value} ${data.egfr!.unit}`, day: data.egfr!.day }] : [];
  });
  const label = (d: ShownDocument) => ({ title: d.title, label: d.typeLabel });
  return {
    review: { view: first, fits: first.fits ?? [], letters: first.letters ?? [] }, record: JSON.parse(saved.record) as RoadmapFile, originals: [...dropbox.documents.keys()].map((p) => p.replace(/^\//, '')),
    rows, shelf: { scans: data.documents.scans.map(label), others: data.documents.others.map(label) },
    screening: (id) => lines.flatMap(({ line }) => (line.kind === 'screening' && line.id === id ? [line.summary] : []))[0],
  };
}
