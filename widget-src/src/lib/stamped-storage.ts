// Readers must accept plain entries as well as those stamped with the record and erase shown at write time.
import { eraseLater, readErase } from '@roadmap/health-core/erase-identity';

function entryValue(entry: unknown): unknown {
  return entry && typeof entry === 'object' && 'erase' in entry && 'value' in entry ? entry.value : entry;
}

export function documentUrl(raw: string | null): string | null {
  if (raw === null || !raw.startsWith('{')) return raw;
  const value = entryValue(parse(raw));
  return typeof value === 'string' ? value : null;
}

export function answerId(entry: unknown): unknown {
  return entry && typeof entry === 'object' && 'id' in entry ? entry.id : entry;
}

function parse(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return null; }
}

const stamped = (entry: unknown): entry is { erase: unknown } => !!entry && typeof entry === 'object' && 'erase' in entry;

function entryErase(entry: unknown): string | null {
  return stamped(entry) && typeof entry.erase === 'string' && readErase(entry.erase) ? entry.erase : null;
}
const foreign = (entry: unknown, record: string) => stamped(entry) && (!('record' in entry) || entry.record !== record);

// Leave another tab's draft alone if this record wrote it under a later erase.
export function laterDraft(raw: string | null, erase: string, record: string): boolean {
  const entry = raw === null ? null : parse(raw);
  const written = entryErase(entry);
  return written !== null && !foreign(entry, record) && eraseLater(written, erase);
}

export function draftShownUnder(raw: string | null, shown: string, record: string): unknown {
  const entry = raw === null ? null : parse(raw);
  return stamped(entry) && (entry.erase !== shown || foreign(entry, record)) ? null : entryValue(entry);
}

let readShown = (): string => '';
export const shownErase = (): string => readShown();
export function readShownEraseFrom(read: () => string): void { readShown = read; }

export type EntryKind = 'draft' | 'document' | 'answers';

function answers(raw: string): Array<{ entry: unknown; id: string }> {
  const list = parse(raw);
  return (Array.isArray(list) ? list : []).flatMap((entry: unknown) => {
    const id = answerId(entry);
    return typeof id === 'string' ? [{ entry, id }] : [];
  });
}

// A refused write leaves the plain entry readable.
export function adoptEntry(key: string, kind: EntryKind, erase: string, record: string): void {
  const raw = localStorage.getItem(key);
  if (raw === null) return;
  if (kind === 'answers') {
    const list = answers(raw);
    if (list.some((a) => !stamped(a.entry))) localStorage.setItem(key, JSON.stringify(list.map((a) => (stamped(a.entry) ? a.entry : { id: a.id, erase, record }))));
    return;
  }
  const entry = parse(raw);
  if (stamped(entry)) return;
  const value = kind === 'document' ? raw : entry;
  if (value !== null) localStorage.setItem(key, JSON.stringify({ erase, record, value }));
}

// Keep each entry's erase when moving it to another record.
export function restampEntry(key: string, from: string, to: string): void {
  const raw = localStorage.getItem(key);
  const entry = raw === null ? null : parse(raw);
  const moved = (item: unknown) => (stamped(item) && 'record' in item && item.record === from ? { ...item, record: to } : item);
  const next = Array.isArray(entry) ? entry.map(moved) : moved(entry);
  if (entry !== null && JSON.stringify(next) !== JSON.stringify(entry)) localStorage.setItem(key, JSON.stringify(next));
}

// With no erase (log-off), remove everything. Otherwise remove other records' entries and earlier erases.
// A plain entry counts as this record's, written under `legacy` or the earliest erase.
export function clearEntry(key: string, kind: EntryKind, erase: string | undefined, legacy: string | null, record: string): boolean {
  const raw = localStorage.getItem(key);
  if (raw === null) return true;
  const written = (entry: unknown) => (stamped(entry) ? entryErase(entry) : legacy) ?? '';
  const goes = (entry: unknown) => erase === undefined || foreign(entry, record) || eraseLater(erase, written(entry));
  let next: string | null = null;
  if (kind === 'answers') {
    const list = answers(raw);
    const kept = list.filter((a) => !goes(a.entry));
    if (kept.length > 0 && kept.length === list.length) return true;
    if (kept.length > 0) next = JSON.stringify(kept.map((a) => (stamped(a.entry) ? a.entry : { id: a.id, erase: legacy, record })));
  } else if (!goes(parse(raw))) {
    return true;
  }
  if (next === null) localStorage.removeItem(key);
  else localStorage.setItem(key, next);
  return localStorage.getItem(key) === next;
}
