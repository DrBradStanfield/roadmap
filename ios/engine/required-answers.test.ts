import { cases as layoutCases, splitCards } from './health-layout.test-helpers';
import { readCode } from '../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseProposedEdit } from '../../packages/health-core/src/chat-edits';
import { buildErasedFile } from '../../packages/health-core/src/erase';
import { MAX_COUNTER } from '../../packages/health-core/src/migrate';
import { CURRENT_SCHEMA_VERSION } from '../../packages/health-core/src/roadmap-file';
import { add, damagedCopy, FakeDropbox, FakeDrive, heldEraseNews, phone, recordWith, withOtherCopy } from './cloud.test-helpers';
import { context, move, preview, reportDraw } from './move-test.test-helpers';
import * as entry from './entry';
import { settledJson } from './app-doors';
import { eventPayloads, readerAnswers } from './contract-reader-answers';
import { DOORS } from './contract';
import type { Named, WireType } from './contract-json';
import { contractSchema, engineDoorsSwift, generatedFiles } from './contract-swift';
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
const at = (day: string) => day + 'T08:00:00.000Z';
const supplement = (key: string, name: string, status: string, startedAt: string, day: string) => ({ id: key + '-' + day, supplementKey: key,
  supplementName: name, doseValue: 1000, doseUnit: 'IU', status, startedAt, changeType: status === 'active' ? 'started' : 'stopped', updatedAt: at(day), lamport: 1 });
const long = { ...sample, measurements, profile: { ...sample.profile, birthYear: 1960 },
  screenings: { ...sample.screenings, colorectalMethod: 'fit_annual', colorectalLastDate: '2023-03', colorectalResult: 'normal' },
  supplements: [...sample.supplements, supplement('custom_taurine', 'Taurine', 'stopped', '2025-01-01', '2026-02-01')] };
const stored = readRecord(JSON.stringify(long), now, deviceId);
const kept = { source: 'manual', status: 'active', correctsId: null };
const lab = (id: string, metricName: string, value: number, unit: string, day: string, extra = {}) =>
  ({ id, metricName, value, unit, referenceLow: null, referenceHigh: null, recordedAt: day, createdAt: at(day), ...kept, core: true, ...extra });
const vital = (metricType: string, value: number | string, day: string, extra = {}) =>
  ({ id: metricType + '-' + day, metricType, value, recordedAt: day, createdAt: at(day), ...kept, externalId: null, ...extra });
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
    lab('total-1', 'total_cholesterol', 5.2, 'mmol/L', '2026-09-01'), lab('hdl-1', 'hdl', 1.3, 'mmol/L', '2026-09-01'),
    lab('ferritin-1', 'ferritin', 120, 'µg/L', '2026-09-01', { core: undefined, referenceLow: 30, referenceHigh: 300 }),
    lab('ferritin-0', 'ferritin', 110, 'mmol/L', '2026-03-01', { core: undefined })],
  medications: [...sample.medications.map((row: object) => ({ ...row, doseValue: null, doseUnit: null })),
    { id: 'pcsk9i-ml', medicationKey: 'pcsk9i', drugName: 'yes', doseValue: 1, doseUnit: 'mL', updatedAt: at('2026-06-01'), lamport: 1 }],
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
  conventional: { ...sample, profile: { ...sample.profile, unitSystem: 'conventional' },
    supplements: [...sample.supplements, supplement('product_microvitamin_capsules', 'MicroVitamin Capsules', 'active', '2026-01-01', '2026-01-01')] },
  erased: buildErasedFile({ stored, own: stored, device: null, ctx: { now, deviceId } }),
  full, pressure: full, labs: full, waist: full,
};
// [metric, series]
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

async function settle(name: keyof typeof readerAnswers, ...args: unknown[]) {
  expect(answeredText(name, ...args, now, deviceId)).toBe('');
  await new Promise(resolve => setTimeout(resolve, 0));
  const text = settledJson();
  expect(JSON.parse(text).ok).toBe(true);
  return text;
}

