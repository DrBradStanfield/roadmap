// US-25 AC2, AC22: one door answers both My data and the Plan tab (screenJson), from
// one read of the record and one plan, so the two always show the same record. Since US-77
// that plan is the record plan (computeRecordPlan), its numbers drawn as plain tiles.
// A plan that cannot be made never blanks My data.
import { withAppAlcoholQuestion } from '../../packages/health-core/src/alcohol-question-words';
import { placeQuestionCards } from '../../packages/health-core/src/library/question-cards';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as recordPlanModule from '../../packages/health-core/src/record-plan';
import { planSections, topicSections } from '../../packages/health-core/src/plan-sections';
import { idOf, newRecord, readRecord } from './my-data';
import { myData } from '../../packages/health-core/src/record-rows';
import { screenJson } from './entry';
import { documentShelf } from './documents';
import { screeningResultQuestions, screeningResults } from '../../packages/health-core/src/screening-test-sheet';
import { screeningHistories } from '../../packages/health-core/src/record-screening-history';
import { recordTiles } from '../../packages/health-core/src/record-tiles';
import { phonePlanRows } from '../../packages/health-core/src/record-plan-rows';

vi.mock('../../packages/health-core/src/record-plan', async (original) => {
  const real = await original<typeof recordPlanModule>();
  return { ...real, computeRecordPlan: vi.fn(real.computeRecordPlan) };
});
const computeRecordPlan = vi.mocked(recordPlanModule.computeRecordPlan);
vi.mock('../../packages/health-core/src/plan-sections', async (original) => {
  const real = await original<typeof import('../../packages/health-core/src/plan-sections')>();
  return { ...real, topicSections: vi.fn(real.topicSections) };
});
const topicsMock = vi.mocked(topicSections);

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

afterEach(() => { computeRecordPlan.mockClear(); });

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
    const data = { ...rows, documents: documentShelf(file), screeningHistory: screeningHistories(file), screeningResults: screeningResults(), screeningResultQuestions: screeningResultQuestions(), planRows: phonePlanRows(rows, tiles, idOf) };
    const sections = planSections(withAppAlcoholQuestion(plan.suggestions, file.profile.alcohol ?? undefined, false));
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

  it('times the plan alone: the record plan through the tiles and the layout, not My data (D2\'s plan budget)', () => {
    let clock = 1000;
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    const real = computeRecordPlan.getMockImplementation()!;
    computeRecordPlan.mockImplementationOnce((...args) => { clock += 7; return real(...args); });
    try {
      expect(JSON.parse(screenJson(sample, NOW, 'phone', UNITS)).plan.ms).toBe(7);
    } finally {
      now.mockRestore();
    }
  });

  it('plans the record once per call', () => {
    screenJson(sample, NOW, 'phone', UNITS);
    expect(computeRecordPlan).toHaveBeenCalledTimes(1);
  });

  it('answers a record with no height with My data and a PlanError', () => {
    const empty = JSON.stringify(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'));
    const screen = JSON.parse(screenJson(empty, NOW, 'phone', '{}'));
    expect(screen.myData.vitals.length).toBeGreaterThan(0);
    expect(screen.plan.planError).toBe(true);
    expect(screen.plan.error).toMatch(/^PlanError: /);
    expect(screen.plan.sections).toBeUndefined();
    expect(computeRecordPlan).toHaveBeenCalledTimes(1);
  });

  // US-07 AC8: no sex is no longer a PlanError; the plan comes without the parts that need it.
  it('plans a record with a height and no sex, without the ideal body weight and protein tiles', () => {
    const record = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
    record.profile.heightCm = 170;
    const screen = JSON.parse(screenJson(JSON.stringify(record), NOW, 'phone', '{}'));
    expect(screen.plan.planError).toBeUndefined();
    expect(screen.plan.sections.length).toBeGreaterThan(0);
    const keys = screen.plan.tiles.map((t: { key: string }) => t.key);
    expect(keys).not.toContain('ibw');
    expect(keys).not.toContain('protein');
  });

  it('keeps My data when the plan throws anything else, and says it was not a PlanError', () => {
    computeRecordPlan.mockImplementationOnce(() => { throw new Error('broken on purpose'); });
    const screen = JSON.parse(screenJson(sample, NOW, 'phone', '{}'));
    expect(screen.myData.vitals.length).toBeGreaterThan(0);
    // US-77 AC32: the question cards still come, with no layout to sit among.
    expect(screen.plan).toEqual({ error: 'Error: broken on purpose', planError: false, questions: placeQuestionCards(() => [], false) });
  });

  // US-73 AC3: a layout by topic that throws loses only plan.topics; the app then draws the sections.
  it('keeps My data and the plan when the layout by topic throws, without plan.topics', () => {
    topicsMock.mockImplementationOnce(() => { throw new Error('broken on purpose'); });
    const screen = JSON.parse(screenJson(sample, NOW, 'phone', UNITS));
    expect(screen.myData.vitals.length).toBeGreaterThan(0);
    expect(screen.plan.sections.length).toBeGreaterThan(0);
    expect(screen.plan.tiles.length).toBeGreaterThan(0);
    expect(screen.plan).not.toHaveProperty('topics');
  });
});
