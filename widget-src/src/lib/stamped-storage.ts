/**
 * US-11 AC6, AC17, AC18. The browser's off-file entries (a matrix draft, a
 * stored original, an Lp(a) kept answer) are stored with the erase shown when
 * they were written: a draft or an original as `{ erase, value }`, a kept
 * answer as `{ id, erase }`. A clear for an erase removes only the entries
 * written under an earlier one. Each reader here takes that shape and the
 * plain one written before entries carried their erase.
 */
import { eraseLater, readErase } from '@roadmap/health-core/erase-identity';

/** The value of a stamped entry; any other entry as it is. */
export function entryValue(entry: unknown): unknown {
  return entry && typeof entry === 'object' && 'erase' in entry && 'value' in entry ? entry.value : entry;
}

/** A stored original's data URL: a plain one as it is, a stamped one's value; null when there is none. */
export function documentUrl(raw: string | null): string | null {
  if (raw === null || !raw.startsWith('{')) return raw;
  const value = entryValue(parse(raw));
  return typeof value === 'string' ? value : null;
}

/** A kept answer's row id: a plain id as it is, a stamped answer's id. */
export function answerId(entry: unknown): unknown {
  return entry && typeof entry === 'object' && 'id' in entry ? entry.id : entry;
}

function parse(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return null; }
}

const stamped = (entry: unknown): entry is { erase: unknown } => !!entry && typeof entry === 'object' && 'erase' in entry;

/** The erase an entry was written under; null for a plain entry, or a stamp that cannot be read. */
function entryErase(entry: unknown): string | null {
  return stamped(entry) && typeof entry.erase === 'string' && readErase(entry.erase) ? entry.erase : null;
}

/** A stored draft written under a later erase than `erase`: another tab's, which this page leaves alone. */
export function laterDraft(raw: string | null, erase: string): boolean {
  const written = raw === null ? null : entryErase(parse(raw));
  return written !== null && eraseLater(written, erase);
}

/** A stored draft's value, unless it was written under another erase than the one the page shows. */
export function draftShownUnder(raw: string | null, shown: string): unknown {
  const entry = raw === null ? null : parse(raw);
  return stamped(entry) && entry.erase !== shown ? null : entryValue(entry);
}

/** The erase the page shows, for the store layer, which cannot import the data layer (web-record-host.ts). */
let readShown = (): string => '';
export const shownErase = (): string => readShown();
/** roadmap-data names the erase its page shows. */
export function readShownEraseFrom(read: () => string): void { readShown = read; }

/** The key a browser kept, before entries carried their erase, for the erase they were last cleared for. Log-off removes it. */
export const CLEARED_ERASE_KEY = 'health_roadmap_cleared_erase';

/** The erase that key holds for `storeId`; null for none, another store's, or one that cannot be read. */
export function legacyErase(storeId: string): string | null {
  try {
    const kept = parse(localStorage.getItem(CLEARED_ERASE_KEY) ?? 'null');
    return kept && typeof kept === 'object' && 'lineage' in kept && kept.lineage === storeId ? entryErase(kept) : null;
  } catch {
    return null;
  }
}

export type EntryKind = 'draft' | 'document' | 'answers';

function answers(raw: string): Array<{ id: string; erase: string | null }> {
  const list = parse(raw);
  return (Array.isArray(list) ? list : []).flatMap((entry: unknown) => {
    const id = answerId(entry);
    return typeof id === 'string' ? [{ id, erase: entryErase(entry) }] : [];
  });
}

/** Stamp a plain entry with `erase` (US-11 AC6). A write the storage refuses leaves it plain and readable. */
export function adoptEntry(key: string, kind: EntryKind, erase: string): void {
  const raw = localStorage.getItem(key);
  if (raw === null) return;
  if (kind === 'answers') {
    const list = answers(raw);
    if (list.some((a) => a.erase === null)) localStorage.setItem(key, JSON.stringify(list.map((a) => ({ id: a.id, erase: a.erase ?? erase }))));
    return;
  }
  const entry = parse(raw);
  if (stamped(entry)) return;
  const value = kind === 'document' ? raw : entry;
  if (value !== null) localStorage.setItem(key, JSON.stringify({ erase, value }));
}

/**
 * Remove an entry written under an erase earlier than `erase`; with no erase
 * (log-off) remove it whatever it was written under. A plain entry counts as
 * written under `legacy`, or as the earliest when there is none. Answers
 * whether what it meant to remove reads back as gone.
 */
export function clearEntry(key: string, kind: EntryKind, erase: string | undefined, legacy: string | null): boolean {
  const raw = localStorage.getItem(key);
  if (raw === null) return true;
  const earlier = (written: string | null) => erase === undefined || eraseLater(erase, written ?? legacy ?? '');
  let next: string | null = null;
  if (kind === 'answers') {
    const list = answers(raw);
    const kept = list.filter((a) => !earlier(a.erase));
    if (kept.length > 0 && kept.length === list.length) return true;
    if (kept.length > 0) next = JSON.stringify(kept.map((a) => ({ id: a.id, erase: a.erase ?? legacy })));
  } else if (!earlier(entryErase(parse(raw)))) {
    return true;
  }
  if (next === null) localStorage.removeItem(key);
  else localStorage.setItem(key, next);
  return localStorage.getItem(key) === next;
}
