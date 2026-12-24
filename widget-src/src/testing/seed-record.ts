import { buildDocumentRef } from '@roadmap/health-core/document-path';
import { latestDayOnEarth } from '@roadmap/health-core/merge';
import { documentRow, type DocumentFields } from '@roadmap/health-core/document-rows';
import type { Comparator } from '@roadmap/health-core/lab-limits';
import { bulkAppendValues, type BulkRow } from '@roadmap/health-core/record-edits-bulk';
import type { RecordHost } from '@roadmap/health-core/record-host';
import type { RecordSession } from '@roadmap/health-core/record-session';
import type { FileDocument, FileLabValue, FileMeasurement } from '@roadmap/health-core/roadmap-file';
import type { MeasurementSource } from '@roadmap/health-core/validation';
import { sha256Blob } from '../lib/archive-payloads';
import { RoadmapStore } from '../storage/roadmap-store';

interface SeedLab {
  metricName: string; value: number; unit: string; recordedAt: string;
  referenceLow?: number | null; referenceHigh?: number | null; source?: string; comparator?: Comparator;
}
type SeedDocument = Omit<DocumentFields, 'contentMd' | 'metadata'> & { contentMd?: string; metadata?: Record<string, unknown>; file?: Blob; contentHash?: string };

// Tests only. Fixtures edit the working copy directly, bypassing the usual writers.
const inside = (store: RoadmapStore) => store as unknown as { session: RecordSession; host: RecordHost };

function write(store: RoadmapStore, change: Parameters<RecordSession['edit']>[0]): void {
  const { session } = inside(store);
  if (!session.edit(change, session.eraseIdentity)) throw new Error('seed refused: the store is erasing');
}

// An occupied slot writes no row. Days no one has reached use stand-in dates starting in 2000.
// Restoring the original dates skips the check against the real slot.
function seedRows(store: RoadmapStore, rows: BulkRow[]): Array<FileLabValue | FileMeasurement> {
  const now = new Date().toISOString();
  const ahead = (r: BulkRow) => r.recordedAt.slice(0, 10) > latestDayOnEarth(now);
  const stand = (i: number) => new Date(Date.UTC(2000, 0, 1 + i)).toISOString();
  const result = bulkAppendValues(store.file, rows.map((r, i) => (ahead(r) ? { ...r, recordedAt: stand(i) } : r)), now);
  const dayOf = new Map(rows.flatMap((r, i) => (ahead(r) ? [[stand(i), r.recordedAt] as const] : [])));
  const back = <T extends { recordedAt: string }>(row: T): T => ({ ...row, recordedAt: dayOf.get(row.recordedAt) ?? row.recordedAt });
  const ids = new Set(result.saved.map((r) => r.id));
  const file = { ...result.file, measurements: result.file.measurements.map((r) => (ids.has(r.id) ? back(r) : r)), labValues: result.file.labValues.map((r) => (ids.has(r.id) ? back(r) : r)) };
  write(store, () => file);
  return result.saved.map(back);
}

export function seedLabValues(store: RoadmapStore, values: SeedLab[]): FileLabValue[] {
  return seedRows(store, values.map((v) => ({ kind: 'lab' as const, ...v, source: (v.source as MeasurementSource) ?? 'lab_import' }))) as FileLabValue[];
}

function seedMeasurements(store: RoadmapStore, values: Array<{ metricType: string; value: number; recordedAt: string }>): FileMeasurement[] {
  return seedRows(store, values.map((v) => ({ kind: 'measurement' as const, ...v, source: 'manual' as const }))) as FileMeasurement[];
}

export async function seedDocuments(store: RoadmapStore, documents: SeedDocument[]): Promise<FileDocument[]> {
  const { host } = inside(store);
  const rows: FileDocument[] = [];
  const refs = new Set(store.file.documents.map((d) => d.fileRef).filter(Boolean));
  for (const { file, contentHash, ...d } of documents) {
    const row = documentRow({ contentMd: '', metadata: {}, ...d }, {
      id: crypto.randomUUID(), contentHash: contentHash ?? (file ? await sha256Blob(file) : ''), mimeType: file?.type ?? '', addedAt: new Date().toISOString(),
    });
    if (file) {
      const ref = buildDocumentRef({ type: row.type, title: row.title, date: row.date, sourceFileName: d.sourceFileName, contentHash: row.contentHash, existingRefs: refs });
      refs.add(ref);
      await host.store.writeDocument(ref, file);
      row.fileRef = ref;
    }
    rows.push(row);
  }
  write(store, (file) => void file.documents.push(...rows));
  return rows;
}

// Open-record fixtures target the last store created.
let opened: RoadmapStore | null = null;
const create = RoadmapStore.create.bind(RoadmapStore);
RoadmapStore.create = async (...args: Parameters<typeof RoadmapStore.create>) => (opened = await create(...args));
const open = () => { if (!opened) throw new Error('no record open'); return opened; };

export const seedOpenLabValues = (values: SeedLab[]) => seedLabValues(open(), values);
export const seedOpenDocuments = (documents: SeedDocument[]) => seedDocuments(open(), documents);
export const seedOpenMeasurements = (values: Parameters<typeof seedMeasurements>[1]) => seedMeasurements(open(), values);
