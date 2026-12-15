import { createEmptyFile, type FileMedicationRecord, type FileMedicationDecision, type RoadmapFile } from './roadmap-file';

export const ctx = { deviceId: 'phone', now: '2026-08-01T12:00:00.000Z' };
export const provider: FileMedicationRecord = {
  id: 'r1', createdAt: ctx.now, source: 'health_records', status: 'active', correctsId: null,
  externalId: 'version-a', sourceId: 'provider-marker', resourceType: 'MedicationStatement',
  fhirId: 'a', fhirVersion: '4.0.1', lastUpdated: null, versionId: '1', displayName: 'Examplestatin 20 mg',
  codes: [{ system: null, code: 'a', display: null }], providerStatus: 'active',
  dates: [{ path: 'effectiveDateTime', value: '2026-01-01T03:00:00+12:00' }],
  directions: [{ path: 'dosage[0].text', value: 'first' }, { path: 'dosage[1].timing.repeat.frequency', value: 2 }],
  qualifiers: [{ path: 'dosage[0].asNeededBoolean', value: false }],
};
export const decision: FileMedicationDecision = {
  id: 'd1', createdAt: ctx.now, externalId: provider.externalId, medicationKey: 'decision-marker', action: 'dismissed',
};

export function versionFive(): RoadmapFile {
  const file = createEmptyFile(ctx);
  Object.assign(file.profile, { sex: 'male', heightCm: 178, birthYear: 1970, birthMonth: 4, unitSystem: 'si' });
  return { ...file, schemaVersion: 5, medicationRecords: [structuredClone(provider)], medicationDecisions: [{ ...decision }] };
}

// A second device adds a copy with a different id for the same external version.
export function concurrentRows() {
  return {
    medicationRecords: [{ ...provider, id: 'r2', status: 'entered-in-error' as const }],
    medicationDecisions: [{ ...decision, id: 'd2', action: 'removed' as const }],
  };
}

export function expectedRows() {
  const other = concurrentRows();
  return { schemaVersion: 5, medicationRecords: [provider, ...other.medicationRecords], medicationDecisions: [decision, ...other.medicationDecisions] };
}

export const privateFields = /medicationRecords|medicationDecisions|provider-marker|decision-marker/;
