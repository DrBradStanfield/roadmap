import { stableStringify, type FileMedicationRecord, type FileDocument, type RecommendationSnapshot } from './roadmap-file';
import type { MeasurementStatus } from './validation';
import { v2FormOf } from './core-rows';
import { cmpStr, dayOf, latestStamp } from './record-time';

/** A row that participates in append-only slot resolution. */
interface SlottableRow {
  id: string;
  recordedAt: string;
  createdAt: string;
  status: MeasurementStatus;
}

/**
 * Recency comparison for an append-only row WITHIN a slot: newer = later
 * createdAt, tie-broken by larger id (deterministic + symmetric).
 * Returns true if `a` is newer than `b`.
 */
export function rowIsNewer(a: Pick<SlottableRow, 'id' | 'createdAt'>, b: Pick<SlottableRow, 'id' | 'createdAt'>): boolean {
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt;
  return a.id > b.id;
}

/** Of a slot's active row so far and the next, the one merge keeps (`rowIsNewer`, a missing createdAt
 *  read as ''): every writer's slot pick. For blood pressure it is the row the plan and the rows read too
 *  (`activeBySlot`, US-07 AC30); other metrics' plan reads `latestActivePerMetric`. */
export function slotKeeps<R extends { id: string; createdAt?: string | null }>(held: R | undefined, row: R): R {
  return !held || rowIsNewer({ id: row.id, createdAt: row.createdAt ?? '' }, { id: held.id, createdAt: held.createdAt ?? '' }) ? row : held;
}

/**
 * Content signature of an append-only row, EXCLUDING `id` (the field a second
 * writer may have reused) and any MONOTONIC field merged separately (`status`
 * on a measurement, `deleted` on a document). Same signature = the same fact.
 * A blood test moved out of `measurements` is signed in its old form, so a
 * `#dup-` id and its base-id winner do not change with the move (US-66 AC2).
 */
function contentOf(row: object, omit: readonly string[]): string {
  const rest = { ...(v2FormOf(row) as Record<string, unknown>) };
  delete rest.id;
  for (const key of omit) delete rest[key];
  return stableStringify(rest);
}

/** 32-bit FNV-1a as hex — a short, stable tag for a quarantined row's id. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * The id a row was written under, before any quarantine suffix. Grouping on it
 * makes the whole assignment a pure function of the (id, content) pairs in the
 * inputs — a third device's divergent copy re-runs it over all the contents
 * instead of layering a second suffix on the first result. Generated ids are
 * UUIDs, so `#dup-` can only appear on a row the quarantine produced. ALL
 * trailing suffixes go: a writer that layers a second one on a quarantined id
 * belongs in the original id's group, and since no base can then end in
 * `#dup-<8 hex>`, an assigned id can never collide with another group's.
 *
 * Only that suffix: migrate.ts's `#si` conversion id (US-21 phase 3) must
 * survive here, or a converted row would merge into its own parent's group.
 */
