import { monthYearOfDay, shortDay } from './chart-days';
import { compareDigits } from './health-records-import';
import { parseMedication } from './health-records-medication-fhir';
import type { FileMedicationRecord as Row, RoadmapFile } from './roadmap-file';
import { stampUpdatedAt } from './record-edits';
import { cmpStr, localDay, stampInstant } from './record-time';

export const identityOf = (r: Row) => JSON.stringify([r.sourceId, r.resourceType, r.fhirId]);
export const instant = (s: string | null) =>
  s && /T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s) ? stampInstant(s) : NaN;

// A timestamp on just one side leaves order unknown. Never use import time to settle it.
export function succeeds(a: Row, b: Row): boolean {
  if (a.lastUpdated || b.lastUpdated) {
    const x = instant(a.lastUpdated), y = instant(b.lastUpdated);
    if (x !== y) return x > y;
    const fraction = (s: string) => (s.match(/\.(\d+)/)?.[1] ?? '').padEnd(64, '0');
    return fraction(a.lastUpdated!) > fraction(b.lastUpdated!);
  }
  const x = a.versionId ?? '', y = b.versionId ?? '';
  return /^\d+$/.test(x) && /^\d+$/.test(y) && compareDigits(x, y) > 0;
}

export function latest(rows: Row[]): Row[] {
  return rows.filter((r) => !rows.some((other) => succeeds(other, r)));
}

