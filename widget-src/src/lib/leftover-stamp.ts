/**
 * Each piece of health data this browser keeps outside the record (a matrix
 * draft, a kept Lp(a) answer, a stored original) is stored with the record it
 * was written under, the erase the page showed then and the log-off id the
 * page loaded with, in the same write: `{ lineage, erase, gen, value }`
 * (US-11 AC16, root fix R4). Erases are ordered only within one record, so
 * a stamp from another record, or none, is judged as the per-browser rule
 * judged it: by the erase this browser last cleared for. A clear removes only what was written under an older erase, so what
 * another tab wrote under that erase stays.
 *
 * Stamped pieces live under their own keys (storage.ts: `_v2` keys and the
 * `doc_v3:` prefix), so a page from before stamps finds none and never reads
 * one as its old shape. The keys from before stamps are read as unstamped,
 * and an erase's clear or log-off removes them by the same rule; nothing
 * copies them over.
 */
import { eraseLater, readErase } from '@roadmap/health-core/erase-identity';
import { clearedEraseFor } from './cleared-erase';
import {
  BT_TIMELINE_DRAFT_KEY, DOC_KEY_PREFIX, dropDraftsOnScreen, getJson, logOffId, logOffIdAtLoad, LPA_CHECK_KEPT_KEY, recordOfPage, safeGetItem, safeRemoveItem, setJson,
  VITALS_DRAFT_KEY, type LogOffId,
} from './storage';

/** Originals stored before stamps, as bare data URLs. */
export const LEGACY_DOC_KEY_PREFIX = 'health_roadmap_doc_v2:';
/** The key a draft or the Lp(a) answers were stored under before stamps; null for a key that had none. */
export const legacyKey = (key: string) => (key.endsWith('_v2') ? key.slice(0, -3) : null);

/** What the page is on: its record's store id, the erase it shows, and the erase this browser last cleared that
 *  record for (null: none kept). */
interface Shown { lineage: string; erase: string; unstamped: string | null }
let shown: () => Shown = () => ({ lineage: '', erase: '', unstamped: null });

/**
 * Once the page's record opens (roadmap-data.ts): what it is on, then the pass that removes what a log-off or an
 * older erase of its record left (`clearOwed`: the record session's clear, which keeps the originals it names). A
 * fallback page stands on the cloud it fell back from, whose draft keys it uses, so it stamps and judges by the erase
 * this browser last cleared that cloud for; with none kept it restores and rewrites no piece of that cloud.
 */
export function startLeftovers(backendId: string, shownErase: () => string, clearOwed: () => void): void {
  shown = () => {
    const lineage = recordOfPage() ?? backendId;
    const kept = clearedEraseFor(lineage);
    return { lineage, erase: lineage === backendId ? shownErase() : kept ?? '', unstamped: kept };
  };
  dropOtherLogOffs();
  if (leftoversOwed()) clearOwed();
}

/** `gen`: the log-off id (storage.ts `logOffId`) it was written under, as a sign-in carries it (US-09 AC45). */
export interface Stamp { lineage: string; erase: string; gen: LogOffId }

/** `value` as stored: with the page's record, the erase it shows and the log-off id it loaded with. */
export function stamped<T>(value: T): Stamp & { value: T } {
  const { lineage, erase } = shown();
  return { lineage, erase, gen: logOffIdAtLoad, value };
}

/** Written before a log-off made since, by any page: it counts as absent, and goes where it is met. */
export const fromAnotherLogOff = (stamp: Stamp | null) => !!stamp && stamp.gen !== logOffId();

/** A stored entry's stamp and value. One stored before stamps is all value, with no stamp. */
export function unstamp(entry: unknown): { stamp: Stamp | null; value: unknown } {
  const { lineage, erase, gen, value } = (entry ?? {}) as Partial<Stamp> & { value?: unknown };
  return typeof lineage === 'string' && typeof erase === 'string' && value !== undefined
    ? { stamp: { lineage, erase, gen: typeof gen === 'string' ? gen : null }, value } : { stamp: null, value: entry };
}

/** A stored string's stamp and value: one that is not JSON (an original's data URL from before stamps) is all value. */
export function unstampText(raw: string): { stamp: Stamp | null; value: unknown } {
  try {
    return unstamp(JSON.parse(raw));
  } catch {
    return { stamp: null, value: raw };
  }
}

/** The erase an entry counts as written under for a record: its own on that record; else the erase kept for the
 *  record (`unstamped`). */
const writtenUnder = (stamp: Stamp | null, lineage: string, unstamped: string | null) =>
  (stamp && stamp.lineage === lineage && readErase(stamp.erase) ? stamp.erase : unstamped);

/** Whether an entry stamped `stamp` was written under an older erase than the page shows, or before a log-off: a
 *  clear owes it. One judged by a kept erase that is missing is not. */
export function olderThanShown(stamp: Stamp | null): boolean {
  const { lineage, erase, unstamped } = shown();
  const at = writtenUnder(stamp, lineage, unstamped);
  return fromAnotherLogOff(stamp) || (at != null && eraseLater(erase, at));
}

/** Whether an entry was written under a later erase of this page's record than it shows: another tab's, after an
 *  erase this page has not taken in yet. The page leaves it as it is. */
