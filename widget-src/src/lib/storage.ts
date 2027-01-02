import { MIRROR_KEY, AUTH_KEY, UNIT_PREF_KEY, UNIT_OVERRIDES_KEY, BACKEND_KEY, CLEARED_ERASE_KEY, DOC_KEY_PREFIX, BT_TIMELINE_DRAFT_KEY, VITALS_DRAFT_KEY, LPA_CHECK_KEPT_KEY, LOG_OFF_ID_KEY } from './browser-keys';
import type { HealthInputs } from '@roadmap/health-core/types';
import { type ApiMeasurement, type ApiMedication, type ApiScreening, mergeLongitudinalInputs, PREFILL_FIELDS } from '@roadmap/health-core/mappings';
import { type ChatContextPayload, type ShownUnits, chatContextOf, markChecked } from '@roadmap/health-core/chat-context';
import { AGREED_NOT_HAVING } from '@roadmap/health-core/screening-rules';
import { type LabEgfr, withLabEgfr, labEgfrFrom } from '@roadmap/health-core/plan';
import { type UnitSystem } from '@roadmap/health-core/units';
import { detectUnitSystem } from '@roadmap/health-core/units-locale';
import { sanitizeInputs } from '@roadmap/health-core/validation';
import { dayOf, localDay } from '@roadmap/health-core/merge';
import { isComparator } from '@roadmap/health-core/lab-limits';
import { isClinicalDay } from '@roadmap/health-core/measurement-history';
import { eraseLater, readErase } from '@roadmap/health-core/erase-identity';
import { randomId } from './random-id';
import { adoptEntry, clearEntry, restampEntry, type EntryKind } from './stamped-storage';

// The mirror holds only the saved record. Never include unsaved form values.
export { MIRROR_KEY } from './browser-keys';
// Another tab's write arrives as a storage event for MIRROR_KEY instead.
export const MIRROR_CHANGED_EVENT = 'hr:inputs-changed';
export { AUTH_KEY } from './browser-keys';
export { UNIT_PREF_KEY } from './browser-keys';

import { healthWritesTransition, type HealthWrites, type HealthWritesEvent } from './health-writes';
export { healthWritesTransition, type HealthWrites, type HealthWritesEvent } from './health-writes';

let healthWrites: HealthWrites = { mode: 'loading', logOffHeard: false };
export function pageHidden(): boolean {
  return healthWrites.mode === 'stopped' && healthWrites.phase !== undefined;
}
const stopListeners = new Set<() => void>();
export const dispatchHealthWrites = (event: HealthWritesEvent) => {
  const was = healthWrites;
  healthWrites = healthWritesTransition(was, event);
  if (was.mode !== 'stopped' && healthWrites.mode === 'stopped') stopListeners.forEach((onStop) => onStop());
  return was === healthWrites ? undefined : healthWrites;
};
export function stopLocalHealthWrites(): void {
  dispatchHealthWrites({ type: 'stop' });
}
export function noteCloudPage(storeId: string): void {
  dispatchHealthWrites({ type: 'cloudOpened', storeId });
}
// The device tier includes a guest or a cloud load's fallback.
export function noteDevicePage(): void {
  dispatchHealthWrites({ type: 'deviceOpened', sameSignIn: logOffId() === logOffIdAtLoad, chosen: chosenStore() });
}
export function noteLogOffHeard(): void {
  dispatchHealthWrites({ type: 'logOffHeard' });
}
// No storage event reaches a page in the back-forward cache.
export function onHealthWritesChange(onChange: () => void): () => void {
  const idChanged = (event: StorageEvent) => { if (event.key === LOG_OFF_ID_KEY) onChange(); };
  const restored = (event: PageTransitionEvent) => { if (event.persisted) onChange(); };
  stopListeners.add(onChange);
  window.addEventListener('storage', idChanged);
  window.addEventListener('pageshow', restored);
  return () => { stopListeners.delete(onChange); window.removeEventListener('storage', idChanged); window.removeEventListener('pageshow', restored); };
}
// Every on-device health writer must check this rule live.
export function healthWritesAllowed(): boolean {
  return healthWrites.mode !== 'stopped' && logOffId() === logOffIdAtLoad;
}
export { BACKEND_KEY } from './browser-keys';
// 'local' is the device record.
function chosenStore(): string {
  return safeGetItem(BACKEND_KEY) ?? 'local';
}
// Only the chosen store may erase or clear off-file health data; read live.
// A fallback page uses store 'local', so it clears nothing while a cloud is chosen.
export function ownsOffFileData(storeId: string): boolean {
  return healthWritesAllowed() && chosenStore() === storeId;
}

