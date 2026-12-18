import { createCoreRow } from './blood-tests';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';

export const CTX = { deviceId: 'us31_test', now: '2026-09-01T09:00:00Z' };
export const NOW = '2026-09-01T09:00:00Z';

export function base(): RoadmapFile {
  const file = createEmptyFile(CTX);
  Object.assign(file.profile, { sex: 'male', birthYear: 1971, heightCm: 178, unitSystem: 'si' });
  // An LDL, stored as every blood test is: a core row in labValues (US-66 AC1).
  file.labValues.push(createCoreRow({
    id: 'm1', metric: 'ldl', value: 3.4, recordedAt: '2026-07-14',
    createdAt: '2026-07-14T08:00:00Z', source: 'lab_import',
  }));
  file.labValues.push({
    id: 'l1', metricName: 'ferritin', value: 210, unit: 'ug/L', referenceLow: null, referenceHigh: null,
    recordedAt: '2026-07-14', createdAt: '2026-07-14T08:00:00Z', source: 'lab_import',
    status: 'active', correctsId: null,
  });
  return file;
}

/** The success branch, or a failed expectation naming why it was rejected. */
export function ok<T>(result: { ok: true; file: RoadmapFile; row: T } | { ok: false; message: string }) {
  if (!result.ok) throw new Error(`expected success, got rejection: ${result.message}`);
  return result;
}
