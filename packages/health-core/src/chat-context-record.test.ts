/**
 * US-77 AC15: the iPhone app's chat turn reads the record plan the phone shows. buildChatContextJson's 'record'
 * composition, over the payload the app sends (ios/engine/app-doors.ts chatContextJson), carries exactly the record
 * plan's cards and shown numbers (computeRecordPlan's), no full-plan card, grade, eGFR or non-HDL, and missingInputs
 * only the fields the record plan reads. The default ('full', every other chat) is unchanged. run_roadmap answers
 * an app turn with the record composition too. Synthetic records only.
 */
import { describe, expect, it } from 'vitest';
import { currentValueRows } from './blood-tests';
import { buildChatContextJson, chatContextOf } from './chat-context';
import { fileScreeningRows } from './file-inputs';
import type { ApiMedication } from './mappings';
import { migrateFile } from './migrate';
import { computePlan } from './plan';
import { derivePlanInputs } from './plan-inputs';
import { computeRecordPlan, type RecordMeasures } from './record-plan';
import { recordGoldenRecords, recordGrid, baseRecord } from './record-plan.fixtures';
import type { RoadmapFile } from './roadmap-file';
import { roadmapToolResults } from './run-roadmap';

/** The payload the iPhone app sends with a question: app-doors.ts chatContextJson's lines. */
function appPayload(file: RoadmapFile) {
  const { inputs, unitSystem } = derivePlanInputs(file);
  return chatContextOf(inputs, unitSystem, file.medications as unknown as ApiMedication[], fileScreeningRows(file.screenings), currentValueRows(file));
}

const parse = (json: string | null) => (json === null ? null : JSON.parse(json));
const RECORDS: Array<[string, RoadmapFile]> = [
  ...Object.entries(recordGoldenRecords()).map(([name, raw]): [string, RoadmapFile] => [name, migrateFile(raw, { deviceId: 'record-chat', now: '2026-09-01T00:00:00Z' })]),
  ...recordGrid(),
];
/** The record plan's shown numbers, by the type's own keys. */
const RECORD_MEASURE_KEYS: ReadonlyArray<keyof RecordMeasures> = ['heightCm', 'idealBodyWeight', 'proteinTarget', 'bmi', 'waistToHeightRatio', 'age', 'knownMinor'];

describe("US-77 AC15: the app's chat context is the record plan", () => {
  it.each(RECORDS)('%s: its cards are the record plan\'s, with none of the full plan\'s own', (_name, file) => {
    const now = new Date();
    const record = computeRecordPlan(file, now);
    const app = parse(buildChatContextJson(appPayload(file), undefined, 'record'));
    if (!record) {
      expect(app?.currentSuggestions).toBeUndefined();
      return;
    }
    // Card for card: id, category, priority, title and the words the phone shows.
    expect(app.currentSuggestions).toEqual(record.suggestions.map((s) => ({ id: s.id, category: s.category, priority: s.priority, title: s.title, description: s.description })));
    // The full plan's own cards (its ids the record plan lacks) are absent.
    const recordIds = new Set(record.suggestions.map((s) => s.id));
    const fullOnly = computePlan(file, now).results.suggestions.map((s) => s.id).filter((id) => !recordIds.has(id));
    const appIds = app.currentSuggestions.map((s: { id: string }) => s.id);
    for (const id of fullOnly) expect(appIds).not.toContain(id);
  });

  it.each(RECORDS)('%s: its numbers are the record plan\'s shown measures, with no grade, eGFR or non-HDL', (_name, file) => {
    const record = computeRecordPlan(file, new Date());
    const app = parse(buildChatContextJson(appPayload(file), undefined, 'record'));
    if (!record) return expect(app?.derivedValues).toBeUndefined();
    for (const key of Object.keys(app.derivedValues)) expect(RECORD_MEASURE_KEYS).toContain(key);
    for (const [key, value] of Object.entries(app.derivedValues)) expect(value).toEqual(record.measures[key as keyof RecordMeasures]);
    expect(app.profile.age).toEqual(record.measures.age);
    // missingInputs names only the fields the record plan reads.
    for (const field of app.missingInputs) expect(['sex', 'birthYear', 'heightCm']).toContain(field);
  });

  it('the rows on record are the same for both compositions; only the plan parts differ', () => {
    const file = RECORDS.find(([name]) => name === 'man 56, creatinine 160')![1];
    const full = parse(buildChatContextJson(appPayload(file)));
    const app = parse(buildChatContextJson(appPayload(file), undefined, 'record'));
    for (const key of ['profile', 'latestValues', 'units', 'measurementHistory', 'medications', 'screenings']) expect(app[key]).toEqual(full[key]);
    expect(Object.keys(app).sort()).toEqual(Object.keys(full).sort());
    expect(full.derivedValues.eGFR).toBeDefined();
    expect(app.derivedValues.eGFR).toBeUndefined();
  });

  it("the default is the full plan, byte for byte: every other chat's context", () => {
    for (const [, file] of RECORDS) {
      const payload = appPayload(file);
      expect(buildChatContextJson(payload)).toBe(buildChatContextJson(payload, undefined, 'full'));
    }
  });

  it("run_roadmap answers the app's turn with the record composition, every other turn with the full plan", () => {
    const file = baseRecord();
    const blocks = [{ type: 'tool_use', id: 't1', name: 'run_roadmap', input: { values: [{ field: 'ldlC', value: 6.5, unit: 'mmol/L' }] } }];
    const roadmapOf = (app: boolean) => JSON.parse(roadmapToolResults(blocks, appPayload(file), undefined, app)!.results[0].content).roadmap;
    const recordIds = new Set(computeRecordPlan(file, new Date())!.suggestions.map((s) => s.id));
    const app = roadmapOf(true);
    const web = roadmapOf(false);
    for (const s of app.currentSuggestions) expect(recordIds.has(s.id)).toBe(true);
    expect(web.currentSuggestions.some((s: { id: string }) => !recordIds.has(s.id))).toBe(true);
    expect(app.derivedValues.bmiCategory).toBeUndefined();
    expect(web.derivedValues.bmiCategory).toBeDefined();
  });

  it("a stated creatinine that loses the eGFR withholds the protein card in the app's answer too", () => {
    const file = baseRecord();
    // A creatinine stated with no usable unit: the run uses none, so a saved eGFR would be lost; here a stated one is refused.
    const blocks = [{ type: 'tool_use', id: 't1', name: 'run_roadmap', input: { values: [{ field: 'creatinine', value: 90, unit: 'umol/L' }], age: 56 } }];
    const roadmapOf = (app: boolean) => JSON.parse(roadmapToolResults(blocks, { ...appPayload(file), sex: undefined }, undefined, app)!.results[0].content);
    const app = roadmapOf(true);
    const web = roadmapOf(false);
    // Both withhold it, and both say why, with the same refusals.
    expect(web.roadmap.currentSuggestions.map((s: { id: string }) => s.id)).not.toContain('protein-target');
    expect(app.roadmap.currentSuggestions.map((s: { id: string }) => s.id)).not.toContain('protein-target');
    expect(app.rejected).toEqual(web.rejected);
  });
});
