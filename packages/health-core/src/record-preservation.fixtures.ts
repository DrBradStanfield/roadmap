/**
 * Two full records for record-writes.preservation.test.ts (US-77 AC1): every
 * top-level part of the file holds data (erased rows and an older reminder
 * token included), with escalation answers, screening follow-up chains, a PSA
 * history with a correction, and document metadata. Synthetic:
 * plain ids, round numbers, an example.com address and a test token.
 */
import { provider, decision } from './medication-record.fixtures';
import { createCoreRow } from './blood-tests';
import {
  CURRENT_SCHEMA_VERSION, createLabValue, createMeasurement,
  type FieldStamped, type FileLabValue, type FileMedication, type FileScreenings, type RoadmapFile, type RoadmapProfile,
} from './roadmap-file';

const BEFORE = '2026-06-01T09:00:00.000Z';
/** The write clock of every case: later than anything the records hold. */
export const NOW = '2026-12-09T10:00:00.000Z';

/** A singleton with a stamp for every field, as a file written since field stamps began holds it. Built by
 *  hand, not through the writers, so every stamp is the same known BEFORE clock. */
function stamped<T extends object>(fields: T): T & FieldStamped {
  const stamp = { updatedAt: BEFORE, lamport: 4 };
  return { ...fields, ...stamp, fieldStamps: Object.fromEntries(Object.keys(fields).map((k) => [k, stamp])) };
}

const lab = (id: string, metric: string, value: number, recordedAt: string, more: Partial<Pick<FileLabValue, 'status' | 'correctsId' | 'source'>> = {}): FileLabValue =>
  createCoreRow({ id, metric, value, recordedAt, createdAt: `${recordedAt}T08:00:00.000Z`, ...more });

const med = (id: string, medicationKey: string, drugName: string, doseValue: number | null = null, doseUnit: string | null = null): FileMedication =>
  ({ id, medicationKey, drugName, doseValue, doseUnit, updatedAt: BEFORE, lamport: 2 });

const history = (id: string, medicationKey: string, drugName: string, doseValue: number | null, changeType: FileMedication['changeType'], updatedAt: string): FileMedication =>
  ({ id, medicationKey, drugName, doseValue, doseUnit: doseValue === null ? null : 'mg', changeType, updatedAt });