// The last erase that cleared this browser's off-file health data. 'local' is the device record.
// Only the owner of that data may read or write the erase marker.
export function clearedEraseFor(storeId: string): string | null {
  if (!ownsOffFileData(storeId)) return null;
  try {
    const kept = JSON.parse(safeGetItem(CLEARED_ERASE_KEY) ?? 'null') as { lineage?: unknown; erase?: unknown } | null;
    return kept?.lineage === storeId && typeof kept.erase === 'string' && readErase(kept.erase) ? kept.erase : null;
  } catch {
    return null;
  }
}

export function noteClearedFor(storeId: string, erase: string): void {
  if (ownsOffFileData(storeId)) safeSetItem(CLEARED_ERASE_KEY, JSON.stringify({ lineage: storeId, erase }));
}

// A switch of store or a log-off names another record.
export function chosenRecord(store = chosenStore()): string {
  return JSON.stringify([store, logOffId()]);
}
// A fallback page is on the cloud it fell back from. A loading page owns nothing.
export function pageOnChosenRecord(): boolean {
  const record = pageRecord();
  return record !== null && ownsOffFileData(record);
}

function pageRecord(): string | null {
  return healthWrites.mode === 'device' ? 'local' : healthWrites.mode === 'fallback' ? healthWrites.backend
    : healthWrites.mode === 'cloud' ? healthWrites.storeId : null;
}

export interface LoadedData {
  inputs: Partial<HealthInputs>;
  previousMeasurements: ApiMeasurement[];
  medications: ApiMedication[];
  screenings: ApiScreening[];
  labEgfr: LabEgfr | null;
  highPotassium?: true;
  psa: MirrorPsa | null;
}

type MirrorPsa = ApiMeasurement & { raisedBefore?: true };

type Snapshot = LoadedData & { provider: string; generation: LogOffId; erase: string };
let tabSnapshot: Snapshot | null = null;

// A held read and a partial save use this tab's saved copy.
export function tabMirror(erase: string): LoadedData | null {
  return tabSnapshot?.provider === pageRecord() && tabSnapshot.erase === erase ? tabSnapshot : null;
}