async function chatAnswers() {
  const exchange = JSON.stringify({ conversationId: 'c1', isNew: true, userText: 'Question', assistantText: 'Answer', isFallback: true });
  const recorded = await settle('chatRecordExchangeJson', null, exchange);
  const { value } = readerAnswers.chatRecordExchangeJson.parse(JSON.parse(recorded));
  const list = await settle('chatListJson', value);
  const messages = await settle('chatMessagesJson', value, 'c1');
  const deleted = await settle('chatDeleteJson', value, 'c1');
  const refused = await settle('chatRecordExchangeJson', JSON.parse(deleted).value, exchange);
  return { recorded, list, messages, deleted, refused };
}

function replay(name: string, capture: unknown) {
  const path = join(__dirname, `__fixtures__/${name}-answers.json`);
  const text = JSON.stringify(capture, null, 2) + '\n';
  if (process.env.WRITE_REQUIRED_ANSWERS) writeFileSync(path, text);
  expect(readFileSync(path, 'utf8') === text).toBe(true);
  const hash = createHash('sha256').update(text).digest('hex');
  expect(readCode(join(__dirname, '../HealthRoadmapTests/RequiredAnswersTests.swift'))).toContain(hash);
}

it('US-25 AC64 captures the same answers for XCTest', () => replay('required', rows));

it('US-25 AC72 gives each Swift chat call its decoder and reads saved beside value', () => {
  const swift = engineDoorsSwift();
  for (const [name, type] of Object.entries({
    ChatListJson: '[ChatConversation]', ChatMessagesJson: '[ChatMessage]', ChatDeleteJson: 'String', ChatRecordExchangeJson: 'ChatRecorded',
  })) {
    const door = name[0].toLowerCase() + name.slice(1);
    expect(swift).toContain(`throws -> ${type} {\n        try settled(${type}.self, "${door}", [historyText`);
    expect(swift).not.toContain(`func door${name}<`);
  }
  expect(swift).toContain('try settled(PhoneEraseAnswer.self, "erasePhoneJson", [recordText');
  expect(generatedFiles()['HealthRoadmap/Engine/Generated/EngineAnswers.swift']).toContain('extension ChatRecorded: SettledWhole {}');
});

it('US-25 AC72 records a reply but cannot put it back after deletion', async () => {
  const chat = await chatAnswers();
  const deleted = readerAnswers.chatDeleteJson.parse(JSON.parse(chat.deleted).value);
  expect(JSON.parse(deleted).conversations[0]).toMatchObject({ deleted: true, messages: [] });
  expect(readerAnswers.chatRecordExchangeJson.parse(JSON.parse(chat.recorded)).saved).toBe(true);
  expect(readerAnswers.chatRecordExchangeJson.parse(JSON.parse(chat.refused))).toEqual({ value: deleted, saved: false });
  expect(readerAnswers.chatListJson.parse(JSON.parse(chat.list).value)).toEqual([{ id: 'c1', title: 'Question', createdAt: now, updatedAt: now }]);
  expect(readerAnswers.chatMessagesJson.parse(JSON.parse(chat.messages).value)).toMatchObject([
    { role: 'user', content: 'Question' }, { role: 'assistant', content: 'Answer', isFallback: true },
  ]);
  replay('chat', chat);
});

async function cloudEvents() {
  const box = new FakeDropbox();
  const record = await recordWith([], 'web');
  const { engine, state } = await phone(box, JSON.stringify(record));
  box.put({ ...record, schemaVersion: CURRENT_SCHEMA_VERSION + 1, meta: { ...record.meta, eraseEpoch: 3 } });
  await engine.cloudOpen('dropbox', deviceId, false, false);
  const [failure, failed] = state.events[0];
  expect(failure).toBe('failed');
  box.put(record);
  const { erase } = JSON.parse(await engine.cloudOpen('dropbox', deviceId, false, false));
  engine.cloudEdit(add('2026-10-07'), erase, 'si', now);
  await engine.cloudFlush();
  box.put(await recordWith(['2026-10-09'], 'web'));
  await engine.cloudRefresh();
  const synced = state.events.filter(([event]) => event === 'synced').map(([, payload]) => payload);
  return { failed, synced: [...new Set(synced)] };
}

it('US-25 AC72 reports a newer record, a save and a fresh read', async () => {
  const events = await cloudEvents();
  expect(eventPayloads.failed.parse(JSON.parse(events.failed))).toEqual({ kind: 'too-new', eraseEpoch: 3, phase: 'open' });
  expect(events.synced.map(word => eventPayloads.synced.parse(word))).toEqual(['', 'read']);
  replay('event', events);
});

