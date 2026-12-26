import { stableStringify, type FileMedicationRecord, type FileDocument, type RecommendationSnapshot } from './roadmap-file';
import type { MeasurementStatus } from './validation';
import { v2FormOf } from './core-rows';
import { cmpStr, dayOf, latestStamp } from './record-time';

interface SlottableRow {
  id: string;
  recordedAt: string;
  createdAt: string;
  status: MeasurementStatus;
}

export function rowIsNewer(a: Pick<SlottableRow, 'id' | 'createdAt'>, b: Pick<SlottableRow, 'id' | 'createdAt'>): boolean {
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt;
  return a.id > b.id;
}

// Blood pressure reads and writes must agree with merge on the active row in each slot.
export function slotKeeps<R extends { id: string; createdAt?: string | null }>(held: R | undefined, row: R): R {
  return !held || rowIsNewer({ id: row.id, createdAt: row.createdAt ?? '' }, { id: held.id, createdAt: held.createdAt ?? '' }) ? row : held;
}

// Use the old form so moving a blood test cannot change its #dup- id or base-id winner.
function contentOf(row: object, omit: readonly string[]): string {
  const rest = { ...(v2FormOf(row) as Record<string, unknown>) };
  delete rest.id;
  for (const key of omit) delete rest[key];
  return stableStringify(rest);
}

// Quarantined ids depend on a stable 32-bit FNV-1a tag.
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

