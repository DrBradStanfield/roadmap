import { labSlotKey } from './lab-catalog';
import { baseIdOf } from './merge-fields';
import { CORE_BLOOD_UNITS, type BloodMetric, type FileLabValue } from './roadmap-file';

// A fold row's id must be the printed row's id plus this suffix on every device.
export const CORE_SUFFIX = '#core';

// Own keys only. `__proto__` is not a test.
export function isBloodTestKey(key: unknown): key is BloodMetric {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(CORE_BLOOD_UNITS, key);
}

export function isCoreRow<T extends { core?: unknown; metricName?: unknown }>(row: T): row is T & { core: true; metricName: BloodMetric } {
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
  if (!isCoreRow(r) || 'metricType' in r || r.unit !== CORE_BLOOD_UNITS[r.metricName]
    || r.referenceLow !== null || r.referenceHigh !== null) return row;
  const { metricName, unit: _unit, referenceLow: _low, referenceHigh: _high, core: _core, ...rest } = r;
  return { ...rest, metricType: metricName };
}

