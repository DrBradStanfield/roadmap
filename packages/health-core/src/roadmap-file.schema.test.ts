/**
 * US-29 — the published record-file schema must describe the file the app
 * actually writes. docs/health-roadmap-file.schema.json is what third-party
 * agents read, so it is only useful if a record built through the REAL code
 * paths (createEmptyFile → createMeasurement → mergeFiles → migrateFile,
 * JSON round-tripped exactly as an agent would read it off disk) validates
 * against it — and a malformed one does not.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020';
import {
  MEASUREMENT_SOURCES,
  DOCUMENT_TYPES,
  METRIC_TYPES,
} from './validation';
import { MEDICATION_KEYS } from './upsert-schemas';
import { mergeFiles } from './merge';
import { stampFields } from './merge-fields';
import { migrateFile } from './migrate';
import {
  createEmptyFile,
  createMeasurement,
  type RoadmapFile,
  type FileDocument,
  type FileLabValue,
  type FileMedication,
  type FileReminderPreference,
  type FileSupplement,
} from './roadmap-file';

const SCHEMA_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../docs/health-roadmap-file.schema.json',
);
const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));

// `format` is documentation here, not a constraint (the code enforces no
// timestamp format), so formats stay off rather than pulling in ajv-formats.
const ajv = new Ajv2020({ allErrors: true, validateFormats: false });
const validate = ajv.compile(schema);

/** Validate exactly what an agent sees: the parsed bytes, not the in-memory object. */
function check(file: unknown): { ok: boolean; errors: string } {
  const ok = validate(JSON.parse(JSON.stringify(file))) as boolean;
  return { ok, errors: ajv.errorsText(validate.errors) };
}

const OPTS = { deviceId: 'dev_schema', now: '2026-09-01T10:00:00Z' };

function medication(p: Partial<FileMedication> & { id: string; medicationKey: string }): FileMedication {
  return {
    drugName: 'atorvastatin',
    doseValue: 20,
    doseUnit: 'mg',
    updatedAt: '2026-05-02T00:00:00Z',
    lamport: 1,
    ...p,
  };
}

function supplement(p: Partial<FileSupplement> & { id: string; supplementKey: string }): FileSupplement {
  return {
    supplementName: 'MicroVitamin',
    doseValue: null,
    doseUnit: null,
    status: 'active',
    startedAt: '2026-04-01',
    updatedAt: '2026-05-02T00:00:00Z',
    lamport: 1,
    ...p,
  };
}

function labValue(p: Partial<FileLabValue> & { id: string; metricName: string; value: number }): FileLabValue {
  return {
    unit: 'ug/L',
    referenceLow: 30,
    referenceHigh: 400,
    recordedAt: '2026-05-01',
    createdAt: '2026-05-01T08:00:00Z',
    source: 'lab_import',
    status: 'active',
    correctsId: null,
    ...p,
  };
}

function document(p: Partial<FileDocument> & { id: string }): FileDocument {
  return {
    title: 'Lipid panel',
    type: 'pathology_report',
    date: '2026-05-01',
    fileRef: 'Lab results/2026-05-01 Lipid panel.pdf',
    contentHash: 'sha256-abc',
    mimeType: 'application/pdf',
    extractedText: '# Lipid panel\n\nLDL 2.1 mmol/L',
    addedAt: '2026-05-01T09:00:00Z',
    sourceFileName: 'lipids.pdf',
    ...p,
  };
}

function reminderPreference(category: string): FileReminderPreference {
  return { category, enabled: true, updatedAt: '2026-05-02T00:00:00Z', lamport: 1 };
}

/**
 * A record covering every section, assembled the way the app assembles one:
 * two devices' files merged (which demotes the older same-day row to
 * `entered-in-error`), then read back through the untrusted-JSON gate.
 */