// Strip all trailing quarantine suffixes so repeated merges regroup under the original id.
// #si conversion ids must survive here, or a converted row merges into its parent's group.
export function baseIdOf(id: string): string {
  return id.replace(/(?:#dup-[0-9a-f]{8})+$/, '');
}

// A second writer can forge createdAt. The smallest signature takes the base id
// and any correctsId chain pointing at it, even from the original row.
function unionRows<T extends { id: string }>(
  rows: T[],
  omit: readonly string[] = [],
  absorb: (target: T, source: T) => void = () => {},
): T[] {
  const distinct = new Map<string, { row: T; base: string; content: string }>();
  const winnerByBase = new Map<string, string>();
  for (const row of rows) {
    const base = baseIdOf(row.id);
    const content = contentOf(row, omit);
    const winner = winnerByBase.get(base);
    if (winner === undefined || content < winner) winnerByBase.set(base, content);
    const key = `${base}\u0000${content}`;
    const seen = distinct.get(key);
    // absorb must reconcile every field in omit.
    if (seen) absorb(seen.row, row);
    else distinct.set(key, { row: { ...row }, base, content });
  }

  // A hash collision can lose distinct content. Sorting keeps the choice symmetric.
  const groups = [...distinct.values()].sort(
    (a, b) => cmpStr(a.base, b.base) || cmpStr(a.content, b.content),
  );
  const out = new Map<string, T>();
  for (const { row, base, content } of groups) {
    const id = content === winnerByBase.get(base) ? base : `${base}#dup-${shortHash(content)}`;
    const seen = out.get(id);
    if (seen) absorb(seen, row);
    else {
      row.id = id;
      out.set(id, row);
    }
  }
  return [...out.values()];
}

// Never reverse entered-in-error. A slot can have no active rows even with values in history.
export function unionSlotRows<T extends Pick<SlottableRow, 'id' | 'status'>>(rows: T[]): T[] {
  return unionRows(rows, ['status'], (target, source) => {
    if (source.status === 'entered-in-error') target.status = 'entered-in-error';
  });
}

// A folded core value must yield to a real active value in its slot, whatever the clocks say.
export function mergeSlotted<T extends SlottableRow>(
  local: T[],
  remote: T[],
  metricKeyOf: (row: T) => string,
  yields: (row: T) => boolean = () => false,
): T[] {
  const bySlot = new Map<string, T[]>();
  for (const row of unionSlotRows([...remote, ...local])) {
    const slot = `${metricKeyOf(row)}@${dayOf(row.recordedAt)}`;
    const arr = bySlot.get(slot);
    if (arr) arr.push(row);
    else bySlot.set(slot, [row]);
  }

  const out: T[] = [];
  for (const rows of bySlot.values()) {
    const actives = rows.filter((r) => r.status === 'active');
    if (actives.length > 1) {
      let winner = actives[0];
      const beats = (a: T, b: T) => (yields(a) === yields(b) ? rowIsNewer(a, b) : yields(b));
      for (const r of actives) if (beats(r, winner)) winner = r;
      for (const r of rows) {
        if (r.status === 'active' && r.id !== winner.id) r.status = 'entered-in-error';
      }
    }
    out.push(...rows);
  }

  out.sort((a, b) => cmpStr(a.id, b.id));
  return out;
}

export function mergeScreeningHistory<T extends Pick<SlottableRow, 'id' | 'createdAt' | 'status'> & { screening: string; method: string; date: string }>(
  local: T[],
  remote: T[],
): T[] {
  const bySlot = new Map<string, T[]>();
  for (const row of unionSlotRows([...remote, ...local])) {
    const slot = `${row.screening}\u0000${row.method}\u0000${row.date}`;
    const arr = bySlot.get(slot);
    if (arr) arr.push(row);
    else bySlot.set(slot, [row]);
  }
  for (const rows of bySlot.values()) {
    let winner: T | undefined;
    for (const r of rows) if (r.status === 'active' && (!winner || rowIsNewer(r, winner))) winner = r;
    for (const r of rows) if (r.status === 'active' && r !== winner) r.status = 'entered-in-error';
  }
  return [...bySlot.values()].flat().sort((a, b) => cmpStr(a.id, b.id));
}

export function unionLog<T extends { id: string }>(local: T[], remote: T[]): T[] {
  return unionRows([...remote, ...local]).sort((a, b) => cmpStr(a.id, b.id));
}

// Two phones can see one version at different times and know different
// predecessors. Neither observation changes the provider's content.
export function mergeMedicationRecords(local: FileMedicationRecord[], remote: FileMedicationRecord[]): FileMedicationRecord[] {
  return unionRows([...remote, ...local], ['status', 'createdAt', 'correctsId'], (target, source) => {
    if (source.status === 'entered-in-error') target.status = source.status;
    // No erase rule reads the import time. An erase that listed nothing drops
    // these rows from the lower epoch.
    target.createdAt = latestStamp(target.createdAt, source.createdAt);
    const link = source.correctsId;
    if (link != null && (target.correctsId == null || link < target.correctsId)) target.correctsId = link;
  }).sort((a, b) => cmpStr(a.id, b.id));
}

// Keep deleted out of the signature or a stale copy can resurrect a deleted document.
export function mergeDocuments(local: FileDocument[], remote: FileDocument[]): FileDocument[] {
  return unionRows([...remote, ...local], ['deleted'], (target, source) => {
    if (source.deleted) target.deleted = true;
  }).sort((a, b) => cmpStr(a.id, b.id));
}

// Unreadable snapshots stay in the file, so date and suggestions may be missing or of any type.
const snapshotKey = (snap: RecommendationSnapshot) => stableStringify([snap.date]);
const snapshotSize = (snap: RecommendationSnapshot) => (Array.isArray(snap.suggestions) ? snap.suggestions.length : -1);

export function mergeSnapshots(
  local: RecommendationSnapshot[],
  remote: RecommendationSnapshot[],
): RecommendationSnapshot[] {
  const map = new Map<string, RecommendationSnapshot>();
  for (const snap of [...remote, ...local]) {
    const key = snapshotKey(snap);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, snap);
      continue;
    }
    const more = snapshotSize(snap) - snapshotSize(existing);
    if (more > 0 || (more === 0 && stableStringify(snap) > stableStringify(existing))) map.set(key, snap);
  }
  return [...map.entries()].sort(([a], [b]) => cmpStr(a, b)).map(([, snap]) => snap);
}