// `Type.field` or `Type.case.field` for a union.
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
  walk(schema.doors.screenJson.result!, DOORS.screenJson.result.parse(splitCards()));
  for (const record of [...Object.values(layoutCases), records.conventional, full]) {
    const value = JSON.parse(entry.screenJson(JSON.stringify(record), now, deviceId, '{}', true, 'USA', true));
    walk(schema.doors.screenJson.result!, DOORS.screenJson.result.parse(value));
  }
  const check = (name: keyof typeof readerAnswers, json: string) => {
    const value = JSON.parse(json);
    const parsed = readerAnswers[name].parse(value);
    walk((schema.doors[name] as { result: WireType }).result, parsed);
    return parsed;
  };
  const draws = new FakeDropbox();
  draws.put(reportDraw());
  const { engine: moves } = await phone(draws);
  const opened = JSON.parse(await moves.cloudOpen('dropbox', deviceId, false, false));
  const ask = (request: object) => check('moveTestJson', moves.moveTestJson(JSON.stringify({ record: opened.record, ...request })));
  ask({ ...context, kind: 'eligible' });
  ask(preview);
  ask({ ...preview, to: preview.from });
  const save = { ...move, target: 'cloud', erase: opened.erase };
  ask(save);
  ask({ ...save, keep: { b: 'held' } });
  const box = new FakeDropbox();
  box.put(await recordWith([], 'web'));
  const { engine: cloud } = await phone(box);
  const { erase } = JSON.parse(await cloud.cloudOpen('dropbox', deviceId, false, false));
  const choice = JSON.stringify({ kind: 'labArchive', sourceFileName: 'Labs.pdf', mimeType: 'application/pdf',
    reportDay: null, contentHash: 'sha256-labs' });
  const labs = JSON.stringify({ classification: 'lab_report', values: [], additionalValues: [] });
  const bytes = new Uint8Array([1, 2]).buffer;
  const saved = await cloud.documentSave('', labs, choice, bytes, erase, now, deviceId);
  expect(check('documentSave', saved)).toStrictEqual(JSON.parse(saved));
  expect(JSON.parse(saved)).toMatchObject({ saved: 1, stored: true });
  const local = await entry.documentSave(JSON.stringify(sample), labs, choice, null, '', now, deviceId);
  expect(check('documentSave', local)).toStrictEqual(JSON.parse(local));
  expect(JSON.parse(local).stored).toBeNull();

  const plan = entry.planJson(JSON.stringify(sample), now, deviceId);
  const sections = JSON.parse(entry.sectionsJson(plan));
  expect(sections.length).toBeGreaterThan(0);
  expect(check('sectionsJson', JSON.stringify(sections))).toStrictEqual(sections);
  const files = JSON.stringify([{ name: 'Labs.pdf' }, { zip: 'Labs.zip', path: 'labs/a.pdf' }]);
  const names = entry.fileNamesJson(files);
  expect(check('fileNamesJson', names)).toStrictEqual(JSON.parse(names));
  expect(check('numberJson', entry.numberJson('1.5'))).toBe(1.5);
  expect(check('numberJson', entry.numberJson('invalid'))).toBeNull();
  for (const name of ['medicationRecordsRulesJson', 'labResultsRulesJson'] as const) {
    const rules = entry[name]();
    expect(check(name, rules)).toStrictEqual(JSON.parse(rules));
  }

  const refusal = newerReminder(MAX_COUNTER);
  walk(schema.doors.remindersJson.refusal!, DOORS.remindersJson.refusal.parse(refusal));
  const { failed } = await cloudEvents();
  walk(schema.eventPayloads.failed, eventPayloads.failed.parse(JSON.parse(failed)));
  walk(schema.eventPayloads.failed, eventPayloads.failed.parse((await heldEraseNews(damagedCopy(1))).at(-1)));
  const chat = await chatAnswers();
  const erased = await settle('erasePhoneJson', JSON.stringify(records.empty), JSON.parse(chat.recorded).value);
  const result = readerAnswers.erasePhoneJson.parse(JSON.parse(erased).value);
  expect(JSON.parse(result.record).meta.eraseEpoch).toBe(1);
  walk(schema.doors.erasePhoneJson.settled!, result);
  for (const [name, text] of [['chatListJson', chat.list], ['chatMessagesJson', chat.messages], ['chatRecordExchangeJson', chat.recorded]] as const) {
    const type = schema.doors[name].settled!;
    const envelope = JSON.parse(text);
    walk(type, readerAnswers[name].parse(type.whole ? envelope : envelope.value));
  }
  for (const file of Object.values(records)) check('healthWritesJson', answeredText('healthWritesJson', JSON.stringify(file), now, deviceId));
  for (const row of rows) check('aboutPageFor', row.aboutPageFor);
  const index = readerAnswers.libraryIndexJson.parse(JSON.parse(answeredText('libraryIndexJson')));
  walk((schema.doors.libraryIndexJson as { result: WireType }).result, index);
  for (const { pages } of index.groups) for (const { id } of pages) {
    expect(check('libraryPageJson', answeredText('libraryPageJson', id))).toMatchObject({ id });
  }
  expect(check('libraryPageJson', answeredText('libraryPageJson', 'missing'))).toBeNull();

  const drive = withOtherCopy(new FakeDrive(), '{');
  drive.put(await recordWith(['2026-10-01'], 'web'));
  const answer = drive.answer.bind(drive);
  drive.answer = (url, headers, body, method) => (new URL(url).searchParams.get('q')?.includes('chat-history.json')
    ? { status: 500, headers: {}, body: '' } : answer(url, headers, body, method));
  const { engine } = await phone(drive);
  expect(check('cloudErase', await engine.cloudErase(null, now))).toMatchObject({ success: false });
  check('cloudOpen', await engine.cloudOpen('google-drive', deviceId, false, false));
  expect(check('cloudErase', await engine.cloudErase(null, now))).toMatchObject({ erased: true, warning: expect.any(String) });
  const optedIn = { ...records.empty, reminderOptIn: { status: 'active' as const, token: 'test-token-good', email: 'user@example.com', provider: 'dropbox' as const, updatedAt: now, lamport: 1 } };
  const optedBox = new FakeDropbox();
  optedBox.put(optedIn);
  const opted = await phone(optedBox);
  check('cloudOpen', await opted.engine.cloudOpen('dropbox', deviceId, false, false));
  expect(check('cloudErase', await opted.engine.cloudErase(null, now))).toMatchObject({ erased: true, cancel: ['test-token-good'] });
  const fullBox = new FakeDropbox();
  fullBox.put(await recordWith(['2026-10-01'], 'web'));
  fullBox.full = true;
  const refused = await phone(fullBox);
  check('cloudOpen', await refused.engine.cloudOpen('dropbox', deviceId, false, false));
  expect(check('cloudErase', await refused.engine.cloudErase(null, now))).toMatchObject({ success: false, erased: true, refused: true });
  return sent;
}

