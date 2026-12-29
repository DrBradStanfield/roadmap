import { afterEach, describe, expect, it, vi } from 'vitest';
import { screenCallers } from './record-screen.test-helpers';
import { knownMinorOf } from '../src/calc-basic';
import { appAlcoholQuestion } from '../src/alcohol-question-words';
import { placeQuestionCards } from '../src/library/question-cards';
import { productSupplementMenu } from '../src/us-products';
import { eraseIdentityOf } from '../src/erase-identity';
import { buildRecordScreen, recordPlanOf, RecordPlanError } from '../src/record-screen';
import { topicSections } from '../src/plan-sections';
import * as recordPlanModule from '../src/record-plan';
import { screenJson } from '../../../ios/engine/entry';
import { documentShelf } from '../../../ios/engine/documents';
import { idOf, movedRecord, newRecord, readView } from '../../../ios/engine/my-data';
import { DEVICE, NOW, RECORDS, UNITS } from '../../../ios/engine/screen-golden.test-helpers';

vi.mock('../src/record-plan', async (original) => {
  const real = await original<typeof recordPlanModule>();
  return { ...real, recordPlanWithKidney: vi.fn(real.recordPlanWithKidney) };
});
// The screen plans through recordPlanWithKidney (the plan and the eGFR the supplement list reads, US-80 AC26).
const planOnce = vi.mocked(recordPlanModule.recordPlanWithKidney);
vi.mock('../src/plan-sections', async (original) => {
  const real = await original<typeof import('../src/plan-sections')>();
  return { ...real, topicSections: vi.fn(real.topicSections) };
});
const topicsMock = vi.mocked(topicSections);

afterEach(() => { planOnce.mockClear(); });

describe('US-79 AC1: the same screen with the phone adapters', () => {
  it.each(Object.entries(RECORDS))('%s', (_name, record) => {
    const json = JSON.stringify(record);
    for (const units of [undefined, UNITS]) {
      const file = readView(json, NOW, DEVICE);
      const isUS = units !== undefined;
      const direct = buildRecordScreen(file, NOW, units ? JSON.parse(units) : {}, {
        idOf, documentShelf,
        alcoholQuestion: appAlcoholQuestion(file.profile.alcohol ?? undefined, false),
        // US-80: the phone's list, the US one for a US storefront.
        supplementMenu: (suggestions, results, drinkWarning) => productSupplementMenu(suggestions, { results, drinkWarning, market: isUS ? 'US' : null, posture: 'doctor', medium: 'ios' }),
        movedRecord: () => movedRecord(json, NOW, DEVICE),
      });
      expect(direct.myData.vitals.length).toBeGreaterThan(0);
      const questions = knownMinorOf(file.profile, new Date(NOW)) ? ['protein'] : ['weight-sugar', 'protein', 'apob', 'blood-pressure'];
      expect(direct.plan.questions?.cards.map(card => card.id)).toEqual(questions);
      if (file.profile.heightCm) {
        if (!('sections' in direct.plan)) throw new Error('Expected a plan');
        expect(direct.plan.sections.length).toBeGreaterThan(0);
      } else {
        expect(direct.plan).toMatchObject({ planError: true });
      }
      expect(direct.plan).not.toHaveProperty('ms');
      // US-80: the products live in the supplement list; the plan carries no US-61 overlay in any country.
      expect(direct.plan).not.toHaveProperty('usProducts');
      const phone = JSON.parse(screenJson(json, NOW, DEVICE, units, isUS));
      delete phone.plan.ms;
      expect(JSON.stringify({ erase: eraseIdentityOf(file), ...direct })).toBe(JSON.stringify(phone));
    }
  });
});

const sample = JSON.stringify(RECORDS.typical);
const callers = screenCallers(NOW, DEVICE);

it('throws RecordPlanError for a record without a usable height', () => {
  const file = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
  expect(() => recordPlanOf(file, NOW, {})).toThrow(RecordPlanError);
});

describe.each(callers)('$name (US-25 AC2, AC22)', ({ draw }) => {
  it('plans the record once per call', () => {
    draw(sample);
    expect(planOnce).toHaveBeenCalledTimes(1);
  });

  it('answers a record with no height with My data and a RecordPlanError', () => {
    const empty = JSON.stringify(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'));
    const screen = draw(empty);
    expect(screen.myData.vitals.length).toBeGreaterThan(0);
    expect(screen.plan).not.toHaveProperty('sections');
    if (!('error' in screen.plan)) throw new Error('Expected a failed plan');
    expect(screen.plan.planError).toBe(true);
    expect(screen.plan.error).toMatch(/^PlanError: /);
    expect(planOnce).toHaveBeenCalledTimes(1);
  });

  // US-07 AC8: no sex is no longer a RecordPlanError; the plan comes without the parts that need it.
  it('plans a record with a height and no sex, without the ideal body weight and protein tiles', () => {
    const record = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
    record.profile.heightCm = 170;
    const screen = draw(JSON.stringify(record));
    expect(screen.plan).not.toHaveProperty('planError');
    if (!('sections' in screen.plan)) throw new Error('Expected a plan');
    expect(screen.plan.sections.length).toBeGreaterThan(0);
    const keys = screen.plan.tiles.map(t => t.key);
    expect(keys).not.toContain('ibw');
    expect(keys).not.toContain('protein');
  });

  it('keeps My data when the plan throws anything else, and says it was not a RecordPlanError', () => {
    planOnce.mockImplementationOnce(() => { throw new Error('broken on purpose'); });
    const screen = draw(sample);
    expect(screen.myData.vitals.length).toBeGreaterThan(0);
    // US-77 AC32: the question cards still come, with no layout to sit among.
    expect(screen.plan).toEqual({ error: 'Error: broken on purpose', planError: false, questions: placeQuestionCards(() => [], false) });
  });

  // US-73 AC3: a layout by topic that throws loses only plan.topics; the app then draws the sections.
  it('keeps My data and the plan when the layout by topic throws, without plan.topics', () => {
    topicsMock.mockImplementationOnce(() => { throw new Error('broken on purpose'); });
    const screen = draw(sample);
    expect(screen.myData.vitals.length).toBeGreaterThan(0);
    if (!('sections' in screen.plan)) throw new Error('Expected a plan');
    expect(screen.plan.sections.length).toBeGreaterThan(0);
    expect(screen.plan.tiles.length).toBeGreaterThan(0);
    expect(screen.plan).not.toHaveProperty('topics');
  });
});