/** What both records share: vitals, labs, medicines, supplements, documents, reminders. */
function base(profile: RoadmapProfile, screenings: FileScreenings, extraLabs: FileLabValue[]): RoadmapFile {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: { createdAt: '2025-01-01T00:00:00.000Z', updatedAt: BEFORE, lastDeviceId: 'device-a', lamport: 30, eraseEpoch: 1, erasedAt: '2025-02-01T00:00:00.000Z' },
    profile,
    measurements: [
      createMeasurement({ id: 'm-weight-1', metricType: 'weight', value: 92, recordedAt: '2026-03-01', createdAt: '2026-03-01T08:00:00.000Z', status: 'entered-in-error' }),
      createMeasurement({ id: 'm-weight-2', metricType: 'weight', value: 90, recordedAt: '2026-03-01', createdAt: '2026-03-01T09:00:00.000Z', correctsId: 'm-weight-1', source: 'manual_correction' }),
      createMeasurement({ id: 'm-weight-3', metricType: 'weight', value: 88, recordedAt: '2026-05-01', createdAt: '2026-05-01T08:00:00.000Z', source: 'apple_health', externalId: 'hk-sample-1' }),
      createMeasurement({ id: 'm-waist-1', metricType: 'waist', value: 100, recordedAt: '2026-05-01', createdAt: '2026-05-01T08:00:00.000Z' }),
      createMeasurement({ id: 'm-sys-1', metricType: 'systolic_bp', value: 142, recordedAt: '2026-05-02', createdAt: '2026-05-02T08:00:00.000Z' }),
      createMeasurement({ id: 'm-dia-1', metricType: 'diastolic_bp', value: 88, recordedAt: '2026-05-02', createdAt: '2026-05-02T08:00:00.000Z' }),
    ],
    medications: [
      med('med-statin', 'statin', 'atorvastatin', 40, 'mg'),
      med('med-statin-esc', 'statin_escalation', 'not_tolerated'),
      med('med-eze', 'ezetimibe', 'ezetimibe', 10, 'mg'),
      med('med-glp1', 'glp1', 'semaglutide_injection', 1, 'mg'),
      med('med-glp1-esc', 'glp1_escalation', 'not_tolerated'),
      med('med-metformin', 'metformin', 'ir_1000'),
    ],
    medicationHistory: [
      history('mh-1', 'statin', 'atorvastatin', 20, 'started', '2025-03-01T00:00:00.000Z'),
      history('mh-2', 'statin', 'atorvastatin', 40, 'dose_changed', '2025-09-01T00:00:00.000Z'),
      history('mh-3', 'glp1', 'semaglutide_injection', 1, 'started', '2025-10-01T00:00:00.000Z'),
    ],
    supplements: [{ id: 'sup-1', supplementKey: 'omega3', supplementName: 'Omega-3', doseValue: 1000, doseUnit: 'mg', status: 'active', startedAt: '2025-04-01T00:00:00.000Z', updatedAt: BEFORE, lamport: 1 }],
    supplementHistory: [{ id: 'sh-1', supplementKey: 'omega3', supplementName: 'Omega-3', doseValue: 1000, doseUnit: 'mg', status: 'active', startedAt: '2025-04-01T00:00:00.000Z', changeType: 'started', updatedAt: '2025-04-01T00:00:00.000Z' }],
    screenings,
    medicationRecords: [structuredClone(provider)], medicationDecisions: [{ ...decision }],
    screeningHistory: [{ id: 'st-1', screening: 'colorectal', method: 'fit_annual', date: '2025-09', result: 'normal', createdAt: '2025-09-15T08:00:00.000Z', status: 'active', correctsId: null }],
    labValues: [
      lab('l-ldl-1', 'ldl', 3.4, '2026-04-01'),
      lab('l-apob-1', 'apob', 1.1, '2026-04-01'),
      lab('l-hba1c-1', 'hba1c', 44, '2026-04-01'),
      lab('l-creat-1', 'creatinine', 90, '2026-04-01'),
      createLabValue({ id: 'l-ferritin-1', metricName: 'ferritin', value: 120, unit: 'µg/L', referenceLow: 30, referenceHigh: 400, recordedAt: '2026-04-01', createdAt: '2026-04-01T08:00:00.000Z', source: 'lab_import', externalId: 'lab-system#1' }),
      ...extraLabs,
    ],
    documents: [
      {
        id: 'doc-1', title: 'Blood test April', type: 'pathology_report', date: '2026-04-01', fileRef: 'documents/doc-1.pdf',
        contentHash: 'sha256-test-hash-one', mimeType: 'application/pdf', extractedText: 'Sample report text.', addedAt: '2026-04-02T08:00:00.000Z',
        metadata: { reportDate: '2026-04-01', labName: 'Sample Lab', values: [{ name: 'ldl', value: 3.4 }] }, sourceFileName: 'april-bloods.pdf',
      },
      {
        id: 'doc-2', title: 'Clinic letter', type: 'clinic_letter', date: '2025-11-01', fileRef: '', contentHash: '', mimeType: '',
        extractedText: 'Sample letter text.', addedAt: '2025-11-02T08:00:00.000Z', metadata: { summary: 'Sample summary' }, sourceFileName: null, deleted: true,
      },
    ],
    reminderPreferences: [
      { category: 'screening_colorectal', enabled: true, updatedAt: BEFORE, lamport: 1 },
      { category: 'blood_test_lipids', enabled: false, updatedAt: BEFORE, lamport: 1 },
    ],
    recommendationSnapshots: [{ date: '2026-05-01', suggestions: [] }],
    reminderOptIn: {
      status: 'active', token: 'test-token-good', email: 'person@example.com', provider: 'google-drive', updatedAt: BEFORE, lamport: 1,
      tokens: [{ status: 'cancelled', token: 'test-token-old', email: 'person@example.com', provider: 'dropbox', updatedAt: '2025-06-01T00:00:00.000Z', lamport: 0 }],
    },
    erasedRows: { fromEpoch: 1, ids: ['erased-row-1', 'erased-row-2'] },
  };
}