it('the synthetic records send every declared field at least once', async () => {
  const types = contractSchema().types as Record<string, Named>;
  const declared = Object.entries(types).flatMap(([name, shape]) => shape.type === 'object' ? shape.fields.map((f) => `${name}.${f.name}`)
    : shape.type === 'union' ? shape.cases.flatMap((c) => c.fields.map((f) => `${name}.${c.tag}.${f.name}`)) : []);
  const reached = new Set(Object.keys(JSON.parse(readFileSync(join(__dirname, '__fixtures__/required-answer-shapes.json'), 'utf8')).types));
  const sent = await sentFields();
  // An older app reads the retired product fields as absent.
  const retired = new Set(['ScreenPlan.usProducts', 'Suggestion.usProduct', 'PlanSection.ownershipLine', 'TopicSection.ownershipLine',
    'USProduct.name', 'USProduct.line', 'USProduct.url', 'SupplementPoint.text', 'SupplementPoint.sources']);
  expect(declared.filter((path) => reached.has(path.split('.')[0]) && !sent.has(path) && !retired.has(path))).toEqual([]);
  expect([...retired].filter((path) => sent.has(path)), 'a retired field is sent again: drop it from the list').toEqual([]);
});

it('aboutPageFor gives the measure’s link or null', () => {
  const links = rows.map(({ aboutPageFor }) => readerAnswers.aboutPageFor.parse(JSON.parse(aboutPageFor)));
  expect(links[0]).toBeNull();
  expect(links[1]).toEqual({ id: 'cholesterol-apob', title: 'Cholesterol and ApoB', label: 'About Cholesterol and ApoB' });
});

