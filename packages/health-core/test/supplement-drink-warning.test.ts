// US-80 AC26, AC27: the Potassium Fiber Drink row is not shown when the record shows its warning covers the person: a
// recorded eGFR below 45, the plan's potassium gate threshold, current or outdated. One pure function,
// drinkWarningApplies; the overlay (productSupplementMenu) reads it, and the record plan hands it the eGFR its own
// potassium gate read. The medicine half: supplement-drink-medicines.test.ts.
import { screenJson } from '../../../ios/engine/entry';
import { setPlace } from '../../../ios/engine/place';
import { buildRecordScreen } from '../src/record-screen';
import { rawDose } from '../src/mappings';
import { describe, expect, it } from 'vitest';
import { computeRecordPlan, recordPlanWithKidney } from '../src/record-plan';
import { derivePlanInputs } from '../src/plan-inputs';
import { planSections } from '../src/plan-sections';
import { drinkWarningApplies, shownSupplements, supplementMenu, type DrinkWarningRecord } from '../src/supplement-list';
import { productSupplementMenu, type SupplementListContext } from '../src/us-products';
import { DRINK } from '../src/us-product-cards';
import type { RoadmapFile } from '../src/roadmap-file';
import type { Suggestion } from '../src/types';
import { addCreatinine, addLabEgfr } from '../src/record-plan.fixtures';
import { newRecord } from '../../../ios/engine/my-data';
import { NOW, edited } from '../../../ios/engine/my-data.test-helpers';

const adultFile = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', sex: 'female', height: 165, birthYear: 1970, birthMonth: 1 });
const cardsOf = (file: RoadmapFile): Suggestion[] =>
  planSections(computeRecordPlan(file, new Date(NOW), {})!.suggestions).flatMap((s) => s.cards.flatMap((c) => c.suggestions));
const ADULT = cardsOf(adultFile);
const kidney = (eGFR: number | undefined): DrinkWarningRecord => ({ eGFR, potassiumMedicine: false });
const ctx = (market: string | null, k: DrinkWarningRecord, extra: Partial<SupplementListContext> = {}): SupplementListContext =>
  ({ results: { age: 56 }, market, posture: 'doctor', medium: 'web', drinkWarning: k, ...extra });
const keysOf = (market: string | null, k: DrinkWarningRecord, extra: Partial<SupplementListContext> = {}) =>
  shownSupplements(productSupplementMenu(ADULT, ctx(market, k, extra)) ?? supplementMenu(ADULT), []).rows.map((r) => r.key);

describe('US-80 AC26: drinkWarningApplies', () => {
  it.each([
    // [eGFR, warning applies]
    [44.9, true],
    [30, true],
    [45, false],
    [90, false],
    [undefined, false],
  ] as const)('eGFR %s: %s', (eGFR, applies) => {
    expect(drinkWarningApplies(kidney(eGFR))).toBe(applies);
  });
});

describe('US-80 AC26: the drink row', () => {
  it.each([
    // [market, eGFR, drink shown]
    ['US', 44.9, false],
    ['US', 45, true],
    ['US', undefined, true],
    ['AU', 44.9, false],
    ['AU', 45, true],
    ['AU', undefined, true],
  ] as const)('%s, eGFR %s: shown %s', (market, eGFR, shown) => {
    expect(keysOf(market, kidney(eGFR)).includes(DRINK.key)).toBe(shown);
  });

  it('leaves the US products and the generic list elsewhere as they were', () => {
    expect(keysOf('US', kidney(30))).toEqual(keysOf('US', kidney(undefined)).filter((k) => k !== DRINK.key));
    // Outside the US the drink was the only product, so with it gone the overlay leaves the generic list.
    expect(productSupplementMenu(ADULT, ctx('AU', kidney(30)))).toBeNull();
  });

  it('keeps the minor, no-market and New Zealand gates unchanged, whatever the eGFR', () => {
    for (const k of [kidney(30), kidney(60), kidney(undefined)]) {
      expect(productSupplementMenu(ADULT, ctx('NZ', k))).toBeNull();
      expect(productSupplementMenu(ADULT, ctx(null, k))).toBeNull();
      expect(productSupplementMenu(ADULT, ctx('US', k, { results: { age: 15, knownMinor: true } }))).toBeNull();
      expect(productSupplementMenu(ADULT, ctx('US', k, { results: { age: undefined } }))).toBeNull();
    }
  });

  it('a drink already in the record still shows among the person\'s own supplements, with no product card', () => {
    for (const market of ['US', 'AU']) {
      const menu = productSupplementMenu(ADULT, ctx(market, kidney(30))) ?? supplementMenu(ADULT);
      const list = shownSupplements(menu, [{ supplementKey: DRINK.key, supplementName: DRINK.name, status: 'active' }]);
      expect(list.rows.some((r) => r.key === DRINK.key || r.product?.product === DRINK.product), market).toBe(false);
      expect(list.others, market).toEqual([DRINK.key]);
    }
  });
});