/** A man of 68: colorectal chain completed with an interval, a booked lung follow-up, a DEXA follow-up not
 *  organised, PSA every year with one corrected value. */
function maleRecord(): RoadmapFile {
  const profile = stamped<Omit<RoadmapProfile, 'updatedAt'>>({
    sex: 'male', birthYear: 1958, birthMonth: 3, heightCm: 178, unitSystem: 'si', unitOverrides: { ldl: 'conventional' }, alcohol: 'drinks',
  });
  const screenings = stamped<Omit<FileScreenings, 'updatedAt'>>({
    colorectalMethod: 'colonoscopy_10yr', colorectalLastDate: '2021-05', colorectalResult: 'abnormal',
    colorectalFollowupStatus: 'completed', colorectalFollowupDate: '2022-01', colorectalFollowupIntervalYears: 3,
    lungSmokingHistory: 'former_smoker', lungPackYears: 30, lungScreening: 'annual_ldct', lungLastDate: '2025-06',
    lungResult: 'abnormal', lungFollowupStatus: 'scheduled', lungFollowupDate: '2027-01',
    prostateDiscussion: 'will_screen', prostateLastDate: '2026-04',
    dexaScreening: 'dexa_scan', dexaLastDate: '2024-02', dexaResult: 'osteoporosis', dexaFollowupStatus: 'not_organized',
  });
  return base(profile, screenings, [
    lab('l-psa-1', 'psa', 3.1, '2024-04-01'),
    lab('l-psa-2', 'psa', 9.9, '2025-04-01', { status: 'entered-in-error' }),
    lab('l-psa-3', 'psa', 3.6, '2025-04-01', { correctsId: 'l-psa-2', source: 'manual_correction' }),
    lab('l-psa-4', 'psa', 4.4, '2026-04-01'),
  ]);
}

/** A woman of 56: a booked breast follow-up, cervical normal, endometrial answered, a current smoker not yet
 *  screened, DEXA osteopenia. */
function femaleRecord(): RoadmapFile {
  const profile = stamped<Omit<RoadmapProfile, 'updatedAt'>>({ sex: 'female', birthYear: 1970, birthMonth: 8, heightCm: 165, unitSystem: 'conventional', lpaUnit: 'nmol/L' });
  const screenings = stamped<Omit<FileScreenings, 'updatedAt'>>({
    colorectalMethod: 'fit_annual', colorectalLastDate: '2026-02', colorectalResult: 'normal',
    breastFrequency: 'annual', breastLastDate: '2026-01', breastResult: 'abnormal', breastFollowupStatus: 'scheduled', breastFollowupDate: '2027-02',
    cervicalMethod: 'hpv_every_5yr', cervicalLastDate: '2023-03', cervicalResult: 'normal',
    lungSmokingHistory: 'current_smoker', lungPackYears: 25, lungScreening: 'not_yet_started',
    endometrialDiscussion: 'discussed', endometrialAbnormalBleeding: 'no',
    dexaScreening: 'dexa_scan', dexaLastDate: '2025-08', dexaResult: 'osteopenia',
  });
  return base(profile, screenings, [lab('l-lpa-1', 'lpa', 150, '2025-04-01')]);
}

export const RECORDS = { male: maleRecord, female: femaleRecord } as const;