export function newerThanShown(stamp: Stamp | null): boolean {
  const { lineage, erase } = shown();
  return !!stamp && !fromAnotherLogOff(stamp) && stamp.lineage === lineage && eraseLater(stamp.erase, erase);
}

/** At a page's load: every stamped piece written before a log-off made since, by a page running any code, goes
 *  (US-09 AC2d, US-11 AC16). */
function dropOtherLogOffs(): void {
  for (const key of [BT_TIMELINE_DRAFT_KEY, VITALS_DRAFT_KEY, ...keysUnder(DOC_KEY_PREFIX)]) {
    const raw = safeGetItem(key);
    if (raw !== null && fromAnotherLogOff(unstampText(raw).stamp)) safeRemoveItem(key);
  }
  const answers = getJson<unknown>(LPA_CHECK_KEPT_KEY);
  if (!Array.isArray(answers)) return;
  const left = answers.filter((entry) => !fromAnotherLogOff(unstamp(entry).stamp));
  if (!left.length) safeRemoveItem(LPA_CHECK_KEPT_KEY);
  else if (left.length < answers.length) setJson(LPA_CHECK_KEPT_KEY, left);
}

/** Whether a stamped piece on the page's record was written under an older erase than the page shows: a lagging
 *  tab's, or one an erase made by a page from before stamps left. The load then runs the record's clear. */
function leftoversOwed(): boolean {
  const { lineage, erase } = shown();
  const owed = (stamp: Stamp | null) => !!stamp && stamp.lineage === lineage && readErase(stamp.erase) != null && eraseLater(erase, stamp.erase);
  const answers = getJson<unknown>(LPA_CHECK_KEPT_KEY);
  return [BT_TIMELINE_DRAFT_KEY, VITALS_DRAFT_KEY, ...keysUnder(DOC_KEY_PREFIX)].some((key) => {
    const raw = safeGetItem(key);
    return raw !== null && owed(unstampText(raw).stamp);
  }) || (Array.isArray(answers) && answers.some((entry) => owed(unstamp(entry).stamp)));
}

/** What a clear is for: the record (`lineage`) and its erase, and the erase this browser last cleared it for
 *  (`unstamped`; '' when none is kept: an unstamped entry then goes). */
export interface ClearFor { lineage: string; erase: string; unstamped: string }

const clearedBy = (by: ClearFor, stamp: Stamp | null) =>
  fromAnotherLogOff(stamp) || eraseLater(by.erase, writtenUnder(stamp, by.lineage, by.unstamped) ?? '');

/** The stored keys under `prefix`. `strict`: a listing that fails throws, else it lists none. */
function keysUnder(prefix: string, strict = false): string[] {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(prefix));
  } catch (error) {
    if (strict) throw error;
    return [];
  }
}

/**
 * Remove the stored document blobs, both matrices' unsaved drafts and the
 * Lp(a) check's kept answers, under the keys from before stamps too: the
 * on-device health data an erase would otherwise leave behind. `keepDocument`
 * spares the blobs of documents an erase did not remove (US-09 AC20, AC23): by
 * default none is spared. `by`: an erase's clear removes only what was written
 * under an older erase (US-11 AC16); without it (log-off) everything goes.
 * Answers whether nothing it meant to remove reads back as stored:
 * safeRemoveItem drops the error of a remove the storage refused (US-11 AC6).
 * The check reads strictly: a read or a listing that throws is not clean.
 */
export function clearOffFileHealthData(keepDocument: (ref: string) => boolean = () => false, by?: ClearFor): boolean {
  const drafts = [BT_TIMELINE_DRAFT_KEY, VITALS_DRAFT_KEY].flatMap((key) => [key, legacyKey(key)!]);
  const answerKeys = [LPA_CHECK_KEPT_KEY, legacyKey(LPA_CHECK_KEPT_KEY)!];
  const refOf = (key: string) => [DOC_KEY_PREFIX, LEGACY_DOC_KEY_PREFIX].map((p) => (key.startsWith(p) ? key.slice(p.length) : null)).find((r) => r !== null);
  // A kept original is never read: it can be large.
  const goes = (key: string, read: (key: string) => string | null) => {
    const ref = refOf(key);
    if (ref != null && keepDocument(ref)) return false;
    const raw = read(key);
    return raw !== null && (!by || clearedBy(by, unstampText(raw).stamp));
  };
  const answersLeft = (raw: string | null) => {
    const { value: list } = unstampText(raw ?? 'null');
    return by && Array.isArray(list) ? list.filter((entry) => !clearedBy(by, unstamp(entry).stamp)) : [];
  };
  const docs = (strict?: boolean) => [DOC_KEY_PREFIX, LEGACY_DOC_KEY_PREFIX].flatMap((p) => keysUnder(p, strict));
  for (const key of [...drafts, ...docs()]) if (goes(key, safeGetItem)) safeRemoveItem(key);
  dropDraftsOnScreen();
  for (const key of answerKeys) {
    const answers = safeGetItem(key), left = answersLeft(answers);
    if (!left.length) safeRemoveItem(key);
    else if (JSON.stringify(left) !== answers) setJson(key, left);
  }
  try {
    const read = (key: string) => localStorage.getItem(key);
    return [...drafts, ...docs(true)].every((key) => !goes(key, read))
      && answerKeys.every((key) => { const kept = read(key); return kept === null || kept === JSON.stringify(answersLeft(kept)); });
  } catch {
    return false;
  }
}
