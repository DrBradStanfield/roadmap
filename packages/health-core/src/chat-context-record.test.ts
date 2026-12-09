/**
 * US-77 AC15: the iPhone app's chat turn reads the record plan the phone shows. buildChatContextJson with the record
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
import { computeRecordPlan, recordComposition, type RecordMeasures } from './record-plan';
import { addCreatinine, addLabEgfr, baseRecord, recordGoldenRecords, recordGrid } from './record-plan.fixtures';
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
    const app = parse(buildChatContextJson(appPayload(file), undefined, recordComposition));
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
    const app = parse(buildChatContextJson(appPayload(file), undefined, recordComposition));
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
    const app = parse(buildChatContextJson(appPayload(file), undefined, recordComposition));
    for (const key of ['profile', 'latestValues', 'units', 'measurementHistory', 'medications', 'screenings']) expect(app[key]).toEqual(full[key]);
    expect(Object.keys(app).sort()).toEqual(Object.keys(full).sort());
    expect(full.derivedValues.eGFR).toBeDefined();
    expect(app.derivedValues.eGFR).toBeUndefined();
  });

  // The default ('full', every other chat) is held to the code before this composition by chat-context-digest.test.ts.

  it("run_roadmap answers the app's turn with the record composition, every other turn with the full plan", () => {
    const file = baseRecord();
    const blocks = [{ type: 'tool_use', id: 't1', name: 'run_roadmap', input: { values: [{ field: 'ldlC', value: 6.5, unit: 'mmol/L' }] } }];
    const roadmapOf = (app: boolean) => JSON.parse(roadmapToolResults(blocks, appPayload(file), undefined, app, app ? recordComposition : undefined)!.results[0].content).roadmap;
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
    const roadmapOf = (app: boolean) => JSON.parse(roadmapToolResults(blocks, { ...appPayload(file), sex: undefined }, undefined, app, app ? recordComposition : undefined)!.results[0].content);
    const app = roadmapOf(true);
    const web = roadmapOf(false);
    // Both withhold it, and both say why, with the same refusals.
    expect(web.roadmap.currentSuggestions.map((s: { id: string }) => s.id)).not.toContain('protein-target');
    expect(app.roadmap.currentSuggestions.map((s: { id: string }) => s.id)).not.toContain('protein-target');
    expect(app.rejected).toEqual(web.rejected);
  });

  // Review fix: a run that loses the saved eGFR withholds the protein card, so its number goes too; the kidney step
  // it would have taken is unknown. Ideal body weight does not read the kidney, so it stays.
  describe('a run that loses the eGFR, with sex and a saved creatinine (eGFR about 20)', () => {
    const file = addCreatinine(baseRecord(), 300);
    const run = (values: unknown[]) => JSON.parse(roadmapToolResults(
      [{ type: 'tool_use', id: 't1', name: 'run_roadmap', input: { values } }], appPayload(file), undefined, true, recordComposition,
    )!.results[0].content);

    it('the saved record shows the adjusted target and the potassium card is off (eGFR under its line)', () => {
      const saved = parse(buildChatContextJson(appPayload(file), undefined, recordComposition));
      expect(saved.derivedValues.proteinTarget).toBe(computeRecordPlan(file, new Date())!.measures.proteinTarget);
      expect(saved.currentSuggestions.map((s: { id: string }) => s.id)).toContain('protein-target');
    });

    it('a creatinine restated in an unusable unit: no protein card, no protein number, the reason given', () => {
      const result = run([{ field: 'creatinine', value: 300, unit: 'furlongs' }]);
      expect(result.roadmap.currentSuggestions.map((s: { id: string }) => s.id)).not.toContain('protein-target');
      expect(result.roadmap.derivedValues.proteinTarget).toBeUndefined();
      expect(result.roadmap.derivedValues.idealBodyWeight).toBeDefined();
      expect(result.rejected).toContainEqual({ field: 'creatinine', reason: expect.stringContaining('protein target depends on kidney function') });
      // Unknown eGFR: no potassium card, as with no eGFR on record.
      expect(result.roadmap.currentSuggestions.map((s: { id: string }) => s.id)).not.toContain('high-potassium');
    });

    it('a run that keeps the eGFR keeps the protein number, equal to the card\'s', () => {
      const result = run([{ field: 'ldlC', value: 3.1, unit: 'mmol/L' }]);
      expect(result.roadmap.derivedValues.proteinTarget).toBe(computeRecordPlan(file, new Date())!.measures.proteinTarget);
      expect(result.roadmap.currentSuggestions.map((s: { id: string }) => s.id)).toContain('protein-target');
    });
  });

  it('a creatinine stated with sex and height but no birth year: no protein number, and the age asked for', () => {
    const file = baseRecord({ birthYear: undefined, birthMonth: undefined });
    const result = JSON.parse(roadmapToolResults(
      [{ type: 'tool_use', id: 't1', name: 'run_roadmap', input: { values: [{ field: 'creatinine', value: 90, unit: 'umol/L' }] } }],
      appPayload(file), undefined, true, recordComposition,
    )!.results[0].content);
    expect(result.roadmap.currentSuggestions.map((s: { id: string }) => s.id)).not.toContain('protein-target');
    expect(result.roadmap.derivedValues.proteinTarget).toBeUndefined();
    expect(result.roadmap.derivedValues.idealBodyWeight).toBeDefined();
    expect(result.rejected).toContainEqual({ field: 'age', reason: expect.stringContaining("needs the user's age") });
  });

  it('a run that loses an eGFR above the potassium line withholds the potassium card, as unknown eGFR does', () => {
    const file = addLabEgfr(baseRecord(), 90);
    const before = parse(buildChatContextJson(appPayload(file), undefined, recordComposition));
    expect(before.currentSuggestions.map((s: { id: string }) => s.id)).toContain('high-potassium');
    const result = JSON.parse(roadmapToolResults(
      [{ type: 'tool_use', id: 't1', name: 'run_roadmap', input: { values: [{ field: 'creatinine', value: 80, unit: 'furlongs' }] } }],
      appPayload(file), undefined, true, recordComposition,
    )!.results[0].content);
    expect(result.roadmap.currentSuggestions.map((s: { id: string }) => s.id)).not.toContain('high-potassium');
  });
});
