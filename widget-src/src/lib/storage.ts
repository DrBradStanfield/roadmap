import type { HealthInputs } from '@roadmap/health-core/types';
import { type ApiMeasurement, type ApiMedication, type ApiScreening, mergeLongitudinalInputs, PREFILL_FIELDS } from '@roadmap/health-core/mappings';
import { type ChatContextPayload, chatContextOf } from '@roadmap/health-core/chat-context';
import { type LabEgfr, withLabEgfr, labEgfrFrom } from '@roadmap/health-core/plan';
import { type UnitSystem } from '@roadmap/health-core/units';
import { detectUnitSystem } from '@roadmap/health-core/units-locale';
import { sanitizeInputs } from '@roadmap/health-core/validation';
import { dayOf, localDay } from '@roadmap/health-core/merge';
import { isComparator } from '@roadmap/health-core/lab-limits';
import { isClinicalDay } from '@roadmap/health-core/measurement-history';
import { randomId } from './random-id';
import { adoptEntry, clearEntry, restampEntry, type EntryKind } from './stamped-storage';

/** The mirror: HealthTool's copy of the saved record, which the chatbot embed
 *  and the blog bubble read (US-15 AC10). It holds what is saved, never a
 *  value typed into the form and not yet saved. */
export const MIRROR_KEY = 'health_roadmap_data';
/** Fired on this page by every write to the mirror. Another tab's write
 *  arrives as a `storage` event for MIRROR_KEY instead. */
export const MIRROR_CHANGED_EVENT = 'hr:inputs-changed';
const UNIT_PREF_KEY = 'health_roadmap_unit_system';

/** Where this page may write health data on the device (US-09 AC2c, AC2e,
 *  AC2h). 'loading': no record has opened yet; it may write only while this
 *  device's log-off id is the one the page loaded with, and it holds another
 *  tab's log-off heard meanwhile until it knows which kind of page it is. A
 *  page that never opens a record (the chat embed, the blog bubble) stays
 *  'loading' for life. 'device': a guest, whose device copy is its only store,
 *  so it always may. 'fallback': a page on its device copy while this browser
 *  has chosen `backend`, a cloud; the copy is a queue for that cloud, so it
 *  takes the cloud rule. 'cloud': a cloud record opened here, so it may write
 *  only while the id is the one it loaded with. 'stopped': its own log-off, or
 *  another tab's heard on a page that is not a guest, or found as a changed id
 *  when the page opens on the device. Never back: log-off navigates away. It
 *  lives in this module, which every device writer imports, so all of them
 *  check the same state. */
export type HealthWrites =
  | { mode: 'loading'; logOffHeard: boolean }
  | { mode: 'device' }
  | { mode: 'fallback'; backend: string }
  | { mode: 'cloud'; storeId: string }
  | { mode: 'stopped' };
/** deviceOpened's `sameSignIn`: the log-off id is still the one the page loaded
 *  with; `chosen`: the store this browser has chosen ('local': none, a guest). */
export type HealthWritesEvent =
  | { type: 'deviceOpened'; sameSignIn: boolean; chosen: string }
  | { type: 'cloudOpened'; storeId: string }
  | { type: 'logOffHeard' }
  | { type: 'stop' };
