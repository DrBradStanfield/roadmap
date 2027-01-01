import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOORS } from '../../ios/engine/contract';
import { parityFixtures } from '../../ios/engine/fixtures.mjs';
import { sentScenes } from '../../ios/engine/library';
import { RECORDS, UNITS } from '../../ios/engine/screen-golden.test-helpers';
import { provider, versionFive } from '../../packages/health-core/src/medication-record.fixtures';
import { createMeasurement, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { LIBRARY_PAGES } from '../../packages/health-core/src/library/index';
import { ABOUT_PAGE_FOR_METRIC } from '../../packages/health-core/src/library/links';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
const NOW = '2026-10-21T12:30:00.000Z';
const DEVICE = 'parity';
const sample = JSON.parse(readFileSync(join(repo, 'docs/examples/health-roadmap.sample.json'), 'utf8'));

/** An argument: a value as it is, a golden record by name, another case's answer, or bytes. */
type Arg = string | number | boolean | null | { record: string } | { answerOf: string } | { bytes: number[] };
export interface Case { id: string; door: keyof typeof DOORS; args: Arg[] }

/** What the golden records lack and the engine words by language: provider dates, big numbers, and names to put in order. */
function worded(): RoadmapFile {
  const file = versionFive();
  const dated = ['2026', '2026-09', '2026-09-30', '2026-01-01T03:00:00+12:00', '2026-13-40'];
  const names = ['ferritin', 'platelets', 'Zeta marker', 'alpha marker', 'Alpha marker', 'Éclair marker', 'eclair marker', 'Ångström marker', 'marker 10', 'marker 9', 'marker-9'];
  return {
    ...file,
    medicationRecords: dated.map((value, at) => ({
      ...provider, id: `r${at}`, externalId: `v${at}`, displayName: ['Zeta 5 mg', 'alpha 5 mg', 'Élan 5 mg', 'elan 5 mg', 'Beta 5 mg'][at], dates: [{ path: 'effectiveDateTime', value }],
    })),
    labValues: names.map((metricName, at) => ({
      id: `l${at}`, metricName, value: [1234.5, 250, 1234567.891, 0.000012, 1e21, 12, 13, 14, 15, 16, 17][at], unit: metricName === 'platelets' ? '10^9/L' : 'units',
      referenceLow: null, referenceHigh: 1500, recordedAt: '2026-09-30', createdAt: '2026-09-30T08:00:00.000Z', source: 'manual', status: 'active', correctsId: null,
    })),
  };
}

export const records: Record<string, unknown> = { ...parityFixtures(sample), ...RECORDS, worded: worded() };

const PROVIDER_LAB = {
  resourceType: 'Observation', id: 'o1', status: 'final', category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
  code: { coding: [{ system: 'http://loinc.org', code: '13457-7' }], text: 'LDL cholesterol' }, effectiveDateTime: '2026-09-30T08:00:00Z',
  valueQuantity: { value: 3.4, unit: 'mmol/L', system: 'http://unitsofmeasure.org', code: 'mmol/L' },
};

const cases: Case[] = [];
const add = (id: string, door: Case['door'], ...args: Arg[]) => cases.push({ id: `${door}/${id}`, door, args });
const text = (value: unknown) => JSON.stringify(value);

// First: later cases take its answer.
add('phone', 'uploadStartJson', 'phone');

const edit = [{ field: 'ldlC', value: 3.4, unit: 'mmol/L', recordDate: '2026-10-20' }];
for (const name of Object.keys(records)) {
  const record = { record: name };
  const planned = 'heightCm' in (records[name] as { profile: object }).profile;
  const at: Arg[] = [record, NOW, DEVICE];
  add(name, 'planJson', ...at, UNITS);
  if (planned) add(name, 'sectionsJson', { answerOf: `planJson/${name}` });
  add(`${name}.nz`, 'screenJson', ...at, UNITS, false, 'NZ');
  add(`${name}.us`, 'screenJson', ...at, '{}', true, 'US');
  add(name, 'remindersJson', ...at);
  add(name, 'chatContextJson', ...at);
  add(name, 'chatEditsJson', record, text(edit), NOW, DEVICE, '2026-10-21', '{}');
  add(name, 'healthWritesJson', ...at);
  add(name, 'medicationListJson', ...at);
  add(name, 'medicationReviewJson', record, 'phone', false, NOW, DEVICE);
  for (const metric of ['weight', 'blood_pressure', 'hba1c', 'ldl', 'psa']) add(`${name}.${metric}`, 'historyJson', record, metric, NOW, DEVICE, UNITS);
  for (const metric of ['whtr', 'whtr-summary']) add(`${name}.${metric}`, 'historyJson', record, metric, NOW, DEVICE, '{}', 'whtr');
  add(name, 'mergeJson', record, { record: 'urgent-corrected' }, NOW, DEVICE);
  add(name, 'uploadViewJson', { answerOf: 'uploadStartJson/phone' }, record, NOW, false, DEVICE, true, true);
  add(name, 'uploadSavePlanJson', { answerOf: 'uploadStartJson/phone' }, record, NOW, false, DEVICE, true, true);
}

add('all', 'libraryIndexJson');
for (const { id } of [...LIBRARY_PAGES, { id: 'no-such-page' }]) {
  add(id, 'libraryPageJson', id);
  add(id, 'libraryReadingJson', id);
}
for (const id of [...sentScenes.keys(), 'none']) add(id, 'libraryFigureJson', id);
for (const key of [...Object.keys(ABOUT_PAGE_FOR_METRIC), 'steps']) add(key, 'aboutPageFor', key);
for (const place of ['value', 'question']) for (const key of ['blood_pressure', 'protein', 'weight-sugar', 'none']) add(`${place}.${key}`, 'guideLinkFor', place, key);
for (const typed of ['5.4', '5,4', '1,234', '١٢٫٥', '', 'five', '<5', '1 234,5']) add(typed || 'blank', 'numberJson', typed);
for (const [metric, value] of [['height', 178], ['weight', 80.25], ['ldl', 3.4], ['hba1c', 38], ['creatinine', 1234.5]] as const) {
  add(metric, 'convertJson', metric, value, 'si', 'conventional');
  add(metric, 'otherUnitJson', metric, String(value), 'si');
}
add('names', 'fileNamesJson', text([{ name: 'Résumé.pdf' }, { zip: 'Labs.zip', path: 'a/b/été.pdf' }, { name: `${'x'.repeat(300)}.pdf` }]));
for (const typed of ['creat', 'ldl', 'ApoB', 'vitamin d', 'ü', '']) add(typed || 'blank', 'labSearchJson', typed);
const tests = [{ id: 'ldl', key: 'ldl', core: true, label: 'LDL cholesterol', unit: 'mmol/L' }, { id: 'psa', key: 'psa', core: true, label: 'PSA', unit: 'ng/mL' }, { id: 'lab:ångström marker', key: 'ångström marker', core: false, label: 'Ångström marker', unit: 'µg/L' }];
for (const search of ['', 'vitamin d', 'ÅNGSTRÖM', 'Zorblium']) add(search || 'blank', 'bloodTestSearchJson', text({ search, held: tests, offersPsa: !search }));
for (const systolic of ['1', '12', '120', '30']) add(systolic, 'bpSysAdvance', systolic, '');
for (const [id, phone] of [['same', 'sample'], ['other', 'worded']] as const) add(id, 'phoneHoldsJson', { record: phone }, { record: 'sample' }, NOW, DEVICE);
add('pick', 'uploadVerdictsJson', text({ files: [{ name: 'a.pdf', bytes: 10 }, { name: 'b.exe', bytes: 10 }, { name: 'c.png', bytes: 99_999_999 }], zipMembers: ['a/b.pdf', '__MACOSX/x'] }));
add('idle', 'uploadSaveJson', { answerOf: 'uploadStartJson/phone' }, '', '', NOW, DEVICE, '{}', null, true, true);
add('phone', 'uploadUsageJson', { answerOf: 'uploadStartJson/phone' });
add('picked', 'uploadStepJson', { answerOf: 'uploadStartJson/phone' }, text({ type: 'picked', files: [{ id: 'f1', name: 'a.pdf', bytes: 10, kind: 'file' }], needsConsent: true, now: NOW }), '', DEVICE, true, true);
add('new', 'onboardingPlanJson', text({ profile: { sex: false, birth: true, height: false }, hasWeight: true, weightDay: '2026-10-20', today: '2026-10-21', healthAsked: true, onlyMissing: false, fromHealth: [] }));
// US-83 AC5
const day = '2026-10-20';
const shown = { units: 'si', lpaUnit: 'nmol/L', choices: { weight: 'conventional' }, epoch: 1, day };
const box = { us: true, text: '160', feet: '', inches: '' };
add('resume', 'onboardingPlanJson', text({ profile: { sex: true, birth: { year: 1990, month: null, today: NOW }, height: false },
  hasWeight: false, weightDay: null, today: day, healthAsked: false, onlyMissing: false, fromHealth: [], healthPage: false }));
for (const recordWeight of [null, 160]) add(recordWeight ? 'repeat' : 'weight', 'onboardingAnswerJson',
  text({ ...shown, step: 'weight', box, edited: true, recordWeight }));
const weight = { kind: 'add', metric: 'weight', day };
for (const typed of ['160', '1,234', '999']) add(typed, 'typedEntryJson', text({ ...shown, ...weight, text: typed, editing: false }));
add('lab', 'typedEntryJson', text({ ...shown, kind: 'labAdd', series: 'ferritin', labUnit: 'µg/L', text: '85', editing: false }));
for (const labUnit of [' zu/L ', ' ']) add(`name.${labUnit.trim()}`, 'typedEntryJson', text({ ...shown, kind: 'labAddName', name: 'Zeta marker', labUnit, text: '85', editing: false }));
const original = { systolic: '128', diastolic: '82', systolicValue: 128.4, diastolicValue: 82 };
const pairIds = ['sys', 'dia'];
add('correct', 'typedEntryJson', text({ ...shown, kind: 'bloodPressure', systolic: '128', diastolic: '80', editing: null, replace: { pairIds, original } }));
const held = versionFive();
held.meta.eraseEpoch = shown.epoch;
held.measurements = pairIds.map((id, i) => createMeasurement({ id, metricType: i ? 'diastolic_bp' : 'systolic_bp',
  value: i ? original.diastolicValue : original.systolicValue, recordedAt: day, createdAt: NOW }));
const save = (id: string, edit: object, epoch = shown.epoch, units = shown.units) =>
  add(id, 'phoneEdit', JSON.stringify(held, null, 2), text(edit), epoch, units, shown.lpaUnit, NOW, DEVICE, text(shown.choices));
save('stale', { ...weight, value: 160 }, 0);
save('unchanged', { kind: 'units', unitSystem: 'si' });
save('units', { ...weight, value: 160 }, 1, 'conventional');
save('shown', { ...weight, value: 160 });
save('refused', { ...weight, value: 999 });
const pair = { kind: 'bloodPressure', systolic: original.systolicValue, diastolic: 80, day };
save('occupied', pair);
save('replace', { ...pair, replace: true, seenIds: pairIds });
save('moved', { ...pair, replace: true, seenIds: ['sys', 'old'] });
add('half', 'supplementDoseSaveJson', text({ text: '2,5', stored: null, shown: '' }));
add('fish', 'supplementSearchJson', text({ search: 'Ómega', choices: [{ key: 'omega3', name: 'Omega-3' }, { key: 'zinc', name: 'Zinc' }], taken: ['Zinc'] }));
for (const [locale, zone] of [['en-US', 'America/New_York'], ['en-US', 'Pacific/Auckland'], ['en-NZ', 'Pacific/Auckland'], ['de-DE', 'Europe/Berlin'], ['ar-EG', 'Africa/Cairo']]) {
  add(`${locale}.${zone}`, 'phoneUnitSystem', locale, zone, 'metric', 'metric');
  add(`${locale}.${zone}`, 'newRecordJson', NOW, DEVICE, locale, zone);
}
add('version', 'labResultsRulesJson');
add('version', 'medicationRecordsRulesJson');
add('words', 'phoneWordsJson');

/** Around local midnight, at a clock change, and late evening on days either side of one, in each zone the tests run in. */
const EDGES = {
  utc: ['2026-10-20T23:59:59.000Z', '2026-10-21T00:00:01.000Z'],
  auckland: ['2026-10-20T10:59:59.000Z', '2026-10-20T11:00:01.000Z', '2026-09-26T13:59:59.000Z', '2026-09-26T14:00:01.000Z', '2027-04-03T13:59:59.000Z', '2027-04-03T14:00:01.000Z',
    '2026-09-25T11:30:00.000Z', '2026-09-27T11:30:00.000Z', '2027-04-02T11:30:00.000Z', '2027-04-04T12:30:00.000Z'],
  newYork: ['2026-10-21T03:59:59.000Z', '2026-10-21T04:00:01.000Z', '2026-11-01T05:59:59.000Z', '2026-11-01T06:00:01.000Z', '2027-03-14T06:59:59.000Z', '2027-03-14T07:00:01.000Z',
    '2026-10-30T04:30:00.000Z', '2026-11-02T04:30:00.000Z', '2027-03-12T04:30:00.000Z', '2027-03-15T04:30:00.000Z'],
};
for (const [zone, instants] of Object.entries(EDGES)) {
  for (const now of instants) {
    for (const door of ['screenJson', 'remindersJson', 'chatContextJson'] as const) add(`edge.${zone}.${now}`, door, { record: 'editedTail' }, now, DEVICE);
    add(`edge.${zone}.${now}`, 'applyEditJson', { record: 'sample' }, text({ kind: 'add', metric: 'weight', value: 80 }), now, DEVICE, '{}');
    add(`edge.${zone}.${now}`, 'newRecordJson', now, DEVICE, 'en-NZ', 'Pacific/Auckland');
  }
}

// One edit, one promise with bytes going in, the settle doors, and the failures.
const exchange = { conversationId: 'c1', isNew: true, userText: 'What is ApoB?', assistantText: 'A particle count. \u{1F600}' };
const letter = { classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], document: { classification: 'clinic_letter', title: 'Synthetic letter', documentDate: '2026-09-14', contentMarkdown: '# Letter', metadata: {} } };
const choice = { kind: 'document', sourceFileName: 'Letter.pdf', title: 'Synthetic letter', documentDate: null, mimeType: 'application/pdf', contentHash: 'sha256-letter' };
add('weight', 'applyEditJson', { record: 'sample' }, text({ kind: 'add', metric: 'weight', value: 80, day: '2026-10-20' }), NOW, DEVICE, '{}');
for (const [id, edit] of Object.entries({
  'lab-far-too-high': { kind: 'labAddName', name: 'ferritin', value: 9_999_999, unit: 'µg/L', day: '2026-10-20' },
  'lab-thousands': { kind: 'labAddName', name: 'ferritin', value: 1234.5, unit: 'µg/L', day: '2026-10-20' },
  'custom-supplement': { kind: 'customSupplement', name: 'Élan vital' },
  'provider-lab': { kind: 'healthRecords', records: [{ sourceId: 's1', resourceType: 'Observation', fhirVersion: '4.0.1', json: text(PROVIDER_LAB) }] },
})) add(id, 'applyEditJson', { record: 'worded' }, text(edit), NOW, DEVICE, '{}');
add('letter', 'documentSave', { record: 'sample' }, text(letter), text(choice), { bytes: [0, 1, 127, 128, 255] }, '', NOW, DEVICE);
add('first', 'chatRecordExchangeJson', null, text(exchange), NOW, DEVICE);
add('none', 'chatListJson', null, NOW, DEVICE);
add('sample', 'erasePhoneJson', { record: 'sample' }, null, NOW, DEVICE);
add('unknown-kind', 'applyEditJson', { record: 'sample' }, '{"kind":"nope"}', NOW, DEVICE, '{}');
add('not-a-record', 'screenJson', '[]', NOW, DEVICE, '{}');
add('not-open', 'cloudEdit', '{"kind":"units","unitSystem":"si"}', 'e', 'si', NOW, '{}', 'nmol/L');

