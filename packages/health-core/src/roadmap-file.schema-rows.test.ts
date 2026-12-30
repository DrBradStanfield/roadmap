/**
 * US-29 AC5: the published schema states the id and day rules the reader
 * applies. For each row type, a row the schema rejects for its id or for its
 * month or day is a row `migrateFile` leaves out, and the same row with a good
 * id and day validates and is kept. One gap is stated, not hidden: a day the
 * pattern admits that the calendar does not have (2026-02-31) still validates,
 * and the reader leaves it out.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020';
import { redactRecord } from './mcp-read-tools';
import { supplementSchema } from './upsert-schemas';
import { SUPPLEMENT_DOSE_UNITS } from './input-form';
import { migrateFile } from './migrate';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const schema = JSON.parse(readFileSync(join(REPO, 'docs/health-roadmap-file.schema.json'), 'utf8'));
const validate = new Ajv2020({ allErrors: true, validateFormats: false }).compile(schema);
const OPTS = { deviceId: 'dev_schema_rows', now: '2026-09-01T10:00:00Z' };

type Row = Record<string, unknown>;
type Section = 'measurements' | 'labValues' | 'medications' | 'medicationHistory' | 'supplements'
  | 'supplementHistory' | 'screeningHistory' | 'documents';

const medication = { updatedAt: '2026-05-02T00:00:00Z', lamport: 1, id: 'med_1', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' };
const supplement = { updatedAt: '2026-05-02T00:00:00Z', lamport: 1, id: 'sup_1', supplementKey: 'micro_vitamin', supplementName: 'MicroVitamin', doseValue: null, doseUnit: null, status: 'active', startedAt: '2026-04-01' };
const GOOD: Record<Section, Row> = {
  measurements: { id: 'm_1', metricType: 'weight', value: 70, recordedAt: '2026-05-01', createdAt: '2026-05-01T08:00:00Z', source: 'manual', status: 'active', correctsId: null, externalId: null },
  labValues: { id: 'lab_1', metricName: 'ferritin', value: 85, unit: 'ug/L', referenceLow: 30, referenceHigh: 400, recordedAt: '2026-05-01T07:30:00+12:00', createdAt: '2026-05-01T08:00:00Z', source: 'lab_import', status: 'active', correctsId: null },
  medications: medication,
  medicationHistory: { ...medication, id: 'med_h1', changeType: 'started' },
  supplements: supplement,
  supplementHistory: { ...supplement, id: 'sup_h1', changeType: 'started' },
  screeningHistory: { id: 'st_1', screening: 'colorectal', method: 'fit_annual', date: '2025-09', result: 'normal', createdAt: '2025-09-15T08:00:00.000Z', status: 'active', correctsId: null },
  documents: { id: 'doc_1', title: 'Lipid panel', type: 'pathology_report', date: '2026-05-01', fileRef: '', contentHash: '', mimeType: '', extractedText: 'text', addedAt: '2026-05-01T09:00:00Z' },
};

/** A record holding one row, as the bytes an agent reads off disk. */
function fileWith(section: Section, row: Row): RoadmapFile {
  return JSON.parse(JSON.stringify({ ...createEmptyFile(OPTS), [section]: [row] }));
}
const read = (file: RoadmapFile): RoadmapFile => migrateFile(JSON.parse(JSON.stringify(file)), OPTS);
const rowsIn = (file: RoadmapFile, section: Section): Row[] => file[section] as unknown as Row[];
/** Checked at the version the reader stamps on the good row's record, so only the row decides. */
const valid = (file: RoadmapFile, version: number): boolean =>
  validate({ ...file, schemaVersion: version }) as boolean;

const SECTIONS = Object.keys(GOOD) as Section[];
const DAY_SECTIONS: Section[] = ['measurements', 'labValues'];
const DAY_DEFS = ['FileMeasurement', 'FileLabValue'];
/** The row types the reader drops on an empty id (history rows share their list's type). */
const ID_DEFS = [...DAY_DEFS, 'FileScreeningTest', 'FileMedication', 'FileSupplement', 'FileDocument'];
/** The day rule: months 01-12, days 01-31, then anything (a full timestamp included). */
const DAY_PATTERN = '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])';
const BAD_DAYS =['2026-00-10', '2026-13-01', '2026-05-00', '2026-05-32', '2026-05-40T08:00:00Z', '2026-1-05'];

const cases: Array<[string, Section, Row]> = [
  ...SECTIONS.map((s): [string, Section, Row] => [`${s}: empty id`, s, { ...GOOD[s], id: '' }]),
  ...DAY_SECTIONS.flatMap((s) => BAD_DAYS.map((day): [string, Section, Row] => [`${s}: recordedAt ${day}`, s, { ...GOOD[s], recordedAt: day }])),
];