function representativeFile(): RoadmapFile {
  const phone = createEmptyFile({ deviceId: 'dev_phone', now: '2026-01-01T00:00:00Z' });
  const laptop = createEmptyFile({ deviceId: 'dev_laptop', now: '2026-01-01T00:00:00Z' });

  phone.profile = {
    ...phone.profile,
    sex: 'female',
    birthYear: 1978,
    birthMonth: 4,
    heightCm: 165,
    unitSystem: 'si',
    unitOverrides: { weight: 'conventional' },
    lpaUnit: 'mg/L',
    reportEmailCaptured: true, inbox: false,
    lamport: 3,
    updatedAt: '2026-05-02T00:00:00Z',
  };
  phone.screenings = {
    ...phone.screenings,
    colorectalMethod: 'fit_annual',
    colorectalLastDate: '2026-03',
    colorectalResult: 'normal',
    breastFrequency: 'biennial',
    lungSmokingHistory: 'never_smoked',
    lungPackYears: 0,
    dexaScreening: 'not_yet_started',
    lamport: 2,
    updatedAt: '2026-05-02T00:00:00Z',
  };
  // Written since, each field stamped the way every writer stamps it (US-10 AC6).
  phone.profile = stampFields(phone.profile, { heightCm: 166 }, '2026-05-03T00:00:00Z');
  phone.screenings = stampFields(phone.screenings, { breastLastDate: '2026-04' }, '2026-05-03T00:00:00Z');
  phone.measurements = [
    createMeasurement({
      id: 'm_phone', metricType: 'ldl', value: 2.1,
      recordedAt: '2026-05-01', createdAt: '2026-05-01T08:00:00Z',
    }),
    createMeasurement({
      id: 'm_health_kit', metricType: 'weight', value: 68.4,
      recordedAt: '2026-05-03T07:00:00Z', createdAt: '2026-05-03T07:00:00Z',
      source: 'apple_health', externalId: 'HK-1234',
    }),
  ];
  phone.medications = [medication({ id: 'med_1', medicationKey: 'statin' })];
  phone.medicationHistory = [
    medication({ id: 'med_h1', medicationKey: 'statin', changeType: 'started' }),
    medication({ id: 'med_h2', medicationKey: 'statin', doseValue: 40, changeType: 'dose_changed' }),
  ];
  phone.supplements = [supplement({ id: 'sup_1', supplementKey: 'micro_vitamin' })];
  phone.supplementHistory = [
    supplement({ id: 'sup_h1', supplementKey: 'micro_vitamin', changeType: 'started' }),
  ];
  phone.labValues = [labValue({ id: 'lab_1', metricName: 'ferritin', value: 85 })];
  phone.documents = [
    document({ id: 'doc_1' }),
    document({ id: 'doc_2', type: 'other', fileRef: '', contentHash: '', mimeType: '', date: null, sourceFileName: null, deleted: true }),
  ];
  phone.reminderPreferences = [reminderPreference('bloods'), reminderPreference('screening')];
  phone.recommendationSnapshots = [{
    date: '2026-05-02',
    suggestions: [{
      id: 'ldl_high',
      category: 'bloodwork',
      priority: 'attention',
      title: 'Discuss LDL with your doctor',
      description: 'Your LDL is above the target for your risk profile.',
      reason: 'Evidence suggests lower LDL reduces cardiovascular events.',
      guidelines: ['NZ CVD 2018'],
      references: [{ label: 'BPAC statins', url: 'https://bpac.org.nz/2021/statins.aspx' }],
    }],
  }];
  phone.reminderOptIn = {
    status: 'active',
    token: 'tok_opaque',
    email: 'user@example.com',
    provider: 'dropbox',
    updatedAt: '2026-05-02T00:00:00Z',
    lamport: 1,
  };

  // The laptop entered a SECOND LDL for the same day; merge keeps both rows and
  // demotes the older one — so the merged file carries a real
  // `entered-in-error` row plus a correction, not a hand-written one.
  laptop.measurements = [
    createMeasurement({
      id: 'm_laptop', metricType: 'ldl', value: 2.3,
      recordedAt: '2026-05-01', createdAt: '2026-05-01T09:30:00Z',
      source: 'manual_correction', correctsId: 'm_phone',
    }),
  ];

  return migrateFile(mergeFiles(phone, laptop, OPTS), OPTS);
}

