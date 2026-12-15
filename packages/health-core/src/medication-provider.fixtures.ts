import { createEmptyFile } from './roadmap-file';
import { importHealthRecordMedications } from './health-records-medications';

export const now = '2026-12-14T00:00:00Z';
export const ctx = { now, recordId: 'fiction', incomplete: false };
export const empty = () => createEmptyFile({ now, deviceId: 'fiction' });
export function sample(name = 'Lipitor', patch: Record<string, unknown> = {}, resourceType = 'MedicationRequest',
  fhirVersion = '4.0.1', sourceId = 'fiction') {
  return { resourceType, fhirVersion, sourceId, json: JSON.stringify({
    id: 'fiction', resourceType, status: 'active', intent: resourceType === 'MedicationRequest' ? 'order' : undefined,
    medicationCodeableConcept: { text: name }, subject: { display: 'fictional subject' }, ...patch,
  }) };
}
export const read = (...batch: unknown[]) => importHealthRecordMedications(empty(), batch, ctx).file;
export const version = (versionId: string, patch = {}, name = 'Lipitor') => sample(name, { meta: { versionId }, ...patch });
