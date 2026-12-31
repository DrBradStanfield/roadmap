import { stableStringify, type FileMeasurement, type FileMedicationRecord, type FileDocument, type RecommendationSnapshot } from './roadmap-file';
import { healthStoreName, type MeasurementStatus } from './validation';
import { v2FormOf } from './core-rows';
import { baseIdOf } from './merge-fields';
import { cmpStr, dayOf, latestStamp } from './record-time';
import { isBpCrisis } from './units';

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

export const isActive = (row: { status?: string }) => row.status === undefined || row.status === 'active';

// A phone or watch wrote these with no person choosing the number. Lab rows have no `metricType`.
export function isImported(row: object): boolean {
  const { metricType, source } = row as { metricType?: unknown; source?: unknown };
  return metricType !== undefined && healthStoreName(source) !== undefined;
}

const pairOf = (row: FileMeasurement) => [row.source, row.createdAt, row.recordedAt].join();

export function pressureKey(source: string, recordedAt: string, top: number, bottom: number) {
  return [source, Math.floor(Date.parse(recordedAt) / 60_000), top, bottom].join();
}

function pressurePairs(halves: readonly FileMeasurement[], visit: (top: FileMeasurement, bottom: FileMeasurement) => void) {
  const bottoms = new Map(halves.filter(row => row.metricType === 'diastolic_bp').map(row => [pairOf(row), row]));
  for (const top of halves) {
    if (top.metricType !== 'systolic_bp') continue;
    const bottom = bottoms.get(pairOf(top));
    if (bottom) visit(top, bottom);
  }
}

const eitherStore = (row: FileMeasurement) => row.source === 'apple_health' || row.source === 'health_connect';

export function inactivePressureCopies(rows: readonly FileMeasurement[], copies = new Set<string>()) {
  pressurePairs(rows.filter(row => eitherStore(row) && !isActive(row)), (top, bottom) => {
    const other = top.source === 'apple_health' ? 'health_connect' : 'apple_health';
    copies.add(pressureKey(other, top.recordedAt, top.value, bottom.value));
  });
  return copies;
}

export function incomingMeasurements(incoming: FileMeasurement[], held: FileMeasurement[]): FileMeasurement[] {
  const copies = inactivePressureCopies(held);
  if (!copies.size) return incoming;
  // An active winner already here can have its own merge loser in history.
  const present = new Set(held.map(row => row.id));
  const skip = new Set<FileMeasurement>();
  pressurePairs(incoming.filter(row => eitherStore(row) && isActive(row)), (top, bottom) => {
    if (present.has(top.id) || present.has(bottom.id)) return;
    if (copies.has(pressureKey(top.source, top.recordedAt, top.value, bottom.value))) {
      skip.add(top);
      skip.add(bottom);
    }
  });
  return incoming.map(row => skip.has(row) ? { ...row, status: 'entered-in-error' } : row);
}

// Both halves of an imported pair in the crisis range. One import gives them one stamp and one time.
// Not one that a person corrected: told by the link, and for another phone's copy by the store's id.
function crisisHalves(rows: readonly FileMeasurement[]): Set<string> {
  const byPerson = new Set(rows.filter((row) => !isImported(row)).map((row) => row.correctsId));
  const reading = (row: FileMeasurement) => JSON.stringify([row.source, row.externalId ?? row.id]);
  const corrected = new Set(rows.filter((row) => byPerson.has(row.id)).map(reading));
  const halves = rows.filter((row) => isActive(row) && isImported(row) && !corrected.has(reading(row)));
  const crisis = new Set<string>();
  pressurePairs(halves, (top, bottom) => {
    if (isBpCrisis(top.value, bottom.value)) crisis.add(top.id).add(bottom.id);
  });
  return crisis;
}

// The order of a day's values: an imported blood pressure in the crisis range, then what a person,
// a letter or a report gave, then any other imported reading.
export function dayValueRank(rows: readonly FileMeasurement[]): (row: { id: string }) => number {
  const crisis = crisisHalves(rows);
  return (row) => (crisis.has(row.id) ? 2 : isImported(row) ? 0 : 1);
}

// Blood pressure reads and writes must agree with merge on the active row in each slot.
// `rows` is the record's rows, read only when a slot holds two active ones.
export function slotKeeps(rows: readonly FileMeasurement[]) {
  let rankOf: ((row: { id: string }) => number) | undefined;
  return <R extends { id: string; createdAt?: string | null }>(held: R | undefined, row: R): R => {
    if (!held) return row;
    rankOf ??= dayValueRank(rows);
    const order = rankOf(row) - rankOf(held);
    return order > 0 || (!order && rowIsNewer({ id: row.id, createdAt: row.createdAt ?? '' }, { id: held.id, createdAt: held.createdAt ?? '' })) ? row : held;
  };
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

// `ranksOf` puts some rows of a slot above others, whatever the clocks say.
export function mergeSlotted<T extends SlottableRow>(
  local: T[],
  remote: T[],
  metricKeyOf: (row: T) => string,
  ranksOf: (rows: T[]) => (row: T) => number = () => () => 0,
): T[] {
  const all = unionSlotRows([...remote, ...local]);
  const rank = ranksOf(all);
  const bySlot = new Map<string, T[]>();
  for (const row of all) {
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
      const beats = (a: T, b: T) => (rank(a) === rank(b) ? rowIsNewer(a, b) : rank(a) > rank(b));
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
