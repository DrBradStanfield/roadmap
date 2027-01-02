// HealthKit FHIR ids are unique only per source and resource type. Contained results also use the report id.
// `externalId` is `identity#version`. Markers append `|m`.
import * as z from './zod';
import { recordedAtOf } from './device-import';
import { normalizeLabUnit, resolveLabCatalogEntry } from './lab-catalog';
import { isClinicalDay, ISO_DATE } from './measurement-history';
import { comparatorOf, isComparator, type Comparator } from './lab-limits';
import { dayOf, latestDayOnEarth } from './merge';
import { coreStored, createCoreRow, isActive, isBloodTestKey, labRowSlot } from './blood-tests';
import { measurementValueFault, newId, sameValue, slotOfRow, stampUpdatedAt } from './record-edits';
import { toStoredLab } from './record-edits-bulk';
import { createLabValue, type BloodMetric, type FileLabValue, type RoadmapFile } from './roadmap-file';
import { cmpStr } from './record-time';
import { recordResults, type Observation, type quantity } from './health-records-fhir';

export interface ClinicalRecordInput { sourceId: string; resourceType: string; fhirVersion: string; json: string }
/** `undated` is the subset of `notRead` with a missing, invalid, or future date; omitted when 0. */
export interface HealthRecordsCounts { added: number; corrected: number; withdrawn: number; alreadyInRecord: number; notRead: number; undated?: number }

/** Bump when accepting previously refused codes, units, or shapes so iOS re-reads past its HealthKit anchor. */
export const HEALTH_RECORDS_RULES_VERSION = 4;

// LOINC 2.83 via NLM Clinical Tables (LONG_COMMON_NAME and PROPERTY) and tx.fhir.org CodeSystem/$lookup.
// Plain serum glucose does not specify fasting.
export const HEALTH_RECORDS_LOINC: Readonly<Record<string, string>> = {
  '4548-4': 'hba1c', '17856-6': 'hba1c', '59261-8': 'hba1c',
  '13457-7': 'ldl', '18262-6': 'ldl', '2089-1': 'ldl', '39469-2': 'ldl', '22748-8': 'ldl',
  '2093-3': 'total_cholesterol', '14647-2': 'total_cholesterol', '35200-5': 'total_cholesterol',
  '2085-9': 'hdl', '14646-4': 'hdl',
  '2571-8': 'triglycerides', '14927-8': 'triglycerides', '35217-9': 'triglycerides', '3043-7': 'triglycerides',
  '1884-6': 'apob',
  '2160-0': 'creatinine', '14682-9': 'creatinine',
  '2857-1': 'psa',
  '10835-7': 'lpa', '43583-4': 'lpa',
  '2276-4': 'ferritin',
  '3016-3': 'tsh',
  // Lab-printed eGFR: CKD-EPI 2021, CKD-EPI, and MDRD (33914-3); race-specific MDRD codes (48642-3, 48643-1) excluded.
  '98979-8': 'egfr', '62238-1': 'egfr', '33914-3': 'egfr',
};

const LOINC = 'http://loinc.org';
const UCUM = 'http://unitsofmeasure.org';
const LANDS = new Set(['final', 'amended', 'corrected']);
const MARKER = 'm';
/** LOINC codes restricted to one unit: IFCC HbA1c (59261-8) is mmol/mol only; % under it is mislabelled. */
const ONLY_UNIT = { '59261-8': 'mmol/mol' };
/** Raw unit (UCUM code if present, else printed unit); used in the version key so stored externalIds stay stable. */
function statedUnit(q: z.infer<typeof quantity> | undefined): string | undefined {
  return q?.system === UCUM && q.code ? q.code : q?.unit;
}

// Use the stated unit for conversion. HL7's lipid example files HDL in mmol/L under mass code 2085-9.
function unitOf(q: z.infer<typeof quantity> | undefined): string | undefined {
  const u = statedUnit(q);
  return u === undefined ? u : fromUcum(u);
}