export function healthWritesTransition(state: HealthWrites, event: HealthWritesEvent): HealthWrites {
  if (state.mode === 'stopped' || event.type === 'stop') return { mode: 'stopped' };
  if (event.type === 'logOffHeard') {
    if (state.mode === 'loading') return { mode: 'loading', logOffHeard: true };
    // A guest's copy is its only store, so a heard log-off never stops it.
    return state.mode === 'device' ? state : { mode: 'stopped' };
  }
  if (event.type === 'cloudOpened') return state.mode === 'loading' && state.logOffHeard ? { mode: 'stopped' } : { mode: 'cloud', storeId: event.storeId };
  // A second host on the same page (the chat history's) changes nothing.
  if (state.mode === 'device' || state.mode === 'fallback') return state;
  // A heard log-off, or a changed id, which proves one: the device copy may
  // be a new sign-in's mirror, so the page stops. Otherwise the device store
  // decides.
  if (state.mode === 'loading' && state.logOffHeard) return { mode: 'stopped' };
  // No caller reaches cloud + deviceOpened today: the fallback follows a cloud
  // host only when init throws, and nothing after mirror.opened() does: the
  // rest of RecordSession.open catches, RoadmapStore.create does not await
  // writeMovedRecord, and initRoadmapStore's later steps raise no storage failure.
  if (!event.sameSignIn) return { mode: 'stopped' };
  return event.chosen === 'local' ? { mode: 'device' } : { mode: 'fallback', backend: event.chosen };
}
let healthWrites: HealthWrites = { mode: 'loading', logOffHeard: false };
const stopListeners = new Set<() => void>();
const dispatchHealthWrites = (event: HealthWritesEvent) => {
  const was = healthWrites;
  healthWrites = healthWritesTransition(was, event);
  if (was.mode !== 'stopped' && healthWrites.mode === 'stopped') stopListeners.forEach((onStop) => onStop());
};
export function stopLocalHealthWrites(): void {
  dispatchHealthWrites({ type: 'stop' });
}
/** The record of `storeId`, a cloud, has opened on this page (the web host's mirror.opened()). */
export function noteCloudPage(storeId: string): void {
  dispatchHealthWrites({ type: 'cloudOpened', storeId });
}
/** This page runs on the device tier: a guest, or a cloud load's fallback while a cloud is chosen. */
export function noteDevicePage(): void {
  dispatchHealthWrites({ type: 'deviceOpened', sameSignIn: logOffId() === logOffIdAtLoad, chosen: chosenStore() });
}
/** Another tab's log-off signal reached this page. */
export function noteLogOffHeard(): void {
  dispatchHealthWrites({ type: 'logOffHeard' });
}
/** Calls `onChange` when healthWritesAllowed() may have changed: this page's writes stop, another tab
 *  changes the log-off id, or the page comes back from the back-forward cache, where no storage event
 *  reaches it (useSyncExternalStore's subscribe). */
export function onHealthWritesChange(onChange: () => void): () => void {
  const idChanged = (event: StorageEvent) => { if (event.key === LOG_OFF_ID_KEY) onChange(); };
  const restored = (event: PageTransitionEvent) => { if (event.persisted) onChange(); };
  stopListeners.add(onChange);
  window.addEventListener('storage', idChanged);
  window.addEventListener('pageshow', restored);
  return () => { stopListeners.delete(onChange); window.removeEventListener('storage', idChanged); window.removeEventListener('pageshow', restored); };
}
/** The one check every on-device health writer makes.
 *  The single rule for on-device health writes; callers import it, never copy it. */
export function healthWritesAllowed(): boolean {
  if (healthWrites.mode === 'device') return true;
  return healthWrites.mode !== 'stopped' && logOffId() === logOffIdAtLoad;
}
/** The backend this browser uses, as the standalone picker remembers it
 *  (standalone/connect.ts); absent on the device tier. */
export const BACKEND_KEY = 'health_roadmap_backend';
/** The store this browser has chosen: a cloud's id, or 'local' (none: the device record). */
function chosenStore(): string {
  return safeGetItem(BACKEND_KEY) ?? 'local';
}
/** The one owner rule for this browser's off-file health data (the drafts, stored originals, the Lp(a) kept
 *  answer): the record `storeId` ('local' is the device record) is the one this browser has chosen, and
 *  no log-off came on this device since the page loaded, a device page's included. Only the store that owns
 *  it erases or clears that data (US-11 AC6): a fallback page's store is the device, so it clears nothing while
 *  a cloud is chosen. Read live; callers import it, never copy it. */
export function ownsOffFileData(storeId: string): boolean {
  return healthWritesAllowed() && logOffId() === logOffIdAtLoad && chosenStore() === storeId;
}
/** Which record this browser has chosen, as an off-file entry names it: the store and the log-off id of its sign-in
 *  (US-11 AC6). A switch of store, or a log-off, names another record. */
export function chosenRecord(store = chosenStore()): string {
  return JSON.stringify([store, logOffId()]);
}
/** The same rule for the record this page is on: the device record for a guest, the cloud it fell back from for a
 *  fallback page, the cloud whose record opened last on a cloud. A page still loading is on no record yet and owns
 *  nothing. useMatrixDraft reads and writes its draft key, and keepLpaAsIs writes its answer, only while it holds. */
export function pageOnChosenRecord(): boolean {
  const record = healthWrites.mode === 'device' ? 'local' : healthWrites.mode === 'fallback' ? healthWrites.backend
    : healthWrites.mode === 'cloud' ? healthWrites.storeId : null;
  return record !== null && ownsOffFileData(record);
}

