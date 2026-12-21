// US-25 AC2, AC22: one door answers both My data and the Plan tab (screenJson), from
// one read of the record and one plan, so the two always show the same record. Since US-77
// that plan is the record plan (computeRecordPlan), its numbers drawn as plain tiles.
// A plan that cannot be made never blanks My data.
import { appAlcoholQuestion, withAppAlcoholQuestion } from '../../packages/health-core/src/alcohol-question-words';
import { shownSupplements, supplementMenu } from '../../packages/health-core/src/supplement-list';
import { placeQuestionCards } from '../../packages/health-core/src/library/question-cards';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as recordPlanModule from '../../packages/health-core/src/record-plan';
import { planSections, TOPICS, topicSections } from '../../packages/health-core/src/plan-sections';
import { idOf, readRecord } from './my-data';
import { myData } from '../../packages/health-core/src/record-rows';
import { screenJson } from './entry';
import { documentShelf } from './documents';
import { screeningResultQuestions, screeningResults } from '../../packages/health-core/src/screening-test-sheet';
import { screeningHistories } from '../../packages/health-core/src/record-screening-history';
import { recordTiles } from '../../packages/health-core/src/record-tiles';
import { phonePlanRows } from '../../packages/health-core/src/record-plan-rows';

vi.mock('../../packages/health-core/src/record-plan', async (original) => {
  const real = await original<typeof recordPlanModule>();
  return { ...real, recordPlanWithKidney: vi.fn(real.recordPlanWithKidney) };
});
// The screen plans through recordPlanWithKidney (the plan and the eGFR the supplement list reads, US-80 AC26).
const planOnce = vi.mocked(recordPlanModule.recordPlanWithKidney);
const NOW = '2026-10-21T08:00:00.000Z';
const sample = readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8');
const UNITS = '{"hba1c":"conventional","ldl":"conventional"}';
/** The sample with a waist and a creatinine, so the plan gains the waist-to-height and eGFR tiles. */
const withWaistAndCreatinine = (() => {
  const record = JSON.parse(sample);
  for (const [metricType, value] of [['waist', 90], ['creatinine', 70]] as const) {
    record.measurements.push({
      id: `test-${metricType}`, metricType, value, recordedAt: '2026-05-12', createdAt: '2026-05-12T08:00:00Z',
      source: 'manual', status: 'active', correctsId: null, externalId: null,
    });
  }
  return JSON.stringify(record);
})();
/** The sample, answered "I don't drink" (US-60): no reduce-alcohol card at any weight. */
const noDrink = (() => {
  const record = JSON.parse(sample);
  record.profile = { ...record.profile, alcohol: 'none' };
  return JSON.stringify(record);
})();

afterEach(() => { planOnce.mockClear(); });

describe('screenJson (US-25 AC2, AC22)', () => {
  it.each([
    ['the sample', sample, UNITS],
    ['a waist and creatinine, default units', withWaistAndCreatinine, '{}'],
    ['a waist and creatinine, three conventional units', withWaistAndCreatinine, '{"hba1c":"conventional","ldl":"conventional","weight":"conventional"}'],
    ['the sample, answered "I don\'t drink"', noDrink, UNITS],
  ])('is My data and the plan view, as the separate doors gave them: %s', (_name, record, units) => {
    const file = readRecord(record, NOW, 'phone');
    const choices = JSON.parse(units);
    const plan = recordPlanModule.computeRecordPlan(file, new Date(NOW), choices)!;
    const tiles = recordTiles(plan, choices);
    const rows = myData(file, NOW, choices);
    // US-62 AC60: the rows built from the plan, over the same rows and tiles.
    const sections = planSections(withAppAlcoholQuestion(plan.suggestions, appAlcoholQuestion(file.profile.alcohol ?? undefined, false)));
    // US-80: the generic suggested list (no storefront given), ticked from the record's own rows.
    const list = shownSupplements(supplementMenu(sections.flatMap((s) => s.cards.flatMap((c) => c.suggestions))), file.supplements);
    const data = { ...rows, documents: documentShelf(file), screeningHistory: screeningHistories(file), screeningResults: screeningResults(), screeningResultQuestions: screeningResultQuestions(), topicLabels: TOPICS, supplements: { ...rows.supplements, list }, planRows: phonePlanRows(rows, tiles, idOf) };
    const sent = JSON.parse(screenJson(record, NOW, 'phone', units));
    // US-77: the record plan's general alcohol card, left out only after "I don't drink" (Brad 2026-12-09).
    const ids = sent.plan.sections.flatMap((s: { cards: { suggestions: { id: string }[] }[] }) => s.cards.flatMap((c) => c.suggestions.map((x) => x.id)));
    expect(ids.includes('reduce-alcohol')).toBe(record !== noDrink);
    expect(ids).toContain('protein-target');
    // Plain tiles: no tone and no explainer that grades.
    expect(sent.plan.tiles.every((t: { status?: { tone?: string }; evidence?: unknown }) => !t.status?.tone && t.evidence === undefined)).toBe(true);
    expect(sent).toEqual({
      myData: JSON.parse(JSON.stringify(data)),
      plan: {
        sections: JSON.parse(JSON.stringify(sections)), tiles: JSON.parse(JSON.stringify(tiles)),
        // US-73 AC3: the same cards by topic, placed against My data's own questions.
        topics: JSON.parse(JSON.stringify(topicSections(sections, data))), ms: expect.any(Number),
        screeningViews: JSON.parse(JSON.stringify(plan.screeningViews)),
        // US-77 AC32: the question cards, placed against these same topics in this same call.
        questions: JSON.parse(JSON.stringify(placeQuestionCards((topic) => topicSections(sections, data).sections.find((s) => s.topic === topic)?.cards ?? [], false))),
      },
      // The sample is an old-shape record: the app writes it once, moved (US-66 AC14).
      movedRecord: JSON.stringify(file),
    });
  });

  it('times the plan alone: input derivation through US product selection, before My data and topics (D2\'s plan budget)', () => {
    let clock = 1000;
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    const real = planOnce.getMockImplementation()!;
    planOnce.mockImplementationOnce((...args) => { clock += 7; return real(...args); });
    try {
      expect(JSON.parse(screenJson(sample, NOW, 'phone', UNITS)).plan.ms).toBe(7);
    } finally {
      now.mockRestore();
    }
  });
});
