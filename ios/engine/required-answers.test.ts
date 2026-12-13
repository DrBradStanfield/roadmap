// US-25 AC64. Capture the phone's answers before decoding. Only the plan clock varies.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseProposedEdit } from '../../packages/health-core/src/chat-edits';
import { buildErasedFile } from '../../packages/health-core/src/erase';
import { FakeDrive, phone, recordWith } from './cloud.test-helpers';
import { readerAnswers } from './contract-reader-answers';
import { DOORS } from './contract';
import type { Named, WireType } from './contract-json';
import { contractSchema } from './contract-swift';
import { answeredText } from './bundle.test-helpers';
import { newRecord, readRecord } from './my-data';

process.env.TZ = 'UTC';
const now = '2026-10-21T08:00:00.000Z';
const deviceId = 'phone';
const sample = JSON.parse(readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8'));
const measurements = Array.from({ length: 730 }, (_, i) => ({
  id: 'weight-' + i, recordedAt: new Date(Date.UTC(2026, 9, 20 - i)).toISOString().slice(0, 10),
  metricType: 'weight', value: 70 + i % 5, createdAt: now, source: 'manual', status: 'active', correctsId: null, externalId: null,
}));
const long = { ...sample, measurements };
const stored = readRecord(JSON.stringify(long), now, deviceId);
// Synthetic rows so every declared field is sent at least once.
const at = (day: string) => day + 'T08:00:00.000Z';
const kept = { source: 'manual', status: 'active', correctsId: null };
const lab = (id: string, metricName: string, value: number, unit: string, day: string, extra = {}) =>
  ({ id, metricName, value, unit, referenceLow: null, referenceHigh: null, recordedAt: day, createdAt: at(day), ...kept, core: true, ...extra });
const vital = (metricType: string, value: number | string, day: string, extra = {}) =>
  ({ id: metricType + '-' + day, metricType, value, recordedAt: day, createdAt: at(day), ...kept, externalId: null, ...extra });
const supplement = (key: string, name: string, status: string, startedAt: string, day: string) => ({ id: key + '-' + day, supplementKey: key,
  supplementName: name, doseValue: 1000, doseUnit: 'IU', status, startedAt, changeType: status === 'active' ? 'started' : 'stopped', updatedAt: at(day), lamport: 1 });
const full = {
  ...sample,
  profile: { ...sample.profile, sex: 'male', birthYear: 1960, alcohol: 'drinks' },
  screenings: { ...sample.screenings, colorectalMethod: 'fit_annual', colorectalLastDate: '2026-03', colorectalResult: 'abnormal',
    colorectalFollowupStatus: 'scheduled', colorectalFollowupDate: '2026-12', lungSmokingHistory: 'current_smoker', lungPackYears: 30, prostateDiscussion: 'will_screen' },
  measurements: [...sample.measurements, vital('systolic_bp', 128, '2026-09-01'), vital('diastolic_bp', 81, '2026-09-01'),
    vital('systolic_bp', 90, '2026-07-01', { comparator: '<' }), vital('diastolic_bp', 60, '2026-07-01', { comparator: '<' }),
    vital('waist', 90, '2026-09-01'), vital('waist', 92, '2026-10-01'), vital('weight', 'unreadable', '2026-10-02')],
  labValues: [...sample.labValues, lab('ldl-limit', 'ldl', 1, 'mmol/L', '2026-08-01', { comparator: '<' }), lab('ldl-today', 'ldl', 2.5, 'mmol/L', '2026-10-21'),
    lab('creatinine-1', 'creatinine', 80, 'µmol/L', '2026-09-01'), lab('creatinine-0', 'creatinine', 85, 'µmol/L', '2026-03-01'),
    lab('psa-1', 'psa', 1.2, 'ng/mL', '2026-09-01'),
    lab('ferritin-1', 'ferritin', 120, 'µg/L', '2026-09-01', { core: undefined, referenceLow: 30, referenceHigh: 300 }),
    lab('ferritin-0', 'ferritin', 110, 'mmol/L', '2026-03-01', { core: undefined })],
  medications: sample.medications.map((row: object) => ({ ...row, doseValue: null, doseUnit: null })),
  medicationHistory: [{ id: 'statin-start', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg', changeType: 'started', updatedAt: at('2026-06-01'), lamport: 1 }],
  supplements: [supplement('vitamin_d', 'Vitamin D', 'active', '2026-01-01', '2026-01-01'), supplement('omega_3', 'Omega-3', 'stopped', '2025-01-01', '2026-02-01')],
  supplementHistory: [supplement('omega_3', 'Omega-3', 'active', '2025-01-01', '2025-01-01'), supplement('omega_3', 'Omega-3', 'stopped', '2025-01-01', '2026-02-01'),
    supplement('vitamin_d', 'Vitamin D', 'active', '2026-01-01', '2026-01-01')],
  screeningHistory: [{ id: 'colon-1', screening: 'colorectal', method: 'fit_annual', date: '2026-03', result: 'normal', createdAt: at('2026-03-10'), status: 'active', correctsId: null }],
  documents: [
    { id: 'scan-1', title: 'Knee MRI', type: 'scan_result', date: '2026-07-01', fileRef: 'Scans/knee.pdf', contentHash: 'sha256-x', mimeType: 'application/pdf', sourceFileName: 'knee.pdf',
      extractedText: '# Findings\n\nNormal.\n\n- one\n- two\n\n1. first\n2. second\n\n| a | b |\n| - | - |\n| 1 | 2 |', addedAt: at('2026-07-02') },
    { id: 'letter-1', title: 'Letter', type: 'clinic_letter', date: '2026-06-01', fileRef: '', contentHash: '', mimeType: '', extractedText: 'Seen today.', addedAt: at('2026-06-02') },
  ],
};
const records = {
  empty: newRecord(now, deviceId, 'en-NZ', 'Pacific/Auckland'),
  typical: sample, long,
  conventional: { ...sample, profile: { ...sample.profile, unitSystem: 'conventional' } },
  erased: buildErasedFile({ stored, own: stored, device: null, ctx: { now, deviceId } }),
  full, pressure: full, labs: full, waist: full,
};
// Which history each row asks for: [metric, series].
const HISTORY: Record<string, [string, string?]> = { full: ['ldl'], pressure: ['blood_pressure'], labs: ['ferritin', 'lab'], waist: ['whtr-summary', 'whtr'] };

function capture(name: string, record: string) {
  const edits = name === 'empty' ? [] : [
    name === 'pressure' ? { kind: 'medication', medicationKey: 7 }
      : parseProposedEdit('propose_medication_edit', { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' }),
    parseProposedEdit('propose_field_edit', name === 'erased' ? { field: 'systolicBp', value: 128, unit: 'mmHg' }
      : name === 'full' ? { field: 'ldlC', value: 2.2, unit: 'mmol/L' } : { field: 'ldlC', value: 130, unit: 'mg/dL' }),
  ];
  return {
    aboutPageFor: answeredText('aboutPageFor', name === 'empty' ? 'steps' : 'apob'),
    screenJson: answeredText('screenJson', record, now, deviceId, '{}', name === 'conventional').replace(/"ms":\d+/, '"ms":0'),
    historyJson: answeredText('historyJson', record, ...(HISTORY[name] ?? ['weight']).slice(0, 1), now, deviceId, '{}', ...(HISTORY[name] ?? []).slice(1)),
    chatEditsJson: answeredText('chatEditsJson', record, JSON.stringify(edits), now, deviceId, now.slice(0, 10), '{}'),
    remindersJson: answeredText('remindersJson', record, now, deviceId, name === 'empty' ? undefined : '{}'),
  };
}
const rows = Object.entries(records).map(([name, file]) => ({ name, ...capture(name, JSON.stringify(file)) }));

it('US-25 AC64 captures the same answers for XCTest', () => {
  const path = join(__dirname, '__fixtures__/required-answers.json');
  const text = JSON.stringify(rows, null, 2) + '\n';
  if (process.env.WRITE_REQUIRED_ANSWERS) writeFileSync(path, text);
  expect(readFileSync(path, 'utf8') === text).toBe(true);
  const hash = createHash('sha256').update(text).digest('hex');
  expect(readFileSync(join(__dirname, '../HealthRoadmapTests/RequiredAnswersTests.swift'), 'utf8')).toContain(hash);
});

/** Each declared field the answers send as a value, `Type.field` (a union's `Type.case.field`). */
async function sentFields(): Promise<Set<string>> {
  const schema = contractSchema();
  const types = schema.types as Record<string, Named>;
  const sent = new Set<string>();
  const walk = (type: WireType, value: unknown): void => {
    if (value == null) return;
    if (type.type === 'array') (value as unknown[]).forEach((item) => walk(type.items!, item));
    else if (type.type === 'map') Object.values(value as object).forEach((item) => walk(type.items!, item));
    else if (type.type === 'ref') {
      const shape = types[type.ref!];
      const object = value as Record<string, unknown>;
      const fields = shape.type === 'object' ? shape.fields : shape.type === 'union'
        ? shape.cases.find((c) => c.tag === object[shape.discriminator])?.fields ?? [] : [];
      const at = shape.type === 'union' ? `${type.ref}.${String(object[shape.discriminator])}` : type.ref;
      for (const field of fields) {
        if (object[field.name] == null) continue;
        sent.add(`${at}.${field.name}`);
        walk(field, object[field.name]);
      }
    }
  };
  for (const row of rows) for (const door of ['screenJson', 'historyJson', 'chatEditsJson', 'remindersJson'] as const) {
    walk((schema.doors[door] as { result: WireType }).result, JSON.parse(row[door]));
  }
  const check = (name: keyof typeof readerAnswers, json: string) => {
    const value = JSON.parse(json);
    const parsed = readerAnswers[name].parse(value);
    walk((schema.doors[name] as { result: WireType }).result, parsed);
    return parsed;
  };
  for (const file of Object.values(records)) check('healthWritesJson', answeredText('healthWritesJson', JSON.stringify(file), now, deviceId));
  for (const row of rows) check('aboutPageFor', row.aboutPageFor);
  const index = readerAnswers.libraryIndexJson.parse(JSON.parse(answeredText('libraryIndexJson')));
  walk((schema.doors.libraryIndexJson as { result: WireType }).result, index);
  for (const { pages } of index.groups) for (const { id } of pages) {
    expect(check('libraryPageJson', answeredText('libraryPageJson', id))).toMatchObject({ id });
  }
  expect(check('libraryPageJson', answeredText('libraryPageJson', 'missing'))).toBeNull();

  // A second unreadable copy exercises the warning on an erase that lands (US-10 AC4a).
  const drive = new FakeDrive();
  drive.put(await recordWith(['2026-10-01'], 'web'));
  const answer = drive.answer.bind(drive);
  drive.answer = (url, headers, body, method) => {
    const u = new URL(url);
    if (u.searchParams.get('q')?.includes('chat-history.json')) return { status: 500, headers: {}, body: '' };
    if (u.pathname.endsWith('/files/other')) {
      return { status: 200, headers: {}, body: u.searchParams.has('alt') ? '{' : '{"version":"1"}' };
    }
    const response = answer(url, headers, body, method);
    if (u.searchParams.get('q')?.includes('health-roadmap.json')) response.body = '{"files":[{"id":"file-1"},{"id":"other"}]}';
    return response;
  };
  const { engine } = await phone(drive);
  expect(check('cloudErase', await engine.cloudErase(null, now))).toMatchObject({ success: false });
  check('cloudOpen', await engine.cloudOpen('google-drive', deviceId, false, false));
  expect(check('cloudErase', await engine.cloudErase(null, now))).toMatchObject({ erased: true, warning: expect.any(String) });
  return sent;
}

it('the synthetic records send every declared field at least once', async () => {
  const types = contractSchema().types as Record<string, Named>;
  const declared = Object.entries(types).flatMap(([name, shape]) => shape.type === 'object' ? shape.fields.map((f) => `${name}.${f.name}`)
    : shape.type === 'union' ? shape.cases.flatMap((c) => c.fields.map((f) => `${name}.${c.tag}.${f.name}`)) : []);
  const reached = new Set(Object.keys(JSON.parse(readFileSync(join(__dirname, '__fixtures__/required-answer-shapes.json'), 'utf8')).types));
  const sent = await sentFields();
  expect(declared.filter((path) => reached.has(path.split('.')[0]) && !sent.has(path))).toEqual([]);
});

it('aboutPageFor gives the measure’s link or null', () => {
  const links = rows.map(({ aboutPageFor }) => readerAnswers.aboutPageFor.parse(JSON.parse(aboutPageFor)));
  expect(links[0]).toBeNull();
  expect(links[1]).toEqual({ id: 'cholesterol-apob', title: 'Cholesterol and ApoB' });
});

it('screenJson keeps My health when the plan needs details', () => {
  const screens = rows.map(({ screenJson }) => DOORS.screenJson.result.parse(JSON.parse(screenJson)));
  expect(screens.map((s) => s.myData.unitSystem)).toEqual(['si', 'si', 'si', 'conventional', 'si', 'si', 'si', 'si', 'si']);
  expect(screens.map((s) => s.plan.planError === true)).toEqual([true, false, false, false, true, false, false, false, false]);
  expect(screens[1].plan.sections?.length).toBeGreaterThan(0);
  expect(screens[3].plan.usProducts?.length).toBeGreaterThan(0);
  expect(screens[4].myData.eraseEpoch).toBe(1);
});

it('historyJson keeps every row and the display unit', () => {
  const histories = rows.map(({ historyJson }) => DOORS.historyJson.result.parse(JSON.parse(historyJson)));
  expect(histories.map((h) => h.rows.length)).toEqual([0, 1, 730, 1, 0, 3, 3, 3, 2]);
  expect(histories.map((h) => h.unit)).toEqual(['kg', 'kg', 'kg', 'lbs', 'kg', 'mmol/L', 'mmHg', 'µg/L', '']);
  expect(histories[2].rows.at(-1)?.id).toBe('weight-729');
  expect(histories[5].markers?.map((m) => m.id)).toEqual(['statin-start']);
  expect(histories[5].rows.find((r) => r.id === 'ldl-limit')?.bound).toBe(1);
  expect(histories[6].rows.some((r) => r.systolicLimit && r.diastolicLimit)).toBe(true);
  expect(histories[7].unitsNote).toBeTruthy();
});

it('chatEditsJson carries undo and seen unchanged and can refuse the review alone', () => {
  const edits = rows.map(({ chatEditsJson }) => DOORS.chatEditsJson.result.parse(JSON.parse(chatEditsJson)));
  expect(edits[0]).toEqual({ medications: null, review: null });
  expect(edits[1].medications?.undo).toMatchObject({ kind: 'chatUndo' });
  expect(edits[2].review?.seen).toEqual([['ldl:2026-10-21', null]]);
  expect(edits[3].review?.lines[0].text).toContain('mg/dL');
  expect(edits[4].review?.refusal).toBeTruthy();
  expect(edits[4].medications?.lines).toHaveLength(1);
  expect(edits[5].review?.lines[0].replaces).toBeTruthy();
  expect(edits[6].medications).toMatchObject({ lines: [], undo: null });
  expect(edits[6].medications?.refusal).toBeTruthy();
});

it('remindersJson returns firstSeen only when asked and advances the epoch on erase', () => {
  const lists = rows.map(({ remindersJson }) => DOORS.remindersJson.result.parse(JSON.parse(remindersJson)));
  expect(lists.map((list) => list.firstSeen)).toEqual([undefined, {}, {}, {}, {}, {}, {}, {}, {}]);
  expect(lists.map((list) => list.eraseEpoch)).toEqual([0, 0, 0, 0, 1, 0, 0, 0, 0]);
  expect(lists[1].notifications[0].hour).toBe(9);
});