interface StoredData {
  inputs: Partial<HealthInputs>;
  previousMeasurements?: ApiMeasurement[];
  medications?: ApiMedication[];
  screenings?: ApiScreening[];
  /** The saved lab eGFR candidate (US-07 AC7): the other chats hold no lab rows. */
  labEgfr?: LabEgfr | null;
  /** The newest usable saved PSA (US-06 AC14): the newest row per metric may be one the plan cannot use.
   *  `raisedBefore` (US-06 AC21 item 6): planPsa's flag from the full record; the device keeps it. */
  psa?: MirrorPsa | null;
  savedAt: string;
}

export interface LoadedData {
  inputs: Partial<HealthInputs>;
  previousMeasurements: ApiMeasurement[];
  medications: ApiMedication[];
  screenings: ApiScreening[];
  labEgfr: LabEgfr | null;
  psa: MirrorPsa | null;
}

type MirrorPsa = ApiMeasurement & { raisedBefore?: true };

/**
 * Write the mirror: the saved profile as `inputs`, the newest saved row per
 * metric, the medications and screenings on record, and the saved lab eGFR
 * (labEgfrOf over the record's lab rows). Tells the page.
 */
export function saveToLocalStorage(inputs: Partial<HealthInputs>, previousMeasurements?: ApiMeasurement[], medications?: ApiMedication[], screenings?: ApiScreening[], labEgfr?: LabEgfr | null, psa?: MirrorPsa | null): void {
  // After log-off the mirror stays gone: a cloud tab's later saves end here
  // (writeMirror too) and would put the health copy back (US-09 AC2e).
  if (!healthWritesAllowed()) return;
  try {
    const data: StoredData = {
      inputs,
      previousMeasurements,
      medications,
      screenings,
      // A lab eGFR printed as a limit keeps its limit and drops the plan's
      // representative, which an older embed would read as exact (US-12 AC20).
      labEgfr: labEgfr?.labEgfrLimit ? { labEgfrDate: labEgfr.labEgfrDate, labEgfrLimit: labEgfr.labEgfrLimit } : labEgfr,
      psa: psa ?? null,
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(MIRROR_KEY, JSON.stringify(data));
    window.dispatchEvent(new Event(MIRROR_CHANGED_EVENT));
  } catch (error) {
    console.warn('Failed to save to localStorage:', error);
  }
}

/**
 * Load health inputs and previousMeasurements from localStorage.
 */
export function loadFromLocalStorage(): LoadedData | null {
  try {
    const stored = localStorage.getItem(MIRROR_KEY);
    if (!stored) return null;

    const data: StoredData = JSON.parse(stored);

    // Validate ALL input fields against the Zod schema (single source of truth).
    // localStorage is an untrusted boundary — extensions, corrupted writes, or
    // stale data can inject NaN, Infinity, or out-of-range values that crash
    // the widget. Invalid fields are stripped.
    const sanitizedInputs = sanitizeInputs(data.inputs ?? {});
    // `inputs` is the saved profile. Any other field there is a stale form
    // value an older bundle wrote, which must not outrank a saved value
    // (US-15 AC10), so only the profile and the unit system are kept.
    const inputs: Partial<HealthInputs> = {};
    for (const field of [...PREFILL_FIELDS, 'unitSystem'] as const) {
      if (sanitizedInputs[field] !== undefined) (inputs as Record<string, unknown>)[field] = sanitizedInputs[field];
    }
    const lab = sanitizeInputs({ labEgfr: data.labEgfr?.labEgfr, labEgfrDate: data.labEgfr?.labEgfrDate });
    // A lab eGFR printed as a limit (US-12 AC20): its code and bound, graded again by the plan's rule.
    const sentLimit = data.labEgfr?.labEgfrLimit;
    const limit = sentLimit && isComparator(sentLimit.comparator) && Number.isFinite(sentLimit.bound) ? sentLimit : null;

    return {
      inputs,
      // Coerce measurement values to numbers and filter out non-finite values.
      // Stale localStorage may contain PostgREST NUMERIC strings (e.g. "5.2")
      // or corrupted NaN/Infinity values.
      previousMeasurements: (data.previousMeasurements ?? [])
        .filter(m => m.value != null && (m.value as unknown) !== '' && Number.isFinite(Number(m.value)))
        // A comparator this build cannot read makes the row unreadable, as in the record (US-12 AC20, US-65).
        .filter(m => m.comparator === undefined || isComparator(m.comparator))
        .map(m => ({ ...m, value: Number(m.value) })),
      medications: data.medications ?? [],
      screenings: data.screenings ?? [],
      labEgfr: lab.labEgfrDate === undefined ? null
        : limit ? labEgfrFrom(limit.bound, lab.labEgfrDate, limit.comparator)
        : lab.labEgfr !== undefined ? labEgfrFrom(lab.labEgfr, lab.labEgfrDate) : null,
      // An untrusted copy: a PSA row only with a number (this field was only ever
      // written as one, so null, "" or text is no PSA, never a 0), a real day and
      // a readable comparator. Its `raisedBefore` counts only as `true` (US-06 AC21 item 6).
      psa: data.psa && typeof data.psa.value === 'number' && Number.isFinite(data.psa.value) && isClinicalDay(data.psa.recordedAt)
        && (data.psa.comparator === undefined || isComparator(data.psa.comparator))
        ? (({ raisedBefore, ...row }) => ({ ...row, metricType: 'psa', ...(raisedBefore === true && { raisedBefore }) }))(data.psa) : null,
    };
  } catch (error) {
    console.warn('Failed to load from localStorage:', error);
    return null;
  }
}

/**
 * Clear stored health data from localStorage
 */
export function clearLocalStorage(): void {
  try {
    localStorage.removeItem(MIRROR_KEY);
    localStorage.removeItem('health_roadmap_authenticated');
    // An embed on this page mutes after an erase (US-11).
    window.dispatchEvent(new Event(MIRROR_CHANGED_EVENT));
  } catch (error) {
    console.warn('Failed to clear localStorage:', error);
  }
}

// Health data that lives OUTSIDE the roadmap file, one key each. An erase has
// to name them: a prefix wipe of `health_roadmap_*` would take the cloud
// tokens, the remembered backend, the device id and the consent flags with it,
// logging the user out and resetting decisions they already made.
/** Uploaded document blobs (LocalStorageAdapter writes them under this). */
export const DOC_KEY_PREFIX = 'health_roadmap_doc_v2:';
/** The blood-test matrix's typed-but-unsaved values (BloodTestTimeline). */
export const BT_TIMELINE_DRAFT_KEY = 'health_roadmap_bt_timeline_draft';
/** The vitals matrix's typed-but-unsaved values (StartingInfoVitals). */
export const VITALS_DRAFT_KEY = 'health_roadmap_vitals_draft';
/** The Lp(a) rows the user kept as saved when asked (US-05 AC3, lpa-unit.ts). */
export const LPA_CHECK_KEPT_KEY = 'health_roadmap_lpa_check_kept';
/** US-09 AC67: followed by the provider; holds the UTC day of the last cloud id count. Log-off removes them. */
export const IDENTITY_DAY_KEY = 'hr_cloud_identity_day_';

/** Visit each off-file entry: both matrices' drafts, the Lp(a) check's kept
 *  answers and every stored original. True when every visit answered true;
 *  a read or a listing that throws is not (US-11 AC6). */
function visitEntries(visit: (key: string, kind: EntryKind) => boolean): boolean {
  const run = (key: string, kind: EntryKind) => { try { return visit(key, kind); } catch { return false; } };
  let clean = [run(BT_TIMELINE_DRAFT_KEY, 'draft'), run(VITALS_DRAFT_KEY, 'draft'), run(LPA_CHECK_KEPT_KEY, 'answers')].every(Boolean);
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(DOC_KEY_PREFIX) && !run(key, 'document')) clean = false;
  } catch { return false; }
  return clean;
}