// Keep 1.73m2 for body surface area and the letters in bracketed units like m[IU]/L.
// Attached annotations have no value. A separate flag like {H} in mmol/L {H} must still fail.
function fromUcum(unit: string): string {
  return unit.trim()
    .replace(/\{1\.73_?m2\}/gi, '1.73m2')
    .replace(/(^|[^\s{}])\{[^{}\s]*\}/g, '$1')
    .replace(/\[([^[\]\s]+)\]/g, '$1');
}

function requiresUnit(code: string): code is keyof typeof ONLY_UNIT {
  return code in ONLY_UNIT;
}

function metricOf(obs: Observation, unit: string): string | null {
  const codes = (obs.code.coding ?? []).flatMap((c) =>
    c.system === LOINC && c.code && Object.prototype.hasOwnProperty.call(HEALTH_RECORDS_LOINC, c.code) ? [c.code] : []);
  if (codes.some((c) => requiresUnit(c) && normalizeLabUnit(unit) !== normalizeLabUnit(ONLY_UNIT[c]))) return null;
  const metrics = new Set(codes.map((c) => HEALTH_RECORDS_LOINC[c]));
  if (metrics.size !== 1) return null;
  const [metric] = metrics;
  if (metric === undefined) throw new Error('Known code needs a metric');
  return metric;
}