describe('US-80 AC26: the record plan gives the eGFR its potassium gate read', () => {
  const kidneyOf = (file: RoadmapFile) => kidney(recordPlanWithKidney(file, new Date(NOW), {}, derivePlanInputs(file, rawDose, new Date(NOW)))!.eGFR);
  const potassiumCard = (file: RoadmapFile) => computeRecordPlan(file, new Date(NOW), {})!.suggestions.some((s) => s.id === 'high-potassium');

  it('a lab eGFR of 44 hides the drink and withholds the potassium food card; 45 shows both', () => {
    const low = addLabEgfr(adultFile, 44);
    expect([kidneyOf(low), drinkWarningApplies(kidneyOf(low)), potassiumCard(low)]).toEqual([kidney(44), true, false]);
    const ok = addLabEgfr(adultFile, 45);
    expect([drinkWarningApplies(kidneyOf(ok)), potassiumCard(ok)]).toEqual([false, true]);
  });

  it('no eGFR shows the drink, though the food card needs a current eGFR', () => {
    expect([kidneyOf(adultFile), drinkWarningApplies(kidneyOf(adultFile)), potassiumCard(adultFile)]).toEqual([kidney(undefined), false, false]);
  });

  it('a lab eGFR of 30 outdated by a newer creatinine the plan cannot read hides the drink; the food card stays withheld', () => {
    // A creatinine printed as a limit is newer than the lab eGFR but gives no number, so the lab's stands, outdated.
    const outdated = addCreatinine(addLabEgfr(adultFile, 30), 300, '>');
    expect([kidneyOf(outdated), drinkWarningApplies(kidneyOf(outdated)), potassiumCard(outdated)]).toEqual([kidney(30), true, false]);
  });

  it('an outdated lab eGFR of 60 shows the drink and still withholds the food card, which needs a current one', () => {
    const outdated = addCreatinine(addLabEgfr(adultFile, 60), 300, '>');
    expect([kidneyOf(outdated), drinkWarningApplies(kidneyOf(outdated)), potassiumCard(outdated)]).toEqual([kidney(60), false, false]);
  });

  it('a lab eGFR of 44.9 reads rounded, as the potassium gate reads it, so the drink shows', () => {
    const file = addLabEgfr(adultFile, 44.9);
    expect([kidneyOf(file).eGFR, drinkWarningApplies(kidneyOf(file))]).toEqual([45, false]);
  });

  it('the plan is the same with or without the kidney reading beside it', () => {
    const file = addLabEgfr(adultFile, 44);
    expect(recordPlanWithKidney(file, new Date(NOW), {}, derivePlanInputs(file, rawDose, new Date(NOW)))!.plan).toEqual(computeRecordPlan(file, new Date(NOW), {}));
  });
});

it.each(['US', 'AU'])('US-80 AC26: only the drink disappears for an upper limit in %s', market => {
  const keys = (rows: Array<{ key: string }>) => rows.map(row => row.key);
  const expected = keysOf(market, kidney(undefined));
  expect(expected).toContain(DRINK.key);
  for (const comparator of ['<', '>'] as const) {
    const file = addLabEgfr(adultFile, 60, comparator);
    const wanted = comparator === '<' ? expected.filter(key => key !== DRINK.key) : expected;
    const web = buildRecordScreen(file, NOW, {}, {
      idOf: JSON.stringify, documentShelf: () => [],
      supplementMenu: (cards, results, warning) => productSupplementMenu(cards, ctx(market, warning, { results })),
    });
    const { supplements } = web.myData;
    expect('list' in supplements && keys(supplements.list.rows)).toEqual(wanted);
    try {
      for (const place of ['iPhone', 'phone'] as const) {
        setPlace(place);
        const screen = JSON.parse(screenJson(JSON.stringify(file), NOW, 'phone', '{}', market === 'US', market));
        expect(keys(screen.myData.supplements.list.rows)).toEqual(wanted);
      }
    } finally {
      setPlace('iPhone');
    }
  }
});