/** At a session's open, each entry written before entries carried their erase takes `erase` and the chosen record (US-11 AC6). */
export function adoptLegacyEntries(erase: string): void {
  visitEntries((key, kind) => { adoptEntry(key, kind, erase, chosenRecord()); return true; });
}

/** A transfer that carried the record from store `from` to store `to` carries this browser's entries too (US-11 AC6). */
export function carryEntries(from: string, to: string): void {
  visitEntries((key) => { restampEntry(key, chosenRecord(from), chosenRecord(to)); return true; });
}

/**
 * The on-device health data outside the record: at log-off (no erase) every
 * entry goes and the screen drops its drafts; for an erase, each entry another
 * record wrote goes, and each this record wrote under an earlier erase, except
 * the originals `keepOriginals` names, of documents the erase did not remove
 * (US-09 AC20, AC23). A plain entry counts as this record's, written under
 * `legacy`. Answers whether what it meant to remove reads back as gone (US-11 AC6).
 */
export function clearOffFileHealthData(keepOriginals: ReadonlySet<string> = new Set(), erase?: string, legacy: string | null = null): boolean {
  if (erase === undefined) dropDraftsOnScreen();
  const record = chosenRecord();
  return visitEntries((key, kind) => (kind === 'document' && keepOriginals.has(key.slice(DOC_KEY_PREFIX.length))) || clearEntry(key, kind, erase, legacy, record));
}