// Only the chosen record may publish its copy to the storefront.
export function saveToLocalStorage(erase: string, saved: LoadedData): void {
  const provider = pageRecord();
  // After log-off a cloud tab's later saves must not restore the mirror.
  if (!provider || !erase || !healthWritesAllowed()) return;
  try {
    tabSnapshot = { ...saved, provider, generation: logOffIdAtLoad, erase };
    const kept = clearedEraseFor(provider);
    if (kept !== erase) {
      // After a later erase the shared copy belongs to an earlier record.
      if (kept !== null && eraseLater(erase, kept)) {
        safeRemoveItem(MIRROR_KEY);
        window.dispatchEvent(new Event(MIRROR_CHANGED_EVENT));
      }
      return;
    }
    const { labEgfr } = saved;
    // A printed limit keeps only its day, comparator and bound.
    const data = {
      ...tabSnapshot,
      screenings: markChecked(saved.screenings),
      labEgfr: labEgfr?.labEgfrLimit ? { labEgfrDate: labEgfr.labEgfrDate, labEgfrLimit: labEgfr.labEgfrLimit } : labEgfr,
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(MIRROR_KEY, JSON.stringify(data));
    window.dispatchEvent(new Event(MIRROR_CHANGED_EVENT));
  } catch (error) {
    console.warn('Failed to save to localStorage:', (error as Error).name);
  }
}

export function loadFromLocalStorage(): LoadedData | null {
  try {
    const stored = localStorage.getItem(MIRROR_KEY);
    if (!stored) return null;

    const data: Snapshot = JSON.parse(stored);
    if (data.generation !== logOffIdAtLoad || typeof data.provider !== 'string'
      || typeof data.erase !== 'string' || clearedEraseFor(data.provider) !== data.erase) return null;

    // localStorage is untrusted. Extensions or corrupted writes can inject values that crash the widget.
    const sanitizedInputs = sanitizeInputs(data.inputs ?? {});
    // Stale form values must never outrank saved values.
    const inputs: Partial<HealthInputs> = {};
    for (const field of [...PREFILL_FIELDS, 'unitSystem'] as const) {
      if (sanitizedInputs[field] !== undefined) (inputs as Record<string, unknown>)[field] = sanitizedInputs[field];
    }
    const lab = sanitizeInputs({ labEgfr: data.labEgfr?.labEgfr, labEgfrDate: data.labEgfr?.labEgfrDate });
    const sentLimit = data.labEgfr?.labEgfrLimit;
    const limit = sentLimit && isComparator(sentLimit.comparator) && Number.isFinite(sentLimit.bound) ? sentLimit : null;

    return {
      inputs,
      // Stale localStorage may contain PostgREST NUMERIC strings.
      previousMeasurements: (data.previousMeasurements ?? [])
        .filter(m => m.value != null && (m.value as unknown) !== '' && Number.isFinite(Number(m.value)))
        // An unreadable comparator makes the whole row unreadable.
        .filter(m => m.comparator === undefined || isComparator(m.comparator))
        .map(m => ({ ...m, value: Number(m.value) })),
      medications: data.medications ?? [],
      // A tab still running the older app writes the bare word unchecked, so it reads as no answer.
      screenings: (data.screenings ?? []).filter(r => r?.value !== AGREED_NOT_HAVING),
      labEgfr: lab.labEgfrDate === undefined ? null
        : limit ? labEgfrFrom(limit.bound, lab.labEgfrDate, limit.comparator)
        : lab.labEgfr !== undefined ? labEgfrFrom(lab.labEgfr, lab.labEgfrDate) : null,
      ...(data.highPotassium === true && { highPotassium: true as const }),
      // In this untrusted copy, null, empty strings and text mean no PSA, never zero.
      // Only literal true counts for raisedBefore.
      psa: data.psa && typeof data.psa.value === 'number' && Number.isFinite(data.psa.value) && isClinicalDay(data.psa.recordedAt)
        && (data.psa.comparator === undefined || isComparator(data.psa.comparator))
        ? (({ raisedBefore, ...row }) => ({ ...row, metricType: 'psa', ...(raisedBefore === true && { raisedBefore }) }))(data.psa) : null,
    };
  } catch (error) {
    console.warn('Failed to load from localStorage:', (error as Error).name);
    return null;
  }
}

export function clearLocalStorage(): void {
  tabSnapshot = null;
  try {
    localStorage.removeItem(MIRROR_KEY);
    localStorage.removeItem(AUTH_KEY);
    // An embed on this page must mute after an erase.
    window.dispatchEvent(new Event(MIRROR_CHANGED_EVENT));
  } catch (error) {
    console.warn('Failed to clear localStorage:', (error as Error).name);
  }
}

// Name each key on erase. Wiping health_roadmap_* also removes cloud tokens,
// the remembered backend, device id and consent flags, logging the user out.
export { DOC_KEY_PREFIX } from './browser-keys';
export { BT_TIMELINE_DRAFT_KEY } from './browser-keys';
export { VITALS_DRAFT_KEY } from './browser-keys';
// The Lp(a) rows the user kept as saved.
export { LPA_CHECK_KEPT_KEY } from './browser-keys';
// Followed by the provider. Holds the UTC day of the last cloud id count; log-off removes it.
export { IDENTITY_DAY_KEY } from './browser-keys';

// Each page writes a grid's draft under a key of its own. A page from before that writes the grid's plain key.
export function draftKeys(grid: string): string[] {
  try { return Object.keys(localStorage).filter((key) => key === grid || key.startsWith(`${grid}:`)); } catch { return []; }
}

// A failed read or listing fails the clear.
function visitEntries(visit: (key: string, kind: EntryKind) => boolean): boolean {
  const run = (key: string, kind: EntryKind) => { try { return visit(key, kind); } catch { return false; } };
  let clean = [run(BT_TIMELINE_DRAFT_KEY, 'draft'), run(VITALS_DRAFT_KEY, 'draft'), run(LPA_CHECK_KEPT_KEY, 'answers')].every(Boolean);
  try {
    for (const key of Object.keys(localStorage)) {
      const kind = key.startsWith(DOC_KEY_PREFIX) ? 'document' : [BT_TIMELINE_DRAFT_KEY, VITALS_DRAFT_KEY].some((grid) => key.startsWith(`${grid}:`)) ? 'draft' : null;
      if (kind && !run(key, kind)) clean = false;
    }
  } catch { return false; }
  return clean;
}

// At session open, entries without an erase take the chosen record and its erase.
export function adoptLegacyEntries(erase: string): void {
  visitEntries((key, kind) => { adoptEntry(key, kind, erase, chosenRecord()); return true; });
}

// A record transfer must carry this browser's entries too.
export function carryEntries(from: string, to: string): void {
  visitEntries((key) => { restampEntry(key, chosenRecord(from), chosenRecord(to)); return true; });
}

// Log-off must drop all entries and screen drafts. Otherwise spare live originals.
// Plain entries take legacy. Check that each removal reads back as gone.
export function clearOffFileHealthData(keepOriginals: ReadonlySet<string> = new Set(), erase?: string, legacy: string | null = null): boolean {
  if (erase === undefined) dropDraftsOnScreen();
  const record = chosenRecord();
  return visitEntries((key, kind) => (kind === 'document' && keepOriginals.has(key.slice(DOC_KEY_PREFIX.length))) || clearEntry(key, kind, erase, legacy, record));
}

// Every page must drop its on-screen draft, or the next keystroke writes it back.
export const DRAFTS_CLEARED_EVENT = 'hr:drafts-cleared';

export function dropDraftsOnScreen(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(DRAFTS_CLEARED_EVENT));
}

