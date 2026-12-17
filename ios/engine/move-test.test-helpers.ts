import { createCoreRow } from '../../packages/health-core/src/blood-tests';
import { createEmptyFile, createMeasurement } from '../../packages/health-core/src/roadmap-file';

export const from = '2024-03-12';
export const to = '2024-02-21';
export const context = {
  now: '2026-10-21T08:00:00.000Z', deviceId: 'phone', units: 'si', lpaUnit: 'nmol/L', choicesJson: '{}', keptIds: [],
};
export const preview = { ...context, kind: 'preview', from, to };
export const move = { ...preview, kind: 'move', expectedIds: ['a'], keep: {}, epoch: 0, erase: '', target: 'phone' };

export function draw(held?: number) {
  const file = createEmptyFile(context);
  file.schemaVersion = 5;
  const createdAt = context.now;
  file.measurements.push(createMeasurement({ id: 'v', metricType: 'weight', recordedAt: from, value: 80, createdAt }));
  file.labValues.push(createCoreRow({ id: 'a', metric: 'ldl', value: 3.2, recordedAt: from, createdAt }));
  if (held) file.labValues.push(createCoreRow({ id: 'b', metric: 'ldl', value: held, recordedAt: to, createdAt }));
  return file;
}

export function reportDraw() {
  const file = draw(2.9);
  file.documents.push({ id: 'd', title: 'Labs', type: 'pathology_report', date: from,
    fileRef: '', contentHash: '', mimeType: '', extractedText: '', addedAt: context.now });
  return file;
}