it('US-80 AC8 keeps points and sends the three links on Capsules ingredients', () => {
  const screen = DOORS.screenJson.result.parse(JSON.parse(rows[3].screenJson));
  const capsules = screen.myData.supplements.list?.rows.find(row => row.key === 'product_microvitamin_capsules')?.product;
  expect(capsules?.points).toEqual([]);
  expect(capsules?.inside.flatMap(row => row.sources ?? [])).toHaveLength(3);
});

it('US-07 AC1: screenJson offers the cervical methods in order', () => {
  const screen = DOORS.screenJson.result.parse(JSON.parse(rows[1].screenJson));
  const fields = screen.myData.screenings.flatMap(section => section.groups.flatMap(group => group.fields));
  expect(fields.find(field => 'key' in field && field.key === 'cervical_method')).toMatchObject({
    options: ['', 'hpv_every_5yr', 'hpv_self_every_3yr', 'cotest_every_5yr', 'pap_every_3yr', 'other', 'not_yet_started'].map(value => ({ value })),
  });
});

it('screenJson keeps My health when the plan needs details', () => {
  const screens = rows.map(({ screenJson }) => DOORS.screenJson.result.parse(JSON.parse(screenJson)));
  expect(screens.map((s) => s.myData.unitSystem)).toEqual(['si', 'si', 'si', 'conventional', 'si', 'si', 'si', 'si', 'si']);
  expect(screens.map((s) => s.plan.planError === true)).toEqual([true, false, false, false, true, false, false, false, false]);
  expect(screens[1].plan.sections?.length).toBeGreaterThan(0);
  expect(screens[1].plan.sections?.flatMap(section => section.cards.flatMap(card => card.suggestions))
    .find(s => s.id === 'sleep-cool-room')?.plain).toBe(true);
  expect(screens[3].plan.usProducts).toBeUndefined();
  expect(screens[3].myData.supplements.list?.rows.some((row) => row.product)).toBe(true);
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

function newerReminder(eraseEpoch: unknown, schemaVersion = CURRENT_SCHEMA_VERSION + 1, door = 'remindersJson') {
  const record = JSON.stringify({ ...records.empty, schemaVersion, meta: { ...records.empty.meta, eraseEpoch } });
  return JSON.parse(answeredText(door, record, now, deviceId));
}

it('US-25 AC76 only the reminders refusal carries a checked header', () => {
  expect(engineDoorsSwift().match(/refusal: \w+\.self/g)).toEqual(['refusal: ReminderRefusal.self']);
  expect(engineDoorsSwift()).toContain('call("remindersJson", arguments, refusal: ReminderRefusal.self)');
  const base = newerReminder(3, CURRENT_SCHEMA_VERSION + 1, 'planJson');
  expect(base).toMatchObject({ ok: false, kind: 'refused', reason: 'record-too-new' });
  expect(base).not.toHaveProperty('reminderHeader');
  for (const eraseEpoch of [0, 1, 2, 3, MAX_COUNTER]) {
    expect(newerReminder(eraseEpoch)).toEqual({ ...base, reminderHeader: { schemaVersion: CURRENT_SCHEMA_VERSION + 1, eraseEpoch } });
  }
  for (const bad of [undefined, null, -1, 1.5, '3', true, MAX_COUNTER + 1]) expect(newerReminder(bad)).toEqual(base);
  expect(newerReminder(3, CURRENT_SCHEMA_VERSION + 1.5)).toEqual(base);
});

it('remindersJson returns firstSeen only when asked and advances the epoch on erase', () => {
  const lists = rows.map(({ remindersJson }) => DOORS.remindersJson.result.parse(JSON.parse(remindersJson)));
  expect(lists.map((list) => list.firstSeen)).toEqual([undefined, {}, {}, {}, {}, {}, {}, {}, {}]);
  expect(lists.map((list) => list.eraseEpoch)).toEqual([0, 0, 0, 0, 1, 0, 0, 0, 0]);
  expect(lists[1].notifications[0].hour).toBe(9);
});
