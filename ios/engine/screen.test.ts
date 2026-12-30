// My data and the Plan tab must show the same record.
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
import { reminderRows } from '../../packages/health-core/src/record-reminders';
import { eraseIdentityOf } from '../../packages/health-core/src/erase-identity';
import { buildErasedFile } from '../../packages/health-core/src/erase';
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
const planOnce = vi.mocked(recordPlanModule.recordPlanWithKidney);
const NOW = '2026-10-21T08:00:00.000Z';
const sample = readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8');
const UNITS = '{"hba1c":"conventional","ldl":"conventional"}';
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
    const sections = planSections(withAppAlcoholQuestion(plan.suggestions, appAlcoholQuestion(file.profile.alcohol ?? undefined, false)));
    const list = shownSupplements(supplementMenu(sections.flatMap((s) => s.cards.flatMap((c) => c.suggestions))), file.supplements);
    const data = { ...rows,
      ...reminderRows(file, new Date(NOW), plan, rows.screenings),
      documents: documentShelf(file), screeningHistory: screeningHistories(file), screeningResults: screeningResults(), screeningResultQuestions: screeningResultQuestions(), topicLabels: TOPICS, supplements: { ...rows.supplements, list }, planRows: phonePlanRows(rows, tiles, idOf) };
    const sent = JSON.parse(screenJson(record, NOW, 'phone', units));
    // Dr Brad's rule: leave out the general alcohol card only after "I don't drink".
    const ids = sent.plan.sections.flatMap((s: { cards: { suggestions: { id: string }[] }[] }) => s.cards.flatMap((c) => c.suggestions.map((x) => x.id)));
    expect(ids.includes('reduce-alcohol')).toBe(record !== noDrink);
    expect(ids).toContain('protein-target');
    expect(sent.plan.tiles.every((t: { status?: { tone?: string }; evidence?: unknown }) => !t.status?.tone && t.evidence === undefined)).toBe(true);
    expect(sent).toEqual({
      myData: JSON.parse(JSON.stringify(data)),
      plan: {
        sections: JSON.parse(JSON.stringify(sections)), tiles: JSON.parse(JSON.stringify(tiles)),
        topics: JSON.parse(JSON.stringify(topicSections(sections, data))), ms: expect.any(Number),
        screeningViews: JSON.parse(JSON.stringify(plan.screeningViews)),
        questions: JSON.parse(JSON.stringify(placeQuestionCards((topic) => topicSections(sections, data).sections.find((s) => s.topic === topic)?.cards ?? [], false))),
      },
      // The sample is an old-shape record. The app writes it back once.
      movedRecord: JSON.stringify(file),
      erase: '[0,null]',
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

it('US-25 AC16g sends the erase identity a cloud view sends: two erases at one epoch differ by time', () => {
  const file = readRecord(sample, NOW, 'phone');
  const later = new Date(Date.parse(NOW) + 1).toISOString();
  const [mine, theirs] = [NOW, later].map((at) => buildErasedFile({ stored: file, own: file, device: null, ctx: { deviceId: 'phone', now: at } }));
  const sent = [mine, theirs].map((f) => JSON.parse(screenJson(JSON.stringify(f), later, 'phone')).erase);
  expect(sent.map((erase) => JSON.parse(erase)[0])).toEqual([1, 1]);
  expect(sent[0]).not.toBe(sent[1]);
  expect(sent).toEqual([eraseIdentityOf(mine), eraseIdentityOf(theirs)]);
});

it('US-73 AC26 marks the two bedroom tips plain on the phone', () => {
  const { plan } = JSON.parse(screenJson(sample, NOW, 'phone', UNITS));
  const sleep = plan.topics.sections.find((s: { topic: string }) => s.topic === 'sleep');
  expect(sleep.cards.flatMap((c: { suggestions: { plain?: boolean; id: string }[] }) =>
    c.suggestions.filter(s => s.plain).map(s => s.id))).toEqual(['sleep-cool-room', 'sleep-dark-room']);
});
