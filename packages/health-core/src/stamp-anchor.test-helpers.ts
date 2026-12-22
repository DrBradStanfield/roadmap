/**
 * Check the record parsed from the raw write, before migration clamps stamps to `meta.updatedAt`.
 * A clamped stamp can lose a tie it should have won.
 */
import { createCoreRow } from './blood-tests';
import { stampInstant } from './merge';
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';
import { setReminderRow, setScreening, stampProfile, upsertMedication, upsertSupplement } from './state-edits';

export function stampedRecord(at: string): RoadmapFile {
  let file = createEmptyFile({ deviceId: 'synthetic', now: at });
  file = stampProfile(file, { sex: 'male', birthYear: 1971, birthMonth: 4, heightCm: 178, unitSystem: 'si' }, at);
  file = setScreening(file, 'colorectal_method', 'fit_annual', at);
  file = upsertMedication(file, { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' }, at).file;
  file = upsertSupplement(file, { supplementKey: 'vitamin_d', supplementName: 'Vitamin D', doseValue: 1000, doseUnit: 'IU', status: 'active' }, at).file;
  file = setReminderRow(file, { status: 'active', token: 'test-token-good', email: 'a@example.com', provider: 'dropbox' }, at);
  file.reminderPreferences.push({ category: 'blood_test', enabled: false, updatedAt: at, lamport: 0 });
  file.measurements.push(createMeasurement({ id: 'w1', metricType: 'weight', value: 82, recordedAt: '2026-08-20', createdAt: at }));
  file.labValues.push(createCoreRow({ id: 'l1', metric: 'ldl', value: 3.4, recordedAt: '2026-08-20', createdAt: at, source: 'lab_import' }));
  return file;
}

// Only updatedAt is clamped. Immutable createdAt and addedAt clocks do not count.
export function stampsAheadOfMeta(record: unknown): string[] {
  const meta = (record as { meta?: { updatedAt?: unknown } } | null)?.meta;
  const anchor = stampInstant(meta?.updatedAt);
  if (Number.isNaN(anchor)) return ['meta.updatedAt'];
  const ahead: string[] = [];
  const walk = (value: unknown, path: string): void => {
    if (Array.isArray(value)) return value.forEach((item, i) => walk(item, `${path}[${i}]`));
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const at = path ? `${path}.${key}` : key;
      if (at === 'meta') continue;
      if (key === 'updatedAt' && stampInstant(child) > anchor) ahead.push(at);
      walk(child, at);
    }
  };
  walk(record, '');
  return ahead;
}

/** Tests should assert this is > 0 so a writer with no stamps cannot pass vacuously. */
export function stampCount(record: unknown): number {
  let count = 0;
  const walk = (value: unknown, path: string): void => {
    if (Array.isArray(value)) return value.forEach((item) => walk(item, path));
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (path === '' && key === 'meta') continue;
      if (key === 'updatedAt') count += 1;
      walk(child, `${path}.${key}`);
    }
  };
  walk(record, '');
  return count;
}