// A merge must retain every root. Collapse external copies only here and in the derived view.
export function histories(rows: Row[]): Row[][] {
  const versions = new Map<string, Row>();
  for (const r of rows) {
    const held = versions.get(r.externalId);
    const chosen = held && held.id < r.id ? held : r;
    versions.set(r.externalId, held?.status === 'entered-in-error' || r.status === 'entered-in-error'
      ? { ...chosen, status: 'entered-in-error' } : chosen);
  }
  const groups = new Map<string, Row[]>();
  for (const row of versions.values()) {
    const key = identityOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

export function importHealthRecordMedications(file: RoadmapFile, batch: unknown, { now }: { now: string }) {
  const counts = { medicines: 0, added: 0, alreadyInRecord: 0, withdrawn: 0, notRead: 0 };
  let skippedDetail = 0;
  const known = new Set(file.medicationRecords.map((r) => r.externalId));
  const fresh = new Set<string>();
  const rows = [...file.medicationRecords];
  for (const raw of Array.isArray(batch) ? batch : [null]) {
    const row = parseMedication(raw, now, file.meta.eraseEpoch ?? 0);
    if (!row) { counts.notRead++; continue; }
    skippedDetail += Number(row.directions.find((d) => d.path === 'skippedDetail')?.value ?? 0);
    if (known.has(row.externalId)) { counts.alreadyInRecord++; continue; }
    known.add(row.externalId);
    fresh.add(row.externalId);
    rows.push(row);
    if (row.providerStatus === 'entered-in-error') counts.withdrawn++;
    else counts.added++;
  }
  // Count renewals as the same medicine, as the list does.
  counts.medicines = new Set(rows.filter((r) => fresh.has(r.externalId) && r.providerStatus !== 'entered-in-error').map(groupKey)).size;
  const errors = new Set<string>();
  const links = new Map<string, string>();
  for (const group of histories(rows)) {
    for (const row of group) {
      if (row.status === 'entered-in-error' || group.some((other) => succeeds(other, row))) errors.add(row.externalId);
      if (!fresh.has(row.externalId)) continue;
      const prior = latest(group.filter((other) => succeeds(row, other)));
      if (prior.length === 1 && prior[0]) links.set(row.externalId, prior[0].id);
    }
  }
  let changed = fresh.size > 0;
  const medicationRecords = rows.map((r): Row => {
    const status = errors.has(r.externalId) ? 'entered-in-error' : r.status;
    const correctsId = links.get(r.externalId) ?? r.correctsId;
    if (status === r.status && correctsId === r.correctsId) return r;
    changed = true;
    return { ...r, status, correctsId };
  });
  // The caller must retain `incomplete` until a complete reread.
  // The file has no durable read/anchor state.
  return {
    file: changed ? stampUpdatedAt({ ...file, medicationRecords }, now) : file,
    counts: { ...counts, ...(skippedDetail ? { skippedDetail } : {}) }, incomplete: counts.notRead > 0 || skippedDetail > 0,
  };
}

export const missing = 'Not supplied';
const dateLabels: Record<string, string> = {
  dateWritten: 'Prescribed', dateEnded: 'Ended', authoredOn: 'Prescribed', whenHandedOver: 'Supplied',
  whenPrepared: 'Prepared', dateAsserted: 'Recorded', effectiveDateTime: 'From',
  'effectivePeriod.start': 'From', 'effectivePeriod.end': 'Until',
  'dispenseRequest.validityPeriod.start': 'Valid from', 'dispenseRequest.validityPeriod.end': 'Valid until',
};

const kinds = {
  MedicationOrder: 'Prescription', MedicationRequest: 'Prescription', MedicationStatement: 'Reported', MedicationDispense: 'Supplied',
};

function statusText(status: string | null) {
  if (!status || status === 'unknown') return 'Status not given';
  if (status === 'entered-in-error') return 'Withdrawn';
  if (status === 'intended') return 'Planned';
  return (status.charAt(0).toUpperCase() + status.slice(1)).replace(/-/g, ' ');
}

// Keep the provider's calendar day even for timestamps with a different offset.
function dateText(value: string) {
  if (/^\d{4}$/.test(value)) return value;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return monthYearOfDay(value + '-01', 'en-GB');
  const day = /^(\d{4}-\d\d-\d\d)(?:T|$)/.exec(value)?.[1];
  if (!day || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return missing;
  return shortDay(day, 'en-GB');
}

export function current(r: Row, now: string): boolean {
  if (r.status !== 'active' || r.providerStatus !== 'active' ||
    r.qualifiers.some((q) => ['wasNotTaken', 'doNotPerform'].includes(q.path) && q.value === true)) return false;
  return !r.dates.some(({ path, value }) => {
    if (path !== 'dateEnded' && !path.endsWith('.end') && !path.endsWith('.start')) return false;
    const s = String(value);
    const start = path.endsWith('.start');
    if (/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(s) ||
      (/^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(stampInstant(s)))) {
      // At the provider's precision, equality includes the entire local period.
      const period = localDay(now).slice(0, s.length);
      return start ? s > period : s < period;
    }
    const at = instant(s);
    return !Number.isFinite(at) || (start ? at > stampInstant(now) : at <= stampInstant(now));
  });
}

function directionsOf(r: Row): string {
  const parts: string[] = [];
  const fields = new Map(r.directions.map(({ path, value }) => [path, value]));
  for (const [path, value] of fields) {
    const base = path.slice(0, path.lastIndexOf('.') + 1);
    const get = (key: string) => fields.get(base + key);
    if (path === 'skippedDetail') parts.push('Details skipped: ' + value);
    else if (path.endsWith('.unreadable')) parts.push('Instruction unavailable');
    else if (path.endsWith('.patientInstruction')) parts.push(String(value));
    else if (path.endsWith('.value')) {
      const label = path.includes('.maxDosePerPeriod.numerator.') ? 'Maximum '
        : /\.low\./.test(path) ? 'From ' : /\.high\./.test(path) ? 'To ' : /\.denominator\./.test(path) ? 'per ' : '';
      parts.push(label + [get('comparator'), value, get('unit') ?? get('code')].filter((v) => v != null).join(' '));
    } else if (path.endsWith('.frequency')) {
      const unit = get('periodUnit') ?? get('periodUnits');
      const period = get('period');
      parts.push(value === 1 && period === 1 && unit === 'd' && !get('frequencyMax') && !get('periodMax')
        ? 'once daily' : [value, 'times', period && 'per', period, unit].filter(Boolean).join(' '));
    } else if (path.endsWith('.asNeededBoolean')) parts.push(value ? 'As needed' : 'Not as needed');
    else if (/\.(text|display)$/.test(path)) parts.push((path.includes('asNeeded') ? 'As needed for ' : '') + value);
    else if (/\.period(Units?)?$/.test(path) && get('frequency') !== undefined) continue;
    else if (!/\.(system|unit|code|comparator)$/.test(path)) parts.push(path.slice(base.length) + ' ' + value);
    else if (path.endsWith('.code') && !get('display') && get('value') === undefined) parts.push(String(value));
  }
  return parts.join(', ') || missing;
}

function groupKey(r: Row) {
  const pairs = new Set(r.codes.flatMap((c) => c.system && c.code ? [JSON.stringify([c.system, c.code])] : []));
  return pairs.size ? 'codes:' + JSON.stringify([...pairs].sort()) : r.displayName ? 'name:' + r.displayName : 'identity:' + identityOf(r);
}

export function medicationList(file: RoadmapFile, now: string) {
  const lines = histories(file.medicationRecords).flatMap((history) => {
    const heads = latest(history);
    return heads.map((row) => {
      const withdrawn = row.providerStatus === 'entered-in-error';
      const unclear = heads.length !== 1 || (!withdrawn && row.status === 'entered-in-error');
      const prior = latest(history.filter((v) => v.displayName && succeeds(row, v)));
      const context = withdrawn && !row.displayName && prior.length === 1 && prior[0] ? prior[0] : row;
      const dates = row.dates.map((d) => (dateLabels[d.path] ?? d.path) + ' ' + dateText(String(d.value)));
      if (withdrawn && row.lastUpdated) dates.unshift('Withdrawn ' + dateText(row.lastUpdated));
      return {
        row, context, unclear, withdrawn, current: !unclear && current(row, now), group: groupKey(context),
        displayName: context.displayName ?? missing, directions: directionsOf(row),
        kind: kinds[row.resourceType], providerStatus: statusText(row.providerStatus), date: dates.join(', ') || missing,
        note: unclear ? 'Order unclear' : withdrawn ? 'Withdrawn' : null,
      };
    });
  }).sort((a, b) => cmpStr(a.group, b.group) || cmpStr(a.displayName, b.displayName) || cmpStr(a.row.externalId, b.row.externalId));
  function section(active: boolean) {
    const groups = new Map<string, typeof lines>();
    for (const line of lines) if (line.current === active) {
      const group = groups.get(line.group);
      if (group) group.push(line);
      else groups.set(line.group, [line]);
    }
    return [...groups.values()];
  }
  return { current: section(true), past: section(false) };
}
