// US-78. Provider versions and review choices stay separate from plan answers.
type Coding = { system: string | null, code: string | null, display: string | null };
type Detail = { path: string, value: string | number | boolean };

export interface FileMedicationRecord {
  id: string;
  createdAt: string;
  source: 'health_records';
  status: 'active' | 'entered-in-error';
  correctsId: string | null;
  externalId: string;
  sourceId: string;
  resourceType: 'MedicationStatement' | 'MedicationRequest' | 'MedicationOrder' | 'MedicationDispense';
  fhirId: string;
  fhirVersion: string;
  lastUpdated: string | null;
  versionId: string | null;
  displayName: string | null;
  codes: Coding[];
  providerStatus: string | null;
  dates: Detail[];
  directions: Detail[];
  qualifiers: Detail[];
}

export interface FileMedicationDecision {
  id: string;
  createdAt: string;
  externalId: string;
  medicationKey: string;
  action: 'confirmed' | 'kept' | 'stopped' | 'dismissed' | 'removed';
}