// Content can change without a metadata change. Reserve # and | so stored versions still split into six parts.
function versionOf(obs: Observation): string {
  const q = obs.valueQuantity;
  return [obs.meta?.lastUpdated, obs.meta?.versionId, obs.status, q?.value, q?.comparator, statedUnit(q)]
    .map((part) => String(part ?? '').replace(/[#|]/g, '')).join('|');
}

function versionOrder(version: string, rowExternalId: string): number | null {
  const old = versionPartsOf(rowExternalId);
  if (!old) return null;
  const [at, id] = version.split('|');
  const [oldAt, oldId] = old;
  if (at && oldAt) {
    const t = Date.parse(at), oldT = Date.parse(oldAt);
    if (!Number.isNaN(t) && !Number.isNaN(oldT)) return Math.sign(t - oldT);
  }
  return id && oldId && /^\d+$/.test(id) && /^\d+$/.test(oldId) ? compareDigits(id, oldId) : null;
}

// Equal stamps allow withdrawal but must never let an old value undo a newer one. Unordered is not stale.
function isStale(version: string, rowExternalId: string, withdrawal: boolean): boolean {
  const order = versionOrder(version, rowExternalId);
  return order !== null && (order < 0 || (order === 0 && !withdrawal));
}

function versionPartsOf(externalId: string): string[] | null {
  const parts = externalId.slice(externalId.indexOf('#') + 1).split('|');
  return parts.length === 6 || (parts.length === 7 && parts[6] === MARKER) ? parts.slice(0, 6) : null;
}

const isMarkerId = (externalId: string) =>
  externalId.includes('#') && externalId.slice(externalId.indexOf('#') + 1).split('|').length === 7 && externalId.endsWith(`|${MARKER}`);

const versionKeyOf = (externalId: string) => (isMarkerId(externalId) ? externalId.slice(0, -MARKER.length - 1) : externalId);

export function compareDigits(a: string, b: string): number {
  const x = a.replace(/^0+(?=\d)/, '');
  const y = b.replace(/^0+(?=\d)/, '');
  return x.length !== y.length ? Math.sign(x.length - y.length) : x < y ? -1 : x > y ? 1 : 0;
}

/** Date-only values check against `latestDayOnEarth` so results from ahead timezones are not rejected as future. */
function drawnAt(effective: string | undefined, now: string): string | null {
  if (effective === undefined) return null;
  if (ISO_DATE.test(effective)) {
    return isClinicalDay(effective) && effective <= latestDayOnEarth(now) ? `${effective}T00:00:00.000Z` : null;
  }
  const at = recordedAtOf(effective, now);
  return at && isClinicalDay(at) ? at : null;
}

// Core values use SI units. Other values use the catalogue unit. With a comparator, value is the bound.
type Reading = ({ core: true; metric: BloodMetric } | { core: false; metric: string }) & {
  value: number; unit: string; referenceLow: number | null; referenceHigh: number | null;
  recordedAt: string; comparator: Comparator | undefined;
};

const slotAt = (reading: Reading, recordedAt: string) => `${labRowSlot({ metricName: reading.metric, core: reading.core })}@${dayOf(recordedAt)}`;

// `held` keeps the existing draw date when the new version's date is unusable.
function readingOf(obs: Observation, now: string, held?: string): Reading | 'undated' | null {
  const q = obs.valueQuantity;
  const unit = unitOf(q);
  const metric = unit ? metricOf(obs, unit) : null;
  const recordedAt = drawnAt(obs.effectiveDateTime ?? obs.effectivePeriod?.start ?? obs.issued, now) ?? held;
  if (!metric || typeof q?.value !== 'number' || !unit) return null;
  if (!recordedAt) return 'undated';
  // FHIR's 'ad' comparator is not supported.
  if (q.comparator !== undefined && !isComparator(q.comparator)) return null;
  // Never apply the result's conversion factor to a bound in a different unit.
  const sameUnit = (b: z.infer<typeof quantity> | undefined) => {
    const bu = unitOf(b);
    return typeof b?.value === 'number' && (bu === undefined || normalizeLabUnit(bu) === normalizeLabUnit(unit)) ? b.value : null;
  };
  const range = obs.referenceRange?.[0];
  if (isBloodTestKey(metric)) {
    const stored = coreStored(metric, q.value, normalizeLabUnit(unit), sameUnit(range?.low), sameUnit(range?.high));
    if (!stored || measurementValueFault(metric, stored.value)) return null;
    return { core: true, metric, ...stored, recordedAt, comparator: q.comparator };
  }
  const entry = resolveLabCatalogEntry(metric);
  if (!entry) return null;
  const stored = toStoredLab(entry, q.value, unit, sameUnit(range?.low), sameUnit(range?.high));
  if ('ok' in stored) return null;
  return { core: false, metric: entry.key, ...stored, recordedAt, comparator: q.comparator };
}

type Row = FileLabValue;

// Where a result stands: its row or, before it has one, its first version in the delivery that could land.
type Stand = { slot: string; recordedAt: string };
const standOf = (row: Row | undefined): Stand | undefined => row && { slot: slotOfRow(row), recordedAt: row.recordedAt };

// FHIR `issued` is release time, not draw time. An amendment dated only by `issued` keeps the existing day.
function slotOfReading(obs: Observation, reading: Reading, stand: Stand | undefined): string {
  if (stand && !obs.effectiveDateTime && !obs.effectivePeriod?.start && slotAt(reading, stand.recordedAt) === stand.slot) return stand.slot;
  return slotAt(reading, reading.recordedAt);
}

function writtenBefore(a: Row, b: Row): boolean {
  const order = Math.sign(Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return order < 0 || (order === 0 && versionOrder(String(b.externalId).slice(String(b.externalId).indexOf('#') + 1), String(a.externalId)) === 1);
}

function sameContent(a: Row, b: Pick<Reading, 'value' | 'unit' | 'comparator'>): boolean {
  return sameValue(a.value, b.value) && a.unit === b.unit && comparatorOf(a).comparator === b.comparator;
}

// Never infer markers from content. Withdrawn, corrected and rejected results must stay visible in history.
export function isVersionMarker(row: Pick<Row, 'source' | 'status' | 'externalId'>): boolean {
  return row.source === 'health_records' && row.status === 'entered-in-error' && typeof row.externalId === 'string' && isMarkerId(row.externalId);
}

export function importHealthRecords(
  file: RoadmapFile, records: ClinicalRecordInput[], opts: { now: string },
): { file: RoadmapFile; counts: HealthRecordsCounts } {
  const { now } = opts;
  const counts: HealthRecordsCounts = { added: 0, corrected: 0, withdrawn: 0, alreadyInRecord: 0, notRead: 0 };
  const rows = [...file.labValues];
  const rowAt = (at: number) => {
    const row = rows[at];
    if (!row) throw new Error('Lab position needs a row');
    return row;
  };
  const externalIdAt = (at: number) => {
    const id = rowAt(at).externalId;
    if (typeof id !== 'string') throw new Error('Provider version needs an external id');
    return id;
  };
  const known = new Set<string>();
  const byIdentity = new Map<string, number[]>();
  const remember = (at: number) => {
    const { externalId } = rowAt(at);
    if (typeof externalId !== 'string') return;
    known.add(versionKeyOf(externalId));
    if (rowAt(at).source !== 'health_records' || !externalId.includes('#')) return;
    const identity = externalId.slice(0, externalId.indexOf('#'));
    const held = byIdentity.get(identity);
    if (held) held.push(at);
    else byIdentity.set(identity, [at]);
  };
  const taken = new Map<string, number>();
  rows.forEach((row, at) => {
    remember(at);
    if (isActive(row)) taken.set(slotOfRow(row), at);
  });
  let changed = false;
  const notRead = (undated = false) => {
    counts.notRead++;
    if (undated) counts.undated = (counts.undated ?? 0) + 1;
  };

  const newest = (of: number[]) => of.reduce<number | undefined>((a, b) => (a === undefined || writtenBefore(rowAt(a), rowAt(b)) ? b : a), undefined);
  const holds = (identity: string) => byIdentity.get(identity)?.some((at) => isActive(rowAt(at))) ?? false;
  const wants = (identity: string, versions: Read[]) => {
    const mine = byIdentity.get(identity) ?? [];
    const prior = newest(mine);
    // A version the loop below skips has no say in which result takes a day.
    const unread = versions.filter(({ obs }) => {
      const version = versionOf(obs);
      return !known.has(`${identity}#${version}`) && !mine.some((at) => isStale(version, externalIdAt(at), obs.status === 'entered-in-error'));
    });
    return wantedDay(unread, standOf(prior === undefined ? undefined : rowAt(prior)), now);
  };
  const places: number[] = [];
  const firsts = new Map<string, Stand>();
  for (const { identity, obs, place } of parsedInOrder(records, holds, wants)) {
    if (!obs) { notRead(); continue; }
    const version = versionOf(obs);
    const externalId = `${identity}#${version}`;
    const withdrawal = obs.status === 'entered-in-error';
    const mine = byIdentity.get(identity) ?? [];
    const active = mine.find((at) => isActive(rowAt(at)));
    const withdraw = (at: number) => {
      rows[at] = { ...rowAt(at), status: 'entered-in-error' };
      taken.delete(slotOfRow(rowAt(at)));
      counts.withdrawn++;
      changed = true;
    };
    // A known withdrawal still withdraws an active copy resurrected by merge, unless that copy is newer.
    if (known.has(externalId)) {
      if (withdrawal && active !== undefined && versionOrder(version, externalIdAt(active)) !== -1) withdraw(active);
      else counts.alreadyInRecord++;
      continue;
    }
    if (mine.some((at) => isStale(version, externalIdAt(at), withdrawal))) { counts.alreadyInRecord++; continue; }
    const current = active ?? newest(mine);
    const mark = (reading?: Reading) => {
      if (current === undefined) throw new Error('Version marker needs a prior row');
      const prior = rowAt(current);
      const { comparator: _old, ...base } = prior;
      const content = reading
        ? { value: reading.value, unit: reading.unit, referenceLow: reading.referenceLow, referenceHigh: reading.referenceHigh, ...comparatorOf(reading) }
        : comparatorOf(prior);
      rows.push({ ...base, ...content, id: newId(), status: 'entered-in-error', createdAt: now, source: 'health_records', correctsId: null, externalId: `${externalId}|${MARKER}` });
      remember(rows.length - 1);
      places.push(place);
      changed = true;
    };

    if (withdrawal) {
      if (current === undefined) { notRead(); continue; }
      if (active !== undefined) withdraw(active);
      else counts.alreadyInRecord++;
      mark();
      continue;
    }
    if (!LANDS.has(obs.status)) { notRead(); continue; }

    const established = current === undefined ? undefined : rows[current];
    const stand = standOf(established) ?? firsts.get(identity);
    const reading = readingOf(obs, now, stand?.recordedAt);
    if (reading === 'undated') { notRead(true); continue; }
    if (!reading) { notRead(); continue; }

    const slot = slotOfReading(obs, reading, stand);
    if (!stand) firsts.set(identity, { slot, recordedAt: reading.recordedAt });
    if (established && slotOfRow(established) !== slot) { notRead(); continue; }
    const labWithdrew = active === undefined && established !== undefined && isMarkerId(String(established.externalId))
      && versionPartsOf(String(established.externalId))?.[2] === 'entered-in-error';
    const held = active ?? taken.get(slot);
    const old = held === undefined ? undefined : rows[held];
    const landed = newest(mine.filter((at) => !isMarkerId(externalIdAt(at))));
    const copies = new Set(mine.filter((at) => landed !== undefined && externalIdAt(at) === externalIdAt(landed)).map((at) => rowAt(at).id));
    // Two devices can give one version different row ids. A correction chain to any such copy counts as a user edit.
    const lostMerge = established !== undefined && active === undefined && old !== undefined && !correctsRow(rows, old, copies);
    // For unchanged content, preserve the person's edit or rejection. A lab withdrawal can be reversed at the same value.
    if (established && !labWithdrew && !lostMerge && sameContent(established, reading)) { mark(reading); counts.alreadyInRecord++; continue; }
    // Another Health Records source keeps its slot.
    if (old && active === undefined && old.source === 'health_records') { counts.alreadyInRecord++; continue; }
    if (old && sameContent(old, reading)) { if (lostMerge) mark(reading); counts.alreadyInRecord++; continue; }
    let correctsId: string | null = null;
    let recordedAt = slot === slotAt(reading, reading.recordedAt) ? reading.recordedAt : stand!.recordedAt;
    // A FHIR correction can replace a typed or uploaded value for the same test and day.
    if (held !== undefined && old) {
      rows[held] = { ...old, status: 'entered-in-error' };
      correctsId = old.id;
      recordedAt = old.recordedAt;
    }

    const { core, metric, unit, value, referenceLow, referenceHigh } = reading;
    const row = { id: newId(), value, referenceLow, referenceHigh, recordedAt, createdAt: now, source: 'health_records' as const, correctsId, ...comparatorOf(reading) };
    rows.push(core ? { ...createCoreRow({ ...row, metric }), externalId } : createLabValue({ ...row, metricName: metric, unit, externalId }));
    remember(rows.length - 1);
    places.push(place);
    taken.set(slot, rows.length - 1);
    if (correctsId) counts.corrected++;
    else counts.added++;
    changed = true;
  }

  // Keep new results in the delivery's order, as the import page lists them.
  const added = rows.splice(file.labValues.length).map((row, i) => ({ row, place: places[i] ?? 0 })).sort((a, b) => a.place - b.place);
  return { file: changed ? stampUpdatedAt({ ...file, labValues: [...rows, ...added.map(({ row }) => row)] }, now) : file, counts };
}

function correctsRow(rows: readonly Row[], row: Row, ids: ReadonlySet<string>): boolean {
  const seen = new Set<string>();
  for (let at: Row | undefined = row; at?.correctsId && !seen.has(at.id);) {
    if (ids.has(at.correctsId)) return true;
    seen.add(at.id);
    const next: string = at.correctsId;
    at = rows.find((r) => r.id === next);
  }
  return false;
}

type Read = { identity: string; obs: Observation };
const stampOf = ({ obs }: Read) => Date.parse(obs.meta?.lastUpdated ?? '');

// The day a result takes is its first version's, and its draw time the newest one given for that day.
// It is gone when a withdrawal is the last of its versions that changes anything: a cancelled one after it does not.
// Infinity means no draw time: only a date, only `issued`, or exactly midnight as written, which can stand for a date alone.
function wantedDay(versions: Read[], stand: Stand | undefined, now: string): { day: string | undefined; drawn: number; stamp: number; gone: boolean } {
  let day: string | undefined;
  let drawn = Infinity;
  let stamp = 0;
  let gone = false;
  for (const version of versions) {
    const { obs } = version;
    if (obs.status === 'entered-in-error') gone = true;
    const reading = LANDS.has(obs.status) ? readingOf(obs, now, stand?.recordedAt) : null;
    if (!reading || reading === 'undated') continue;
    const slot = slotOfReading(obs, reading, stand);
    stand ??= { slot, recordedAt: reading.recordedAt };
    if (slot !== stand.slot) continue;
    day = slot;
    gone = false;
    stamp = Math.max(stamp, stampOf(version) || 0);
    const effective = obs.effectiveDateTime ?? obs.effectivePeriod?.start;
    const at = effective && !/^[\d-]{10}($|T00:00:00(?!\.\d*[1-9]))/.test(effective) ? drawnAt(effective, now) : null;
    if (at) drawn = Date.parse(at);
  }
  return { day, drawn, stamp, gone };
}

// A delivery is a set. Read each result's versions together, results that hold a day first, so a day given up is free for the others.
// The latest draw goes first. Pairs cannot each choose a key, since three results could go round in a circle:
// one result without a draw time sends its whole day to `lastUpdated`. A withdrawn result does not count,
// and is read before the others, so it cannot take a typed value away after them.
// `place` is the result's position in the delivery.
function parsedInOrder(
  records: ClinicalRecordInput[], holds: (identity: string) => boolean, wants: (identity: string, versions: Read[]) => ReturnType<typeof wantedDay>,
): Array<(Read | { identity: null; obs: null }) & { place: number }> {
  const unread: Array<{ identity: null; obs: null; place: number }> = [];
  const groups = new Map<string, Read[]>();
  for (const result of records.flatMap(recordResults)) {
    if (!result.obs) { unread.push({ ...result, place: 0 }); continue; }
    const versions = groups.get(result.identity);
    if (versions) versions.push(result);
    else groups.set(result.identity, [result]);
  }
  const results = [...groups].map(([identity, found], place) => {
    const versions = oldestFirst(found);
    return { identity, versions, place, held: Number(holds(identity)), ...wants(identity, versions) };
  });
  const byUpdate = new Set(results.flatMap(({ gone, day, drawn }) => (drawn === Infinity && !gone ? [day] : [])));
  const drawOf = ({ gone, day, drawn }: (typeof results)[number]) => (gone ? Infinity : byUpdate.has(day) ? 0 : drawn);
  results.sort((a, b) => b.held - a.held || drawOf(b) - drawOf(a) || b.stamp - a.stamp || cmpStr(a.identity, b.identity));
  return [...unread, ...results.flatMap(({ versions, place }) => versions.map((v) => ({ ...v, place })))];
}

// Versions without one common order keep the delivery's order.
function oldestFirst(versions: Read[]): Read[] {
  const undated = versions.filter((v) => Number.isNaN(stampOf(v)));
  if (undated.length && (undated.length < versions.length || undated.some(({ obs }) => !/^\d+$/.test(obs.meta?.versionId ?? '')))) return versions;
  const withdraws = ({ obs }: Read) => Number(obs.status === 'entered-in-error');
  return versions.sort((a, b) => versionOrder(versionOf(a.obs), `#${versionOf(b.obs)}`) || withdraws(a) - withdraws(b));
}