/** Fired by `dropDraftsOnScreen`: a matrix on screen drops its own copy of
 *  the draft too (useMatrixDraft), or its next keystroke writes it back. */
export const DRAFTS_CLEARED_EVENT = 'hr:drafts-cleared';

/** An erase reached this page: what its screen holds of the drafts goes, on
 *  every page, the owner of the stored drafts or not (US-11 AC6). */
export function dropDraftsOnScreen(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(DRAFTS_CLEARED_EVENT));
}

/** Remove every stored key under `prefix` (document blobs, named record files); none when storage is unavailable. */
export function removeByPrefix(prefix: string): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) safeRemoveItem(key);
  } catch { /* storage unavailable */ }
}

/**
 * Save the user's preferred unit system to localStorage.
 */
export function saveUnitPreference(system: UnitSystem): void {
  try {
    localStorage.setItem(UNIT_PREF_KEY, system);
  } catch (error) {
    console.warn('Failed to save unit preference:', error);
  }
}

/**
 * Load the user's preferred unit system from localStorage.
 * Returns null if no preference has been saved.
 */
export function loadUnitPreference(): UnitSystem | null {
  try {
    const stored = localStorage.getItem(UNIT_PREF_KEY);
    if (stored === 'si' || stored === 'conventional') return stored;
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Generic safe accessors — for modules that manage their own localStorage keys.
// In sandboxed iframes (about:srcdoc), property access throws SecurityError.
// ---------------------------------------------------------------------------

export function safeGetItem(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

/** True when the write was taken; callers that need no answer ignore it. */
export function safeSetItem(key: string, value: string): boolean {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

export function safeRemoveItem(key: string): void {
  try { localStorage.removeItem(key); } catch {}
}

/** Read + JSON-parse a localStorage value; null if absent or corrupt. */
export function getJson<T>(key: string): T | null {
  const raw = safeGetItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** JSON-stringify + write a localStorage value. */
export function setJson(key: string, value: unknown): void {
  safeSetItem(key, JSON.stringify(value));
}

// health_roadmap_log_off_id: a random id, new at every log-off on this device,
// never an account or email. A cloud sign-in carries the id it began under and
// counts only while that id is current (US-09 AC45). It sits outside every
// prefix a log-off or an erase wipes, so neither can set it back to an old id.
const LOG_OFF_ID_KEY = 'health_roadmap_log_off_id';
/** The id a sign-in began under: null before this device's first log-off. */
export type LogOffId = string | null;
export function logOffId(): LogOffId {
  return safeGetItem(LOG_OFF_ID_KEY);
}
/** Read once at load; a page restored from the back-forward cache keeps it and is refused. Do not re-read it on pageshow (US-09 AC2c). */
const logOffIdAtLoad: LogOffId = logOffId();
/** A synchronous claim, not a mode: set before log-off's first await and never
 *  cleared (the page reloads), so a sign-in finishing during log-off's awaits
 *  is refused even when a full localStorage dropped the new id. It is not
 *  'stopped': a log-off heard from another tab stops health writes but leaves
 *  a sign-in begun under the new id free to save. Only this page may remove
 *  the shared draft keys (useMatrixDraft). */
let ownLogOffBegun = false;
export function ownLogOffHasBegun(): boolean {
  return ownLogOffBegun;
}
/** At log-off, before any await. */
export function newLogOffId(): void {
  ownLogOffBegun = true;
  safeSetItem(LOG_OFF_ID_KEY, randomId());
}

/** Save a cloud sign-in entry with `gen` inside it, in one write, or the
 *  chosen provider as plain text, only while `gen` is this device's current
 *  log-off id (US-09 AC45). True when it was written. */
export function setSignIn(key: string, value: object | string, gen: LogOffId): boolean {
  return writeSignIn(key, value, gen) === 'saved';
}
/** How a sign-in write ended; `storage-full` when the browser refused it as full (US-09 AC71). */
export type SignInWrite = 'saved' | 'refused' | 'storage-full';
/** As setSignIn, naming a write the browser refused as full (US-09 AC71, AC72). */
export function writeSignIn(key: string, value: object | string, gen: LogOffId): SignInWrite {
  if (ownLogOffBegun || gen !== logOffId()) return 'refused';
  try {
    localStorage.setItem(key, signInText(value, gen));
    return 'saved';
  } catch (error) {
    return storageFull(error) ? 'storage-full' : 'refused';
  }
}
/** The browser named a refused write a full store; any other refusal, blocked storage among them, did not. */
export function storageFull(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'QuotaExceededError';
}
const signInText = (value: object | string, gen: LogOffId): string =>
  (typeof value === 'string' ? value : JSON.stringify({ ...value, gen }));

/** Save a sign-in kept in several entries, in order. When one is not saved,
 *  those this call saved are removed, each only while it still holds what this
 *  call wrote, so no partial sign-in is left. 'saved' when all were saved. */
export function setSignIns(entries: Record<string, object>, gen: LogOffId): SignInWrite {
  const saved: string[] = [];
  for (const [key, value] of Object.entries(entries)) {
    const write = writeSignIn(key, value, gen);
    if (write === 'saved') { saved.push(key); continue; }
    for (const done of saved) if (safeGetItem(done) === signInText(entries[done], gen)) safeRemoveItem(done);
    return write;
  }
  return 'saved';
}

/** The id an entry was saved under; one with none was saved before the first log-off. */
const genOf = (entry: object): LogOffId => (entry as { gen?: LogOffId }).gen ?? null;

/** A sign-in entry saved under the current log-off id, without that id; null otherwise. */
export function getSignIn<T>(key: string): T | null {
  const entry = getJson<object>(key);
  if (!entry || typeof entry !== 'object' || genOf(entry) !== logOffId()) return null;
  const { gen: _gen, ...rest } = entry as { gen?: LogOffId };
  return rest as T;
}

/** At page load: remove the entries under `keys` saved under another log-off id. */
export function sweepStaleSignIns(keys: readonly string[]): void {
  for (const key of keys) {
    const entry = getJson<object>(key);
    if (entry && typeof entry === 'object' && genOf(entry) !== logOffId()) safeRemoveItem(key);
  }
}


/**
 * The chat context for the bundles outside the widget (blog bubble, chatbot
 * embed), built as the widget builds its own (chatContextOf): the saved
 * profile, the latest saved values and their dates, the medications and
 * screenings on record, the saved lab eGFR when the plan reads it (US-07 AC7),
 * and the unit system the widget shows (US-15 AC10). Null if there is no data.
 */
export function loadGuestInputs(): ChatContextPayload | null {
  const cached = loadFromLocalStorage();
  if (!cached) return null;
  // The newest usable PSA stands in for the newest PSA row, in the snapshot
  // and the history alike, so the chat reads what the widget's cards read (US-06 AC14). Its flag is the full
  // record's (mirrorRecord), true or false, never worked out again from this one-row copy (US-06 AC21 item 6).
  const psa = cached.psa ?? cached.previousMeasurements.find(m => m.metricType === 'psa');
  const rows = psa ? [...cached.previousMeasurements.filter(m => m.metricType !== 'psa'), { ...psa, raisedBefore: cached.psa?.raisedBefore === true }] : cached.previousMeasurements;
  const merged = mergeLongitudinalInputs(cached.inputs, rows);
  if (Object.keys(merged).length === 0) return null;
  const creatinine = rows.find(m => m.metricType === 'creatinine')?.recordedAt;
  const inputs = withLabEgfr(merged, typeof creatinine === 'string' ? dayOf(creatinine) : null, cached.labEgfr, localDay(new Date()));
  return chatContextOf(inputs, chatUnitSystem(cached.inputs.unitSystem), cached.medications, cached.screenings, rows);
}

/** The unit system a chat sends, as HealthTool picks it: the saved
 *  preference, else the record's, else the locale's (US-15 AC10). */
function chatUnitSystem(recorded: UnitSystem | undefined): UnitSystem {
  return loadUnitPreference() ?? recorded ?? detectUnitSystem();
}
