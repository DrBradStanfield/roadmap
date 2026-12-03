// US-25 AC2, AC22: one door answers both My data and the Plan tab (screenJson), from
// one read of the record and one computePlan, so the two always show the same record. Since US-30 AC11
// that one plan is planAndBasis, computePlan's plan with the basis the questions read.
// A plan that cannot be made never blanks My data.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as planModule from '../../packages/health-core/src/plan';
import { planSections, topicSections } from '../../packages/health-core/src/plan-sections';
import { statTiles } from '../../packages/health-core/src/stat-tiles';
import { withAppAlcoholQuestion } from '../../packages/health-core/src/alcohol-question-words';
import { myData, newRecord, readRecord } from './my-data';
import { screenJson } from './entry';
import { documentShelf } from './documents';

vi.mock('../../packages/health-core/src/plan', async (original) => {
  const real = await original<typeof planModule>();
  return { ...real, computePlan: vi.fn(real.computePlan), planAndBasis: vi.fn(real.planAndBasis) };
});
const computePlan = vi.mocked(planModule.computePlan);
const planAndBasis = vi.mocked(planModule.planAndBasis);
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

afterEach(() => { computePlan.mockClear(); planAndBasis.mockClear(); });

describe('screenJson (US-25 AC2, AC22)', () => {
  it.each([
    ['the sample', sample, UNITS],
    ['a waist and creatinine, default units', withWaistAndCreatinine, '{}'],
    ['a waist and creatinine, three conventional units', withWaistAndCreatinine, '{"hba1c":"conventional","ldl":"conventional","weight":"conventional"}'],
    ['the sample, answered "I don\'t drink"', noDrink, UNITS],
  ])('is My data and the plan view, as the separate doors gave them: %s', (_name, record, units) => {
    const file = readRecord(record, NOW, 'phone');
    const choices = JSON.parse(units);
    const plan = planModule.computePlan(file, new Date(NOW), choices);
    const tiles = statTiles(plan.results, { unitSystem: plan.unitSystem, unitOverrides: choices, sex: plan.inputs.sex });
    const data = { ...myData(file, NOW, choices), documents: documentShelf(file) };
    // US-60 AC7: the alcohol question's words ride on the reduce-alcohol card.
    const sections = planSections(withAppAlcoholQuestion(plan.results.suggestions, plan.inputs.alcohol, false));
    const sent = JSON.parse(screenJson(record, NOW, 'phone', units));
    const alcohol = sent.plan.sections.flatMap((s: { cards: { suggestions: { id: string; alcoholQuestion?: { title: string } }[] }[] }) => s.cards.flatMap((c) => c.suggestions)).find((s: { id: string }) => s.id === 'reduce-alcohol');
    // US-60 AC7: the reduce-alcohol card carries the question, unanswered. US-07 AC28: the sample, with
    // no waist and a BMI of 25 to 29.9, has the card too; after "I don't drink" there is no card.
    expect(alcohol?.alcoholQuestion.title ?? null).toBe(record === noDrink ? null : 'Do you drink alcohol?');
    expect(sent).toEqual({
      myData: JSON.parse(JSON.stringify(data)),
      plan: {
        sections: JSON.parse(JSON.stringify(sections)), tiles: JSON.parse(JSON.stringify(tiles)),
        // US-73 AC3: the same cards by topic, placed against My data's own questions.
        topics: JSON.parse(JSON.stringify(topicSections(sections, data))), ms: expect.any(Number),
      },
      // The sample is an old-shape record: the app writes it once, moved (US-66 AC14).
      movedRecord: JSON.stringify(file),
    });
  });

  it('times the plan alone: computePlan through the tiles and the layout, not My data (D2\'s plan budget)', () => {
    let clock = 1000;
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    const real = planAndBasis.getMockImplementation()!;
    planAndBasis.mockImplementationOnce((...args) => { clock += 7; return real(...args); });
    try {
      expect(JSON.parse(screenJson(sample, NOW, 'phone', UNITS)).plan.ms).toBe(7);
    } finally {
      now.mockRestore();
    }
  });

  it('plans the record once per call', () => {
    screenJson(sample, NOW, 'phone', UNITS);
    expect(planAndBasis).toHaveBeenCalledTimes(1);
    expect(computePlan).not.toHaveBeenCalled();
  });

  it('answers a record with no height with My data and health-core\'s PlanError', () => {
    const empty = JSON.stringify(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'));
    const screen = JSON.parse(screenJson(empty, NOW, 'phone', '{}'));
    expect(screen.myData.vitals.length).toBeGreaterThan(0);
    expect(screen.plan.planError).toBe(true);
    expect(screen.plan.error).toMatch(/^PlanError: /);
    expect(screen.plan.sections).toBeUndefined();
    expect(planAndBasis).toHaveBeenCalledTimes(1);
    expect(computePlan).not.toHaveBeenCalled();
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
    planAndBasis.mockImplementationOnce(() => { throw new Error('broken on purpose'); });
    const screen = JSON.parse(screenJson(sample, NOW, 'phone', '{}'));
    expect(screen.myData.vitals.length).toBeGreaterThan(0);
    expect(screen.plan).toEqual({ error: 'Error: broken on purpose', planError: false });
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