/** Doors no case calls, each with its reason. A new door fails here until it is placed. */
const LEFT_OUT: Partial<Record<Case['door'], string>> = {
  settledJson: 'read by the host after each settle door',
  chatDeleteJson: 'a settle door like the three called', chatMessagesJson: 'a settle door like the three called',
  cloudClose: 'needs an open cloud', cloudErase: 'needs an open cloud', cloudEraseHeld: 'needs an open cloud', cloudFlush: 'needs an open cloud',
  cloudHidden: 'needs an open cloud', cloudOnline: 'needs an open cloud', cloudRefresh: 'needs an open cloud', cloudVisible: 'needs an open cloud',
  cloudOpen: 'EngineCloudTest', documentOriginal: 'EngineCloudTest', appleHealthDaysJson: 'needs an open cloud',
  cloudStepJson: 'CloudStepTest', placeName: 'the host calls it as it opens',
  inboxStart: 'needs an open cloud', inboxRunJson: 'needs an open cloud',
  removeValueJson: 'an edit', moveTestJson: 'an edit', medicineSheetSaveJson: 'an edit',
  medicationImportJson: 'an edit', medicationReviewSaveJson: 'an edit',
};
const called = new Set(cases.map(({ door }) => door));
const unplaced = (Object.keys(DOORS) as Case['door'][]).filter((door) => called.has(door) === door in LEFT_OUT);
if (unplaced.length > 0) throw new Error(`Give each door a case or a reason, not both: ${unplaced.join(', ')}`);

export { cases };
