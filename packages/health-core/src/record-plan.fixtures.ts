/**
 * Test-only: the records the record plan's tests run (US-77 AC3, AC4). The golden records are the parity
 * fixtures and the hand-built record of blood-table.fixtures.ts, plus a few for the kidney step, the units, a
 * missing sex or age, and saved document fields. The grid crosses kidney readings with ages and sexes.
 * Synthetic data only.
 */
import { goldenRecords } from './blood-table.fixtures';
import { createEmptyFile, createLabValue, createMeasurement, type FileDocument, type RoadmapFile } from './roadmap-file';
import type { Comparator } from './lab-limits';

const EGFR_UNIT = 'mL/min/1.73m²';

/** An adult with height, weight and blood pressure and no waist, eGFR or creatinine. */
export function baseRecord(profile: Partial<RoadmapFile['profile']> = {}): RoadmapFile {
  const file = createEmptyFile({ deviceId: 'record-plan', now: '2026-09-01T00:00:00Z' });
  file.profile = { ...file.profile, sex: 'male', birthYear: 1970, birthMonth: 4, heightCm: 178, unitSystem: 'si', ...profile };
  file.measurements = [
    createMeasurement({ id: 'w', metricType: 'weight', value: 84, recordedAt: '2026-08-01', createdAt: '2026-08-01T08:00:00Z' }),
    createMeasurement({ id: 's', metricType: 'systolic_bp', value: 128, recordedAt: '2026-08-01', createdAt: '2026-08-01T08:00:00Z' }),
    createMeasurement({ id: 'd', metricType: 'diastolic_bp', value: 80, recordedAt: '2026-08-01', createdAt: '2026-08-01T08:00:00Z' }),
  ];
  return file;
}

/** A record with a blood pressure pair in place of the base one. */
export function withBp(file: RoadmapFile, sys: number, dia: number): RoadmapFile {
  return {
    ...file,
    measurements: [
      ...file.measurements.filter((m) => m.metricType !== 'systolic_bp' && m.metricType !== 'diastolic_bp'),
      createMeasurement({ id: `s${sys}`, metricType: 'systolic_bp', value: sys, recordedAt: '2026-09-01', createdAt: '2026-09-01T08:00:00Z' }),
      createMeasurement({ id: `d${dia}`, metricType: 'diastolic_bp', value: dia, recordedAt: '2026-09-01', createdAt: '2026-09-01T08:00:00Z' }),
    ],
  };
}

/** The record with a lab-printed eGFR, exact or as a limit. */
export function addLabEgfr(file: RoadmapFile, value: number, comparator?: Comparator): RoadmapFile {
  return { ...file, labValues: [...file.labValues, createLabValue({ id: `egfr-${comparator ?? ''}${value}`, metricName: 'egfr', value, unit: EGFR_UNIT, recordedAt: '2026-07-01', createdAt: '2026-07-01T08:00:00Z', ...(comparator ? { comparator } : {}) })] };
}

/** The record with a creatinine (µmol/L), the eGFR then worked out from it. */
export function addCreatinine(file: RoadmapFile, value: number, comparator?: Comparator): RoadmapFile {
  return { ...file, measurements: [...file.measurements, createMeasurement({ id: `cr-${value}`, metricType: 'creatinine', value, recordedAt: '2026-08-15', createdAt: '2026-08-15T08:00:00Z', ...(comparator ? { comparator } : {}) })] };
}

/** Saved uploads whose metadata holds every extracted field: diagnoses, findings, medicines mentioned, a pathology result, a screening type. */
export function withDocumentFields(file: RoadmapFile, fields: boolean): RoadmapFile {
  const doc = (id: string, type: FileDocument['type'], metadata: Record<string, unknown>): FileDocument => ({
    id, title: `Document ${id}`, type, date: '2026-06-01', fileRef: '', contentHash: '', mimeType: '', extractedText: 'Synthetic text.',
    addedAt: '2026-06-02T08:00:00Z', metadata: { provider: 'Dr Example', ...(fields ? metadata : {}) },
  });
  return {
    ...file,
    documents: [
      doc('letter', 'clinic_letter', { diagnoses: ['Example condition'], medicationsMentioned: ['Example medicine'] }),
      doc('scan', 'scan_result', { scanType: 'colonoscopy', findings: 'Example finding.', screeningType: 'colorectal' }),
      doc('path', 'pathology_report', { specimenType: 'biopsy', site: 'colon', result: 'malignant' }),
    ],
  };
}

/** name → raw record: the golden records plus the record plan's own. */
export function recordGoldenRecords(): Record<string, unknown> {
  const raw = (file: RoadmapFile) => JSON.parse(JSON.stringify(file)) as unknown;
  return {
    ...goldenRecords(),
    'egfr-lab-50': raw(addLabEgfr(baseRecord(), 50)),
    'egfr-lab-40': raw(addLabEgfr(baseRecord(), 40)),
    'egfr-lab-limit-over-45': raw(addLabEgfr(baseRecord(), 45, '>')),
    'egfr-from-creatinine-high': raw(addCreatinine(baseRecord(), 160)),
    'conventional-units': raw(baseRecord({ unitSystem: 'conventional' })),
    'no-sex': raw(baseRecord({ sex: undefined })),
    'no-birth-year': raw(baseRecord({ birthYear: undefined, birthMonth: undefined })),
    'document-fields': raw(withDocumentFields(baseRecord(), true)),
  };
}

/** The kidney readings the grid crosses: none, lab eGFRs around each line, lab limits, creatinines. */
const KIDNEY: Array<[string, (file: RoadmapFile) => RoadmapFile]> = [
  ['no eGFR', (f) => f],
  ...[5, 14, 15, 29, 30, 44, 45, 46, 59, 60, 61, 69, 70, 90, 120].map((v): [string, (f: RoadmapFile) => RoadmapFile] => [`lab eGFR ${v}`, (f) => addLabEgfr(f, v)]),
  ...(['<', '>', '<=', '>='] as const).flatMap((c) => [44, 45, 59, 60, 90].map((v): [string, (f: RoadmapFile) => RoadmapFile] => [`lab eGFR ${c} ${v}`, (f) => addLabEgfr(f, v, c)])),
  ...[50, 80, 110, 130, 160, 200, 300, 600].map((v): [string, (f: RoadmapFile) => RoadmapFile] => [`creatinine ${v}`, (f) => addCreatinine(f, v)]),
  ['creatinine > 120', (f) => addCreatinine(f, 120, '>')],
  ['lab eGFR 50, newer creatinine 80', (f) => addCreatinine(addLabEgfr(f, 50), 80)],
];

/** The people the grid crosses them with: sexes, an unknown age, a known minor, ages either side of 18. */
const PEOPLE: Array<[string, Partial<RoadmapFile['profile']>]> = [
  ['man 56', {}],
  ['woman 41', { sex: 'female', birthYear: 1985, birthMonth: 2, heightCm: 163 }],
  ['no sex', { sex: undefined }],
  ['no birth year', { birthYear: undefined, birthMonth: undefined }],
  ['known minor', { birthYear: 2012, birthMonth: 5 }],
  ['just 18', { birthYear: 2008, birthMonth: 1 }],
  ['conventional units', { unitSystem: 'conventional' }],
];

/** name → record: every kidney reading for every person. */
export function recordGrid(): Array<[string, RoadmapFile]> {
  return PEOPLE.flatMap(([who, profile]) => KIDNEY.map(([kidney, add]): [string, RoadmapFile] => [`${who}, ${kidney}`, add(baseRecord(profile))]));
}