export function baseIdOf(id: string): string {
  return id.replace(/(?:#dup-[0-9a-f]{8})+$/, '');
}

/**
 * Union append-only rows by id, keeping every distinct CONTENT. The one place
 * row immutability is enforced — every append-only array goes through it.
 *
 * Same id + same content is one row seen twice: keep one, folding in the
 * monotonic fields `omit` left out of the signature (`absorb`). Same id +
 * different content means a second writer reused an id (see the header) —
 * keeping the first-seen copy would edit an immutable clinical row in place AND
 * make the merge asymmetric, so both rows survive: the deterministic winner
 * (smallest content signature) keeps the base id, every other is quarantined
 * under `<id>#dup-<hash-of-content>`. The assignment is a pure function of the
 * (id, content) pairs on both sides — quarantined rows regroup under their base
 * id — so it survives re-merging and any order of devices: every device that
 * has seen the same writes lands on the same rows.
 *
 * The winner is the SMALLEST signature, which means a divergent row can capture
 * the base id (and any `correctsId` chain pointing at it) from the row that was
 * written under it first. Both contents are preserved and the choice is
 * deterministic; there is no trustworthy tiebreaker, since `createdAt` is
 * exactly what a sloppy second writer forges.
 */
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
    if (seen) absorb(seen.row, row);
    else distinct.set(key, { row: { ...row }, base, content });
  }

  // Sorted so that even a hash collision between two contents in one base group
  // resolves the same way whichever side merged first.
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

/**
 * unionRows for slot rows: `status` is monotonic (active → entered-in-error).
 * On corrupt input a slot can converge with ZERO active rows — every copy
 * arrived already flipped, and nothing here un-flips a monotonic status. The
 * values are still in the file; only the "current value" reads skip them.
 */
export function unionSlotRows<T extends Pick<SlottableRow, 'id' | 'status'>>(rows: T[]): T[] {
  return unionRows(rows, ['status'], (target, source) => {
    if (source.status === 'entered-in-error') target.status = 'entered-in-error';
  });
}

/**
 * Merge two lists of append-only rows that obey the one-active-per-slot
 * invariant. Slot = (metricKey, day-of-recordedAt). `metricKeyOf` reads the
 * row (`metricType` for measurements, `labRowSlot` for lab values). A row
 * `yields` is active only when no other active row holds its slot: a fold
 * into a core value loses to a real one, whatever the clocks say (US-66 AC5).
 */
export function mergeSlotted<T extends SlottableRow>(
  local: T[],
  remote: T[],
  metricKeyOf: (row: T) => string,
  yields: (row: T) => boolean = () => false,
): T[] {
  // 1. Union by id + content. 2. Group by slot.
  const bySlot = new Map<string, T[]>();
  for (const row of unionSlotRows([...remote, ...local])) {
    const slot = `${metricKeyOf(row)}@${dayOf(row.recordedAt)}`;
    const arr = bySlot.get(slot);
    if (arr) arr.push(row);
    else bySlot.set(slot, [row]);
  }

  // 3. Within each slot, keep exactly one `active` (the newest). Any other
  //    still-active rows (same-day double entry, or a correction race) are
  //    demoted to 'entered-in-error' — preserved in history, never deleted.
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

/**
 * Screening test rows: the slot rule of `mergeSlotted`, slotted by
 * (screening, method, date) instead of (metric, day). Same union, same
 * monotonic status, same newest-createdAt winner.
 */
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

/**
 * Union two append-only change logs (medication/supplement history). Same
 * immutability rule as the slot rows, minus the slots: a history log has no
 * one-active-per-day contest to resolve, so a quarantined row is simply kept.
 */
export function unionLog<T extends { id: string }>(local: T[], remote: T[]): T[] {
  return unionRows([...remote, ...local]).sort((a, b) => cmpStr(a.id, b.id));
}

// Two phones can see one version at different times and know different
// predecessors. Neither observation changes the provider's content (US-78).
export function mergeMedicationRecords(local: FileMedicationRecord[], remote: FileMedicationRecord[]): FileMedicationRecord[] {
  return unionRows([...remote, ...local], ['status', 'createdAt', 'correctsId'], (target, source) => {
    if (source.status === 'entered-in-error') target.status = source.status;
    // The LATER import time is kept: the erase gate asks "was this imported after the erase?", and "any copy was"
    // gives one answer whatever order three copies meet in; the earlier time does not.
    target.createdAt = latestStamp(target.createdAt, source.createdAt);
    const link = source.correctsId;
    if (link != null && (target.correctsId == null || link < target.correctsId)) target.correctsId = link;
  }).sort((a, b) => cmpStr(a.id, b.id));
}

/**
 * Documents union: same immutability rule, plus the `deleted` tombstone, which
 * is MONOTONIC — if either side has deleted a row, the merged row is deleted
 * (mirrors the measurements' active→entered-in-error flip; without this, a
 * delete would resurrect from any copy that hadn't seen it). `deleted` is
 * therefore excluded from the content signature: a deleted and an undeleted
 * copy of one document are one row, not two.
 */
export function mergeDocuments(local: FileDocument[], remote: FileDocument[]): FileDocument[] {
  return unionRows([...remote, ...local], ['deleted'], (target, source) => {
    if (source.deleted) target.deleted = true;
  }).sort((a, b) => cmpStr(a.id, b.id));
}

/** Dedup recommendation snapshots by date, within a side as across: on a
 *  collision keep the richer one (US-10 AC15). */
export function mergeSnapshots(
  local: RecommendationSnapshot[],
  remote: RecommendationSnapshot[],
): RecommendationSnapshot[] {
  const map = new Map<string, RecommendationSnapshot>();
  for (const snap of [...remote, ...local]) {
    const existing = map.get(snap.date);
    if (!existing) {
      map.set(snap.date, snap);
      continue;
    }
    const richer =
      snap.suggestions.length > existing.suggestions.length ||
      (snap.suggestions.length === existing.suggestions.length &&
        stableStringify(snap) > stableStringify(existing));
    if (richer) map.set(snap.date, snap);
  }
  return [...map.values()].sort((a, b) => cmpStr(a.date, b.date));
}
