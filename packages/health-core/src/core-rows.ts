import { labSlotKey } from './lab-catalog';
import { CORE_BLOOD_UNITS, type FileLabValue } from './roadmap-file';
import type { MetricType } from './units';

// A fold row's id must be the printed row's id plus this suffix on every device.
export const CORE_SUFFIX = '#core';

// Strip all trailing quarantine suffixes so repeated merges regroup under the original id.
// #si conversion ids must survive here, or a converted row merges into its parent's group.
export function baseIdOf(id: string): string {
  return id.replace(/(?:#dup-[0-9a-f]{8})+$/, '');
}

// Own keys only. `__proto__` is not a test.
export function isBloodTestKey(key: unknown): key is MetricType {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(CORE_BLOOD_UNITS, key);
}

export function isCoreRow(row: { core?: unknown; metricName?: unknown }): boolean {
  return row.core === true && isBloodTestKey(row.metricName);
}

// A fold row corrects a printed row into a core value during migration.
export function isFoldRow(row: FileLabValue): boolean {
  return isCoreRow(row) && baseIdOf(row.id).endsWith(CORE_SUFFIX);
}

// Core values and catalogue rows must never share a slot.
export function labRowSlot(row: Pick<FileLabValue, 'metricName'> & { core?: unknown }): string {
  return isCoreRow(row) ? `core:${row.metricName}` : `lab:${labSlotKey(row.metricName)}`;
}

// Hash the row as it was before the move so #dup- ids, base-id winners
// and correctsId references stay unchanged.
export function v2FormOf(row: object): object {
  const r = row as Record<string, unknown>;
  if (!isCoreRow(r) || 'metricType' in r || r.unit !== CORE_BLOOD_UNITS[r.metricName as string]
    || r.referenceLow !== null || r.referenceHigh !== null) return row;
  const { metricName, unit: _unit, referenceLow: _low, referenceHigh: _high, core: _core, ...rest } = r;
  return { ...rest, metricType: metricName };
}