export function removeByPrefix(prefix: string): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) safeRemoveItem(key);
  } catch { }
}

// Throws where the browser blocks storage: a caller must not read that as none.
export function holdsAnyOf(prefixes: readonly string[]): boolean {
  return Object.keys(localStorage).some((key) => prefixes.some((prefix) => key.startsWith(prefix)));
}

export function saveUnitPreference(system: UnitSystem): void {
  try {
    localStorage.setItem(UNIT_PREF_KEY, system);
  } catch (error) {
    console.warn('Failed to save unit preference:', (error as Error).name);
  }
}

export function loadUnitPreference(): UnitSystem | null {
  try {
    const stored = localStorage.getItem(UNIT_PREF_KEY);
    if (stored === 'si' || stored === 'conventional') return stored;
    return null;
  } catch {
    return null;
  }
}

// In sandboxed iframes (about:srcdoc), property access throws SecurityError.

export function safeGetItem(key: string, onError: string | null = null): string | null {
  try { return localStorage.getItem(key); } catch { return onError; }
}

export function safeSetItem(key: string, value: string): boolean {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

export function safeRemoveItem(key: string): void {
  try { localStorage.removeItem(key); } catch {}
}

export function getJson<T>(key: string): T | null {
  const raw = safeGetItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function setJson(key: string, value: unknown): void {
  safeSetItem(key, JSON.stringify(value));
}

// Use a new random id at every log-off, never an account or email.
// Keep it outside every prefix a log-off or erase wipes so neither restores an old id.
export { LOG_OFF_ID_KEY } from './browser-keys';
// Null before this device's first log-off.
export type LogOffId = string | null;
export function logOffId(): LogOffId {
  return safeGetItem(LOG_OFF_ID_KEY);
}
// Do not re-read on pageshow. A restored page must keep its original id.
export const logOffIdAtLoad: LogOffId = logOffId();
// Never clear before reload so a late sign-in is refused even if full storage dropped the new id.
// Unlike 'stopped', another tab's log-off does not set this; only this page clears shared drafts.
let ownLogOffBegun = false;
export function ownLogOffHasBegun(): boolean {
  return ownLogOffBegun;
}
export function loggedOffSinceLoad(): boolean {
  return ownLogOffHasBegun() || logOffId() !== logOffIdAtLoad;
}
// Call before log-off's first await.
export function newLogOffId(): boolean {
  ownLogOffBegun = true;
  const id = randomId();
  return safeSetItem(LOG_OFF_ID_KEY, id) && logOffId() === id;
}

// A sign-in counts only while the log-off id it began under is current.
export function setSignIn(key: string, value: object | string, gen: LogOffId): boolean {
  return writeSignIn(key, value, gen) === 'saved';
}
export type SignInWrite = 'saved' | 'refused' | 'storage-full';
export function writeSignIn(key: string, value: object | string, gen: LogOffId): SignInWrite {
  if (ownLogOffBegun || gen !== logOffId()) return 'refused';
  try {
    localStorage.setItem(key, signInText(value, gen));
    return 'saved';
  } catch (error) {
    return storageFull(error) ? 'storage-full' : 'refused';
  }
}
export function storageFull(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'QuotaExceededError';
}
const signInText = (value: object | string, gen: LogOffId): string =>
  (typeof value === 'string' ? value : JSON.stringify({ ...value, gen }));

// On failure remove only entries that still hold what this call wrote.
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

// An entry without a generation predates the first log-off.
const genOf = (entry: object): LogOffId => (entry as { gen?: LogOffId }).gen ?? null;

export function getSignIn<T>(key: string): T | null {
  const entry = getJson<object>(key);
  if (!entry || typeof entry !== 'object' || genOf(entry) !== logOffId()) return null;
  const { gen: _gen, ...rest } = entry as { gen?: LogOffId };
  return rest as T;
}

export function sweepStaleSignIns(keys: readonly string[]): void {
  for (const key of keys) {
    const entry = getJson<object>(key);
    if (entry && typeof entry === 'object' && genOf(entry) !== logOffId()) safeRemoveItem(key);
  }
}


export function loadGuestInputs(): (ChatContextPayload & ShownUnits) | null {
  const cached = loadFromLocalStorage();
  if (!cached) return null;
  // Use the newest usable PSA so chat reads what the widget reads.
  // Never recompute the full record's raisedBefore flag from this one-row copy.
  const psa = cached.psa ?? cached.previousMeasurements.find(m => m.metricType === 'psa');
  const rows = psa ? [...cached.previousMeasurements.filter(m => m.metricType !== 'psa'), { ...psa, raisedBefore: cached.psa?.raisedBefore === true }] : cached.previousMeasurements;
  const merged = mergeLongitudinalInputs(cached.inputs, rows);
  if (Object.keys(merged).length === 0) return null;
  const creatinine = rows.find(m => m.metricType === 'creatinine')?.recordedAt;
  const inputs = withLabEgfr({ ...merged, ...(cached.highPotassium && { highPotassium: true as const }) }, typeof creatinine === 'string' ? dayOf(creatinine) : null, cached.labEgfr, localDay(new Date()));
  const unitOverrides = getJson<Record<string, UnitSystem>>(UNIT_OVERRIDES_KEY) ?? {}; // the server checks each one
  return { ...chatContextOf(inputs, chatUnitSystem(cached.inputs.unitSystem), cached.medications, cached.screenings, rows), unitOverrides };
}

function chatUnitSystem(recorded: UnitSystem | undefined): UnitSystem {
  return loadUnitPreference() ?? recorded ?? detectUnitSystem();
}

/** This tab only, unlike the safe* helpers. */
export const tabStorage = {
  get(key: string): string | null { try { return sessionStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string): void { try { sessionStorage.setItem(key, value); } catch { /* storage is blocked */ } },
  remove(key: string): void { try { sessionStorage.removeItem(key); } catch { /* storage is blocked */ } },
};
