// US-07 AC37/38, US-06 AC39, US-77 AC52, Brad 2026-12-26. Record screens have no medicine cascade.
import { describe, expect, it } from 'vitest';
import { screenJson } from './entry';
import { chatContextJson } from './app-doors';
import { newRecord } from './my-data';
import { buildChatContextJson, buildRecordChatContextJson, chatContextOf } from '@roadmap/health-core/chat-context';
import { getPlan } from '../../packages/health-core/src/mcp-read-tools';
import { derivePlanInputs } from '@roadmap/health-core/plan-inputs';
import { runRoadmap } from '@roadmap/health-core/run-roadmap';
import { LDL_THRESHOLDS } from '@roadmap/health-core/units';
import { rawDose } from '@roadmap/health-core/mappings';
import { currentValueRows } from '@roadmap/health-core/blood-tests';
import { upsertMedication } from '@roadmap/health-core/state-edits';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import type { Suggestion } from '@roadmap/health-core/types';
import type { RecordSession } from '@roadmap/health-core/record-session';
import { screenReader } from '../../widget-src/src/storage/record-screen';
import { apply, at, NOW } from '../../widget-src/src/components/my-data-records.fixture';

const now = new Date(NOW);
function labs(...rows: [string, number, number][]) {
  let file = apply(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', sex: 'male', birthYear: 1970, height: 180 });
  for (const [metric, value, ago] of rows) file = apply(file, { kind: 'add', metric, value, day: at(ago) });
  return file;
}
function webPayload(f: RoadmapFile) {
  const { inputs, unitSystem } = derivePlanInputs(f, rawDose, now);
  return chatContextOf(inputs, unitSystem, f.medications, [], currentValueRows(f));
}
const phonePayload = (f: RoadmapFile) => JSON.parse(chatContextJson(JSON.stringify(f), NOW, 'phone'));
const chat = (payload: unknown) => JSON.parse(buildChatContextJson(payload, undefined, { now })!).currentSuggestions;
const readers: Record<string, (f: RoadmapFile) => Suggestion[]> = {
  'get_plan / CLI / MCP': f => JSON.parse(getPlan(f, NOW).text).suggestions,
  'own-key chat with web payload': f => chat(webPayload(f)),
  'full context with iPhone payload': f => chat(phonePayload(f)),
};
const nexlizet = 'bempedoic_acid_ezetimibe';
function treated(drugName: string) {
  const file = upsertMedication(labs(['ldl', 4, 1]), { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg' }, NOW).file;
  return upsertMedication(file, { medicationKey: 'bempedoic_acid', drugName, doseValue: null, doseUnit: null }, NOW).file;
}
const urgent = () => labs(['apob', 0.4, 3], ['ldl', 6, 1]);
const mixed = () => labs(['total_cholesterol', 4, 2], ['hdl', 1.5, 3], ['ldl', 6, 4]);
for (const [name, read] of Object.entries(readers)) describe(name, () => {
  const ids = (file: RoadmapFile) => read(file).map(s => s.id);
  it('A adds the newer urgent LDL without changing the marker', () => {
    expect(ids(urgent())).toContain('ldl-very-high');
    expect(ids(urgent())).not.toContain('lipid-diet');
    expect(ids(labs(['apob', 0.4, 1], ['ldl', 6, 1]))).not.toContain('ldl-very-high');
  });
  it('A keeps the active cascade and compares with the pair day, not the newest single', () => {
    const file = labs(['total_cholesterol', 6, 5], ['hdl', 1, 5], ['hdl', 2, 1], ['ldl', 6, 2]);
    file.medications = treated('none').medications;
    const before = read(file);
    expect(before.filter(s => s.id === 'ldl-very-high')).toHaveLength(1);
    const warning = before.find(s => s.id === 'ldl-very-high')!.description;
    expect(warning).toMatch(/Discuss treatment with your doctor\.$/);
    expect(warning).not.toContain('recommend statin therapy');
    expect(before.find(s => s.id === 'med-ezetimibe')?.description).toContain('non-HDL');
    file.labValues.find(r => r.metricName === 'ldl')!.recordedAt = at(5);
    expect(read(file)).toEqual(before.filter(s => s.id !== 'ldl-very-high'));
  });
  it('A preserves total cholesterol and the exact LDL boundary', () => {
    const f = labs(['apob', 0.4, 4], ['total_cholesterol', 8, 1], ['ldl', 6, 2]);
    const ldl = f.labValues.find(r => r.metricName === 'ldl')!;
    ldl.value = LDL_THRESHOLDS.veryHigh;
    const above = ids(f);
    expect(above).toEqual(expect.arrayContaining(['ldl-very-high', 'total-chol-high']));
    ldl.value -= 0.001;
    expect(ids(f)).toEqual(above.filter(id => id !== 'ldl-very-high'));
  });
  it('B never subtracts a limit or skips the newest total’s day', () => {
    const f = labs(['total_cholesterol', 5, 5], ['hdl', 1, 5], ['total_cholesterol', 6, 2], ['hdl', 2, 2], ['ldl', 6, 3]);
    expect(ids(f)).not.toContain('ldl-very-high');
    f.labValues.find(r => r.metricName === 'hdl' && r.recordedAt.startsWith(at(2)))!.comparator = '>';
    expect(ids(f)).toContain('ldl-very-high');
  });
  it('B falls through to LDL without a shared day', () => {
    expect(ids(mixed())).toContain('ldl-very-high');
  });
  it('US-07 AC38 falls through to LDL after a later total alone', () => {
    expect(ids(labs(['total_cholesterol', 5, 3], ['hdl', 1, 3], ['total_cholesterol', 6, 1], ['ldl', 6, 4]))).toContain('ldl-very-high');
  });
  it('US-07 AC38 the Lp(a) checklist asks for lipids until a total and an HDL are both on record', () => {
    const checklist = (f: RoadmapFile) => read(f).find(s => s.id === 'lpa-elevated')!.description;
    expect(checklist(labs(['lpa', 200, 1]))).toContain('Lipids — not tested');
    for (const metric of ['total_cholesterol', 'hdl']) {
      expect(checklist(labs(['lpa', 200, 1], [metric, 2, 2]))).toContain('Lipids — not tested');
    }
    expect(checklist(labs(['lpa', 200, 1], ['total_cholesterol', 5, 2], ['hdl', 1, 3]))).not.toContain('Lipids');
  });
  it('C skips ezetimibe only on active Nexlizet', () => {
    const f = apply(treated(nexlizet), { kind: 'add', metric: 'lpa', value: 200, day: at(1) });
    expect(read(f).find(s => s.id === 'lpa-elevated')?.description).toContain('Ezetimibe: taking');
    expect(ids(treated(nexlizet))).not.toContain('med-ezetimibe');
    expect(ids(treated(nexlizet))).toContain('med-statin-increase');
    for (const stopped of ['none', 'not_tolerated']) expect(ids(treated(stopped))).toContain('med-ezetimibe');
  });
});
const screens = {
  web: (file: RoadmapFile) => screenReader(() => ({ file, recordRevision: 1, eraseIdentity: 'test' } as RecordSession))(now, {}),
  iPhone: (file: RoadmapFile) => JSON.parse(screenJson(JSON.stringify(file), NOW, 'phone')),
};
for (const [name, read] of Object.entries(screens)) describe(name, () => {
  it('A shows no result card on a record screen (US-77 AC15)', () => {
    const cards = read(urgent()).plan.sections.flatMap((s: { cards: { suggestions: Suggestion[] }[] }) => s.cards.flatMap(c => c.suggestions));
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.map((c: Suggestion) => c.id)).not.toContain('ldl-very-high');
  });
  it('US-77 AC52 removes the non-HDL row after a later total alone', () => {
    const screen = read(labs(['total_cholesterol', 5, 4], ['hdl', 1, 4], ['total_cholesterol', 6, 2]));
    expect(screen.myData.planRows.cholesterol).not.toContain('nonHdl');
    expect(screen.plan.tiles).not.toContainEqual(expect.objectContaining({ key: 'nonHdl' }));
  });
  it('US-77 AC52 keeps the total’s day and difference after a later HDL alone', () => {
    const { myData, plan } = read(labs(['total_cholesterol', 5, 4], ['hdl', 1, 4], ['hdl', 2, 1]));
    expect(myData.planRows.cholesterol).toContain('nonHdl');
    expect(myData.planRows.nonHdlOpens).toBe('total_cholesterol');
    expect(myData.bloodTests.find((r: { metric: string }) => r.metric === myData.planRows.nonHdlOpens).latest.day).toBe(at(4));
    expect(plan.tiles).toContainEqual(expect.objectContaining({ key: 'nonHdl', value: '4.0' }));
  });
});
for (const [name, payload] of Object.entries({ web: webPayload, iPhone: phonePayload })) {
  it(`US-77 AC52 ${name} record chat omits suggestions and mixed-day non-HDL`, () => {
    const context = JSON.parse(buildRecordChatContextJson(payload(mixed()))!);
    expect(context.currentSuggestions).toBeUndefined();
    expect(context.derivedValues.nonHdlCholesterol).toBeUndefined();
  });
}

it('A dates a stated LDL without adding it to saved history', () => {
  const payload = webPayload(labs(['apob', 0.4, 3]));
  const run = runRoadmap(payload, { values: [{ field: 'ldlC', value: 6, unit: 'mmol/L', date: at(1) }] }, now);
  const context = JSON.parse(run.contextJson!);
  expect(context.measurementHistory.ldl).toBeUndefined();
  expect(context.currentSuggestions.map((s: Suggestion) => s.id)).toContain('ldl-very-high');
});