describe('docs/health-roadmap-file.schema.json (US-29)', () => {
  it('is a compilable draft 2020-12 schema published at the raw GitHub URL', () => {
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(schema.$id).toBe(
      'https://raw.githubusercontent.com/DrBradStanfield/roadmap/main/docs/health-roadmap-file.schema.json',
    );
  });

  it('pins its enums to the code, so enum drift breaks the build', () => {
    expect(schema.$defs.MetricType.enum).toEqual([...METRIC_TYPES]);
    expect(schema.$defs.MeasurementSource.enum).toEqual([...MEASUREMENT_SOURCES]);
    expect(schema.$defs.FileMedication.properties.medicationKey.enum).toEqual([...MEDICATION_KEYS]);
    expect(schema.$defs.FileDocument.properties.type.enum).toEqual([...DOCUMENT_TYPES]);
  });

  it('validates a brand-new empty record', () => {
    const result = check(createEmptyFile(OPTS));
    expect(result.errors).toBe('No errors');
    expect(result.ok).toBe(true);
  });

  it('validates a full record built through merge + migrate', () => {
    const file = representativeFile();
    // Guard the fixture itself: merge really did produce the correction pair,
    // and carried the field stamps through.
    // The LDL pair moved to labValues as core rows on the read (US-66 AC2), so the schema sees that shape too.
    expect(file.labValues.filter((m) => m.status === 'entered-in-error' && m.core)).toHaveLength(1);
    expect(file.profile.fieldStamps?.heightCm).toEqual({ lamport: 4, updatedAt: '2026-05-03T00:00:00Z' });
    expect(file.screenings.fieldStamps?.breastLastDate).toEqual({ lamport: 3, updatedAt: '2026-05-03T00:00:00Z' });
    const result = check(file);
    expect(result.errors).toBe('No errors');
    expect(result.ok).toBe(true);
  });

  // US-10 AC6, US-29 (Codex, 2026-09-26): rule 13 says to clear a field with
  // null, and the app writes one itself: a blank numeric screening answer is
  // parsed to NaN, which JSON writes as null. The schema allowed neither.
  it('validates a cleared profile field and a cleared numeric screening answer', () => {
    const file = representativeFile();
    file.profile = stampFields(file.profile, { heightCm: null as unknown as number }, '2026-05-04T00:00:00Z');
    file.screenings = stampFields(file.screenings, { lungPackYears: parseFloat('') }, '2026-05-04T00:00:00Z');
    const merged = migrateFile(JSON.parse(JSON.stringify(mergeFiles(file, representativeFile(), OPTS))), OPTS);
    expect(merged.profile.heightCm).toBeNull();
    expect(merged.screenings.lungPackYears).toBeNull();
    const result = check(merged);
    expect(result.errors).toBe('No errors');
    expect(result.ok).toBe(true);
  });

  it('takes null on every field of both objects, and nothing else new', () => {
    const CLOCKS = new Set(['updatedAt', 'lamport', 'fieldStamps']);
    for (const [part, def] of [['profile', 'RoadmapProfile'], ['screenings', 'FileScreenings']] as const) {
      for (const key of Object.keys(schema.$defs[def].properties).filter((k) => !CLOCKS.has(k))) {
        const file = representativeFile();
        (file[part] as unknown as Record<string, unknown>)[key] = null;
        expect(check(file).errors, `${part}.${key}`).toBe('No errors');
        (file[part] as unknown as Record<string, unknown>)[key] = { not: 'a value' };
        expect(check(file).ok, `${part}.${key} object`).toBe(false);
      }
    }
  });

  it('US-05 AC2: takes the three Lp(a) units in profile.lpaUnit, and no other', () => {
    for (const unit of ['nmol/L', 'mg/dL', 'mg/L'] as const) {
      const file = representativeFile();
      file.profile.lpaUnit = unit;
      expect(check(file).errors, unit).toBe('No errors');
    }
    const file = representativeFile();
    (file.profile as unknown as Record<string, unknown>).lpaUnit = 'mmol/L';
    expect(check(file).ok).toBe(false);
  });

  it('never allows null on a clock', () => {
    for (const key of ['updatedAt', 'lamport', 'fieldStamps'] as const) {
      const file = representativeFile();
      (file.profile as unknown as Record<string, unknown>)[key] = null;
      expect(check(file).ok, key).toBe(false);
    }
  });

  it('US-09 AC20: an erased record carries erasedAt through merge + migrate, as a string', () => {
    const erased = createEmptyFile(OPTS);
    erased.meta.eraseEpoch = 1;
    erased.meta.erasedAt = '2026-09-01T10:00:00Z';
    const file = migrateFile(JSON.parse(JSON.stringify(mergeFiles(representativeFile(), erased, OPTS))), OPTS);
    expect(file.meta).toMatchObject({ eraseEpoch: 1, erasedAt: '2026-09-01T10:00:00.000Z' }); // migrate writes UTC
    expect(check(file).errors).toBe('No errors');
    expect(check({ ...file, meta: { ...file.meta, erasedAt: 5 } }).ok).toBe(false);
  });

  it('US-11 AC15: an erase marker may name no provider; any other opt-in still must', () => {
    const marker = { status: 'cancelled', token: '', email: '', updatedAt: '2026-11-27T00:00:00.000Z', lamport: 1 };
    const base = createEmptyFile(OPTS);
    expect(check({ ...base, reminderOptIn: marker }).errors).toBe('No errors');
    expect(check({ ...base, reminderOptIn: { ...marker, token: 'test-token-good' } }).ok).toBe(false);
    expect(check({ ...base, reminderOptIn: { ...marker, status: 'active' } }).ok).toBe(false);
    expect(check({ ...base, reminderOptIn: { ...marker, provider: 'dropbox' } }).errors).toBe('No errors');
  });

  it('US-09 AC23, US-66 AC15: a listed erase carries erasedRows through merge + migrate, at 2, or 3 beside a core row', () => {
    const erased = createEmptyFile(OPTS);
    erased.schemaVersion = 2;
    erased.meta.eraseEpoch = 1;
    erased.erasedRows = { fromEpoch: 1, ids: ['m1'] };
    // The representative record's LDL moves to a core row, so the file is 3.
    const file = migrateFile(JSON.parse(JSON.stringify(mergeFiles(representativeFile(), erased, OPTS))), OPTS);
    expect(file.schemaVersion).toBe(3);
    expect(file.erasedRows).toEqual({ fromEpoch: 1, ids: ['m1'] });
    expect(check(file).errors).toBe('No errors');
    // With no core row it stays 2, and validates.
    const vitals = createEmptyFile(OPTS);
    vitals.measurements = [createMeasurement({ id: 'w1', metricType: 'weight', value: 70, recordedAt: '2026-05-01', createdAt: '2026-05-01T08:00:00Z' })];
    const listed = migrateFile(JSON.parse(JSON.stringify(mergeFiles(vitals, erased, OPTS))), OPTS);
    expect(listed.schemaVersion).toBe(2);
    expect(check(listed).errors).toBe('No errors');
  });

  it('US-66 AC15: a migrated record holding a core row is version 3, and the schema refuses one below it', () => {
    const file = migrateFile(JSON.parse(JSON.stringify(representativeFile())), OPTS);
    expect(file.labValues.some((row) => row.core === true)).toBe(true);
    expect(file.schemaVersion).toBe(3);
    expect(check(file).errors).toBe('No errors');
    expect(check({ ...file, schemaVersion: 2 }).ok).toBe(false);
    expect(check({ ...file, schemaVersion: 1 }).ok).toBe(false);
    // An entered-in-error core row counts too.
    const flipped = { ...file, schemaVersion: 2, labValues: file.labValues.map((row) => ({ ...row, status: 'entered-in-error' })) };
    expect(check(flipped).ok).toBe(false);
  });

  it('preserves unknown fields, so a newer app version still validates', () => {
    const file = { ...representativeFile(), brandNewSection: [1, 2, 3] };
    expect(check(file).ok).toBe(true);
  });

  it('rejects a malformed record', () => {
    // Required `screenings` omitted, plus a row with no id, an invented status,
    // and a string where a number belongs.
    const { screenings, ...withoutScreenings } = representativeFile();
    const file = {
      ...withoutScreenings,
      measurements: [
        { metricType: 'ldl', value: '2.1', recordedAt: '2026-05-01', createdAt: '2026-05-01T08:00:00Z', source: 'manual', status: 'deleted', correctsId: null, externalId: null },
      ],
    };
    const result = check(file);
    expect(result.ok).toBe(false);
    expect(result.errors).toContain('required property');
  });

  it('rejects each individual invariant break', () => {
    const cases: Array<[string, (f: RoadmapFile) => void]> = [
      ['schemaVersion 6', (f) => { (f as { schemaVersion: number }).schemaVersion = 6; }],
      ['a screening history row on a version-3 file', (f) => { f.schemaVersion = 3; f.screeningHistory = [{ id: 'st-1', screening: 'colorectal', method: 'fit_annual', date: '2025-09', result: 'normal', createdAt: '2025-09-15T08:00:00.000Z', status: 'active', correctsId: null }]; }],
      ['a core row on a version-2 file (US-66 AC15)', (f) => { f.schemaVersion = 2; }],
      ['an erase list on a version-1 file', (f) => { f.schemaVersion = 1; f.labValues = f.labValues.filter((row) => row.core !== true); f.erasedRows = { fromEpoch: 1, ids: ['m1'] }; }],
      ['an erase list without ids', (f) => { (f as unknown as Record<string, unknown>).erasedRows = { fromEpoch: 1 }; }],
      ['an erase list naming a number', (f) => { (f as unknown as Record<string, unknown>).erasedRows = { fromEpoch: 1, ids: [7] }; }],
      ['missing meta.lamport', (f) => { delete (f.meta as { lamport?: number }).lamport; }],
      ['unknown measurement source', (f) => { f.measurements[0].source = 'guessed' as never; }],
      ['typo\'d metricType', (f) => { f.measurements[0].metricType = 'ldl_c'; }],
      ['unknown medication key', (f) => { f.medications[0].medicationKey = 'aspirin'; }],
      ['unknown document type', (f) => { f.documents[0].type = 'xray' as never; }],
      ['supplement status typo', (f) => { f.supplements[0].status = 'stoped' as never; }],
      ['screening enum typo', (f) => { f.screenings.colorectalResult = 'fine' as never; }],
      ['reminderOptIn without a token', (f) => { delete (f.reminderOptIn as { token?: string }).token; }],
      ['lab value missing its unit', (f) => { delete (f.labValues[0] as { unit?: string }).unit; }],
      ['measurement recordedAt without its day (US-29 AC4a)', (f) => { f.measurements[0].recordedAt = 'T00:00:00.000Z'; }],
      ['lab recordedAt not starting with its day (US-29 AC4a)', (f) => { f.labValues[0].recordedAt = ' 2026-05-01'; }],
      ['field stamp without its time', (f) => { delete (f.profile.fieldStamps!.heightCm as { updatedAt?: string }).updatedAt; }],
      ['field stamp that is not a stamp', (f) => { (f.screenings.fieldStamps as Record<string, unknown>).breastLastDate = '2026-05-03'; }],
    ];
    for (const [label, corrupt] of cases) {
      const file = representativeFile();
      corrupt(file);
      expect(check(file).ok, label).toBe(false);
    }
  });
});