describe('US-29 AC5: the schema states the id and day rules the reader applies', () => {
  it.each(SECTIONS)('%s: the good row validates and the reader keeps it', (section) => {
    const migrated = read(fileWith(section, GOOD[section]));
    expect(rowsIn(migrated, section).map((r) => r.id)).toEqual([GOOD[section].id]);
    expect(validate(JSON.parse(JSON.stringify(migrated))), JSON.stringify(validate.errors)).toBe(true);
  });

  it.each(cases)('%s: the schema rejects it and the reader leaves it out', (_label, section, bad) => {
    const version = read(fileWith(section, GOOD[section])).schemaVersion;
    expect(valid(fileWith(section, GOOD[section]), version)).toBe(true);
    expect(valid(fileWith(section, bad), version)).toBe(false);
    expect(rowsIn(read(fileWith(section, bad)), section)).toEqual([]);
  });

  it('keeps what the pattern allowed after the day: a full timestamp, an offset, any suffix', () => {
    for (const day of ['2026-05-01', '2026-05-01T08:00:00Z', '2026-05-01T08:00:00+12:00', '2026-12-31 trailing', '2024-02-29']) {
      for (const section of DAY_SECTIONS) {
        const file = fileWith(section, { ...GOOD[section], recordedAt: day });
        const version = read(fileWith(section, GOOD[section])).schemaVersion;
        expect(valid(file, version), `${section} ${day}`).toBe(true);
        expect(rowsIn(read(file), section), `${section} ${day}`).toHaveLength(1);
      }
    }
  });

  it('the stated gap: a day the calendar lacks passes the pattern, and the reader leaves it out', () => {
    for (const day of ['2026-02-31', '2026-02-29', '2026-04-31']) {
      for (const section of DAY_SECTIONS) {
        const file = fileWith(section, { ...GOOD[section], recordedAt: day });
        const version = read(fileWith(section, GOOD[section])).schemaVersion;
        expect(valid(file, version), `${section} ${day}`).toBe(true);
        expect(rowsIn(read(file), section), `${section} ${day}`).toEqual([]);
      }
    }
  });

  // The schema before AC5, rebuilt from today's by undoing its two rules: a fixture
  // gets exactly the errors it got then, so one that validated still does.
  it('the six row types carry the id rule; measurements and lab values the day rule', () => {
    for (const def of ID_DEFS) expect(schema.$defs[def].properties.id.minLength, def).toBe(1);
    for (const def of DAY_DEFS) expect(schema.$defs[def].properties.recordedAt.pattern, def).toBe(DAY_PATTERN);
  });
  const old = structuredClone(schema);
  for (const def of ID_DEFS) delete old.$defs[def].properties.id.minLength;
  for (const def of DAY_DEFS) old.$defs[def].properties.recordedAt.pattern = '^\\d{4}-\\d{2}-\\d{2}';
  const before = new Ajv2020({ allErrors: true, validateFormats: false }).compile(old);
  const errorsOf = (check: typeof validate, file: unknown): string[] =>
    (check(file) ? [] : (check.errors ?? []).map((e) => `${e.instancePath} ${e.message}`));

  it.each(['docs/examples/health-roadmap.sample.json', 'demo-video/record.json'])('the record fixture %s gets the errors it got before, raw and as read', (path) => {
    const raw = JSON.parse(readFileSync(join(REPO, path), 'utf8'));
    const asRead = JSON.parse(JSON.stringify(migrateFile(raw, OPTS)));
    for (const file of [raw, asRead]) expect(errorsOf(validate, file)).toEqual(errorsOf(before, file));
    // The sample is the one fixture that validated before, and it still does.
    if (path.includes('sample')) expect(errorsOf(validate, raw)).toEqual([]);
  });

  it('the old schema is really the old one: it took an empty id and month 13', () => {
    const version = read(fileWith('measurements', GOOD.measurements)).schemaVersion;
    expect(before({ ...fileWith('measurements', { ...GOOD.measurements, id: '' }), schemaVersion: version })).toBe(true);
    expect(before({ ...fileWith('measurements', { ...GOOD.measurements, recordedAt: '2026-13-01' }), schemaVersion: version })).toBe(true);
  });
});

it.each(['tablets', 'drops', 'mL', 'billion CFU'])('US-06 AC1b preserves %s in the file and connector', doseUnit => {
  expect(SUPPLEMENT_DOSE_UNITS).toContain(doseUnit);
  for (const key of ['supplements', 'supplementHistory'] as const) {
    const row = { ...GOOD[key], doseUnit, doseValue: 1 };
    expect(supplementSchema.parse(row).doseUnit).toBe(doseUnit);
    const file = fileWith(key, row);
    expect(validate(file)).toBe(true);
    expect(redactRecord(read(file))[key][0].doseUnit).toBe(doseUnit);
  }
});
