// US-80: the suggested supplement list. One table in health-core (supplement-list.ts, and the US overlay's
// productSupplementMenu in us-products.ts) that both clients draw; the record ticks it (shownSupplements).
// The cases fixture is what the iPhone's tests can replay later: each audience's rows, ticks, group and lines.
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeRecordPlan } from '../src/record-plan';
import { planSections } from '../src/plan-sections';
import { excludedKey, shownSupplements, supplementMenu, tickStep, SUGGESTED_SUPPLEMENTS, type ShownSupplements, type SupplementMenu } from '../src/supplement-list';
import { productSupplementMenu, marketOf, US_PRODUCT_WORDS, type SupplementListContext } from '../src/us-products';
import { CAPSULES, DRINK, OMEGA3, POWDER, SLEEP } from '../src/us-product-cards';
import { SUPPLEMENT_OPTIONS, type Suggestion } from '../src/types';
import { supplementSchema } from '../src/upsert-schemas';
import { newRecord } from '../../../ios/engine/my-data';
import { NOW, edited } from '../../../ios/engine/my-data.test-helpers';

function cardsOf(birthYear?: number): Suggestion[] {
  const file = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
    { kind: 'profile', sex: 'female', height: 165, ...(birthYear ? { birthYear, birthMonth: 1 } : {}) });
  const plan = computeRecordPlan(file, new Date(NOW), {})!;
  return planSections(plan.suggestions).flatMap((s) => s.cards.flatMap((c) => c.suggestions));
}
const ADULT = cardsOf(1970);
const adult = { age: 56 };
const ctx = (market: string | null, extra: Partial<SupplementListContext> = {}): SupplementListContext =>
  ({ results: adult, market, posture: 'doctor', medium: 'web', drinkWarning: { eGFR: undefined, potassiumMedicine: false }, ...extra });
const active = (...keys: string[]) => keys.map((supplementKey) => ({ supplementKey, supplementName: `Named ${supplementKey}`, status: 'active' }));
const menuFor = (market: string | null, extra: Partial<SupplementListContext> = {}): SupplementMenu =>
  productSupplementMenu(ADULT, ctx(market, extra)) ?? supplementMenu(ADULT);
const keys = (list: ShownSupplements) => list.rows.map((r) => r.key);
// Case matters: the generic key "microvitamin" is the multivitamin row's, not a product name.
const PRODUCT_WORDS = /MicroVitamin|Sleep by|UnoCardio|amzn\.to|Potassium Fiber|potassiumfiber/;

describe('US-80 AC1, AC5: the generic list', () => {
  it('is the plan\'s thirteen supplement cards in order, each opening its own card with the key a tick saves', () => {
    const list = shownSupplements(supplementMenu(ADULT), []);
    expect(keys(list)).toEqual(SUGGESTED_SUPPLEMENTS.map((r) => r.key));
    for (const row of list.rows) {
      const card = ADULT.find((c) => c.id === SUGGESTED_SUPPLEMENTS.find((r) => r.key === row.key)!.cardId)!;
      expect(row.card).toBe(card);
      expect(row.title).toBe(card.title);
      expect(row.dose).toBe(true);
      expect(row.product).toBeNull();
      // Every saved key is one the record's schema takes and the add search offers.
      expect(supplementSchema.safeParse({ supplementKey: row.key, supplementName: row.name }).success, row.key).toBe(true);
      expect(SUPPLEMENT_OPTIONS.some((o) => o.key === row.key), row.key).toBe(true);
    }
    expect(list.rows.find((r) => r.key === 'microvitamin')!.line).toBe('Vitamins and minerals in one daily supplement.');
    expect(list.rows.find((r) => r.key === 'creatine')!.line).toBe('One of the most-studied supplements.');
    expect(list.rows.find((r) => r.key === 'lycopene')!.line).toBe('Lycopene is the red carotenoid in tomatoes.');
    expect(JSON.stringify(supplementMenu(ADULT))).not.toMatch(PRODUCT_WORDS);
  });

  it('is empty for a known minor, whose plan holds no supplement card', () => {
    expect(shownSupplements(supplementMenu(cardsOf(2015)), []).rows).toEqual([]);
  });
});

describe('US-80 AC5, AC6, AC13: the record ticks the list', () => {
  it('ticks a row the record holds active, keeps its saved name, and lists the person\'s other supplements', () => {
    const records = [...active('creatine', 'custom_beetroot'), { supplementKey: 'omega3', supplementName: 'Omega-3', status: 'stopped' }];
    const list = shownSupplements(supplementMenu(ADULT), records);
    expect(list.rows.filter((r) => r.ticked).map((r) => [r.key, r.savedName])).toEqual([['creatine', 'Named creatine']]);
    expect(list.rows.find((r) => r.key === 'omega3')!.ticked).toBe(false);
    expect(list.others).toEqual(['custom_beetroot']);
  });

  it.each([
    // [Powder ticked, Capsules ticked, hidden]
    [false, false, null],
    [true, false, 'product_microvitamin_capsules'],
    [false, true, 'product_microvitamin_plus'],
    [true, true, null],
  ] as const)('AC6: Powder %s, Capsules %s hides %s; neither is ever stopped', (powder, capsules, hidden) => {
    const ticked = new Set([...(powder ? [POWDER.key] : []), ...(capsules ? [CAPSULES.key] : [])]);
    expect(excludedKey([POWDER.key, CAPSULES.key], (k) => ticked.has(k))).toBe(hidden);
    const list = shownSupplements(menuFor('US'), active(...ticked));
    expect(keys(list).includes(CAPSULES.key)).toBe(hidden !== CAPSULES.key);
    expect(keys(list).includes(POWDER.key)).toBe(hidden !== POWDER.key);
    expect(list.others).toEqual([]);
  });

  it('AC7: a ticked Capsules shows "Not in the capsules": creatine, collagen and fiber, generic, with no product name', () => {
    expect(shownSupplements(menuFor('US'), []).group).toBeNull();
    const list = shownSupplements(menuFor('US'), active(CAPSULES.key, 'creatine'));
    expect(list.group!.title).toBe('Not in the capsules');
    expect(list.group!.rows.map((r) => [r.key, r.ticked, r.dose, r.product])).toEqual([
      ['creatine', true, true, null], ['collagen', false, true, null], ['fiber', false, true, null]]);
    expect(JSON.stringify(list.group)).not.toMatch(PRODUCT_WORDS);
    // A ticked creatine sits in the group, not among the others.
    expect(list.others).toEqual([]);
    // Creatine opens its US text; fiber opens its description only (owner's ruling G10).
    const fiber = list.group!.rows[2].card!;
    expect(fiber.description).toBe(ADULT.find((c) => c.id === 'fiber')!.description);
    expect([fiber.reason, fiber.references, fiber.guidelines]).toEqual([undefined, undefined, undefined]);
    expect(list.group!.rows[0].card!.description).not.toMatch(/memory/);
  });
});

describe('US-80 AC2 to AC4, AC8, AC11, AC12, AC14: who sees which list', () => {
  it('AC3: a US adult sees the five products in order, each with its link and inside rows', () => {
    const list = shownSupplements(menuFor('US'), []);
    expect(list.rows.map((r) => [r.title, r.dose])).toEqual([
      ['MicroVitamin+ Powder', false], ['MicroVitamin Capsules', false], ['Sleep', false],
      ['Omega-3 (WHC UnoCardio X2)', false], ['Potassium Fiber Drink', false]]);
    expect(list.rows.map((r) => r.product!.link?.url)).toEqual([
      'https://microvitamin.com/products/microvitamin-plus?utm_source=health-tool&utm_medium=web',
      'https://microvitamin.com/products/microvitamin?utm_source=health-tool&utm_medium=web',
      'https://microvitamin.com/products/sleep?utm_source=health-tool&utm_medium=web',
      'https://link.amazon/B06OUNXbD',
      // AC27: the drink's link is the plain page.
      'https://microvitamin.com/products/potassium-fiber-drink']);
    expect(list.lines).toEqual(['Brad Stanfield founded and owns the company that sells MicroVitamin+, MicroVitamin, Sleep and the Potassium Fiber Drink, and profits from their sale.']);
    expect(list.fdaLine).toBeNull();
    expect(list.rows.map((r) => r.product!.points.length)).toEqual([0, 0, 0, 0, 0]);
    expect(list.rows[3]).toMatchObject({ key: 'product_omega3_whc', name: 'WHC UnoCardio X2' });
  });

  it('AC8, AC9, AC10: inside rows open the US explainers; COSMOS shows only under the multivitamin core, with each product\'s line', () => {
    const [powder, capsules] = shownSupplements(menuFor('US'), []).rows;
    const core = (row: typeof powder) => row.product!.inside.find((r) => r.title === 'Multivitamin-mineral core')!;
    expect(core(powder).card!.description).not.toMatch(/cognition|memory/);
    expect(core(powder).card!.references!.map((r) => r.label)).not.toContainEqual(expect.stringMatching(/Vyas/));
    expect(core(powder).note).toMatch(/^COSMOS tested a standard multivitamin \(Centrum Silver\), not MicroVitamin\+\. It is the trial that led Dr Brad to create MicroVitamin\+,/);
    expect(core(capsules).note).toMatch(/^COSMOS tested a standard multivitamin \(Centrum Silver\), not MicroVitamin\. It is the trial that led Dr Brad to create MicroVitamin,.* No vitamin A or E\. A 78-trial review linked vitamin E and beta-carotene to more deaths\.$/);
    const notes = shownSupplements(menuFor('US'), []).rows.flatMap((r) => r.product!.inside.filter((i) => i.note).map((i) => i.title));
    expect(notes).toEqual(['Multivitamin-mineral core', 'Multivitamin-mineral core', 'TMG, 500 mg', 'CDP-choline, 500 mg']);
    expect(capsules.product!.inside.filter(r => r.sources).map(r => [r.title, r.sources!.map(s => s.url)])).toEqual([
      ['Multivitamin-mineral core', ['https://doi.org/10.1002/14651858.CD007176.pub2']],
      ['TMG, 500 mg', ['https://doi.org/10.1186/1550-2783-10-39']],
      ['CDP-choline, 500 mg', ['https://pubmed.ncbi.nlm.nih.gov/28783055/']],
    ]);
    const tmg = powder.product!.inside.find((r) => r.title === 'TMG, 500 mg')!.card!;
    expect(tmg.description).toBe('Small trials suggest TMG may improve strength and power.');
    for (const title of ['Taurine 2.09 g, from 224 mg of magnesium as taurinate', 'Lycopene, 10 mg']) {
      expect(powder.product!.inside.find((r) => r.title === title)!.card!.references, title).toEqual([]);
    }
    // Version 9 (products.md): no psyllium and no standalone taurine; the acacia fiber row makes no claim.
    expect(powder.product!.inside.map((r) => r.title)).toEqual([
      'Collagen peptides, 10 g', 'Creatine monohydrate, 5 g', 'Acacia fiber, 5 g', 'Multivitamin-mineral core',
      'Taurine 2.09 g, from 224 mg of magnesium as taurinate', 'TMG, 500 mg', 'CDP-choline, 500 mg',
      'Hyaluronic acid, 200 mg', 'Lutein 10 mg and zeaxanthin 2 mg', 'Lycopene, 10 mg',
      'Vitamin D3 25 mcg (1,000 IU) and vitamin K2 90 mcg']);
    expect(powder.product!.inside.find((r) => r.title === 'Acacia fiber, 5 g')).toEqual({ title: 'Acacia fiber, 5 g', card: null, note: null });
    expect(JSON.stringify(powder.product)).not.toMatch(/psyllium|12\.5 g|126 mg|version 8|regular/i);
    expect(powder.product!.points).toEqual([]);
    // The warfarin line sits in the D3 and K2 explainer.
    const k2 = powder.product!.inside.find((r) => r.title.startsWith('Vitamin D3'))!.card!;
    expect(k2.description).toMatch(/warfarin/);
    expect(capsules.product!.inside.map(r => r.title)).toEqual([
      'Multivitamin-mineral core', 'TMG, 500 mg', 'CDP-choline, 500 mg', 'Hyaluronic acid, 200 mg',
      'Magnesium 150 mg, as taurate', 'Lutein 10 mg and zeaxanthin 2 mg', 'Lycopene, 10 mg', 'Boron, 3 mg',
      'Vitamin D3 1,000 IU and vitamin K2 90 mcg',
    ]);
    expect(capsules.product!.lines).toEqual(['Creatine, collagen and fiber are not in the capsules. MicroVitamin+ Powder has all three in one scoop. It has the same 25 core ingredients, with more magnesium. Take the Powder or the Capsules, not both.']);
  });

  it('AC12: omega-3 on the web carries the Amazon link and its commission line; the iPhone neither; the brand posture neither, and no Dr Brad', () => {
    const omega = (extra: Partial<SupplementListContext>) => shownSupplements(menuFor('US', extra), []).rows[3];
    expect(omega({}).product!.link).toEqual({ label: 'WHC UnoCardio X2 on Amazon', url: 'https://link.amazon/B06OUNXbD' });
    expect(omega({}).product!.linkNote).toBe('Brad earns a small commission through this Amazon link.');
    expect(omega({}).product!.inside[0].card!.references!.map((r) => r.label)).toEqual([expect.stringMatching(/^Gencer 2021/)]);
    const ios = omega({ medium: 'ios' });
    expect([ios.product!.link, ios.product!.linkNote]).toEqual([null, null]);
    expect(JSON.stringify(shownSupplements(menuFor('US', { medium: 'ios' }), []))).not.toContain('amzn.to');
    const brand = omega({ posture: 'brand' });
    expect([brand.key, brand.title, brand.product, brand.dose]).toEqual(['omega3', 'Omega-3 (EPA and DHA)', null, true]);
    expect(brand.card!.description).toBe('Choose a fish oil that lists the EPA and DHA in each serving. Up to 1 g a day of the two combined is a common upper amount. If you have atrial fibrillation or take a blood thinner, check with your doctor first.');
    expect(JSON.stringify(brand)).not.toMatch(/Dr Brad|amzn|UnoCardio/);
  });

  it('AC14, owner\'s ruling G1: the iPhone\'s US list carries the FDA line; no other list does', () => {
    expect(shownSupplements(menuFor('US', { medium: 'ios' }), []).fdaLine).toBe('These statements have not been evaluated by the Food and Drug Administration. These products are not intended to diagnose, treat, cure, or prevent any disease.');
    for (const market of ['AU', 'GB', null]) expect(shownSupplements(menuFor(market, { medium: 'ios' }), []).fdaLine).toBeNull();
  });

  it('AC4: outside the US, an adult with a known country other than New Zealand sees the generic list and the drink', () => {
    for (const market of ['AU', 'GB', 'CA', 'AUS']) {
      const list = shownSupplements(menuFor(market), []);
      expect(keys(list), market).toEqual([...SUGGESTED_SUPPLEMENTS.map((r) => r.key), DRINK.key]);
      const drink = list.rows.at(-1)!;
      expect(drink.product!.link!.url).toBe('https://potassiumfiber.com');
      expect(drink.product!.safety[0]).toBe('Contains 500 mg of added potassium per serving (1,000 mg at the two-scoop daily maximum). Talk to your doctor before using this product if you have kidney disease, if you have been told to limit potassium, or if you take an angiotensin converting enzyme inhibitor (often called an ACE inhibitor), an angiotensin receptor blocker, a potassium-sparing diuretic, or any other potassium supplement. Not for children. Keep out of reach of children. If you are pregnant or breastfeeding, ask your doctor first.');
      expect(drink.product!.lines).toEqual(['Each scoop has 8 g of fiber (29% of the Daily Value) and 500 mg of potassium (11% of the Daily Value).', 'Brad Stanfield owns the company that sells this drink and profits from its sale.']);
      expect([drink.card, drink.product!.inside, drink.dose]).toEqual([null, [], false]);
      expect(list.lines).toEqual([]);
      // No new copy outside the US names Dr Brad (owner's ruling G3).
      expect(JSON.stringify(drink)).not.toContain('Dr Brad');
    }
  });

  it('AC2: no product for New Zealand, no market, a minor or an unknown age', () => {
    expect(productSupplementMenu(ADULT, ctx('NZ'))).toBeNull();
    expect(productSupplementMenu(ADULT, ctx('NZL'))).toBeNull();
    expect(productSupplementMenu(ADULT, ctx(null))).toBeNull();
    expect(productSupplementMenu(ADULT, ctx(''))).toBeNull();
    expect(productSupplementMenu(ADULT, ctx('US', { results: { age: 15, knownMinor: true } }))).toBeNull();
    expect(productSupplementMenu(ADULT, ctx('US', { results: { age: undefined } }))).toBeNull();
    expect([marketOf('USA'), marketOf(' us '), marketOf('NZL'), marketOf('x'), marketOf(undefined)]).toEqual(['US', 'US', 'NZ', null, null]);
  });

  it('every supplement card is reachable from the US list, the doctor\'s posture', () => {
    const menu = menuFor('US');
    const reached = new Set([...menu.rows, ...menu.group!.rows].flatMap((r) => [r.card?.id, ...(r.product?.inside.map((i) => i.card?.id) ?? [])]));
    for (const { cardId } of SUGGESTED_SUPPLEMENTS) expect(reached.has(cardId), cardId).toBe(true);
  });

  it('the event words are each product\'s own word, which the server takes; the drink\'s is not one (AC26)', () => {
    expect(shownSupplements(menuFor('US'), []).rows.map((r) => r.product!.product)).toEqual([...US_PRODUCT_WORDS, DRINK.product]);
    expect(US_PRODUCT_WORDS as readonly string[]).not.toContain(DRINK.product);
  });
});

describe('US-80 AC5: each product saves its own key', () => {
  const productKeys = [POWDER, CAPSULES, SLEEP, OMEGA3, DRINK].map((p) => p.key);
  it.each(productKeys)('%s is no add-list choice, no typed key and no generic row\'s key', (key) => {
    expect(SUPPLEMENT_OPTIONS.some((o) => o.key === key)).toBe(false);
    expect(SUGGESTED_SUPPLEMENTS.some((r) => r.key === key)).toBe(false);
    expect(key.startsWith('custom_')).toBe(false);
    expect(supplementSchema.safeParse({ supplementKey: key, supplementName: 'x' }).success).toBe(true);
  });
  it('no two products share a key, and no add-list choice can start like one', () => {
    expect(new Set(productKeys).size).toBe(productKeys.length);
    expect(SUPPLEMENT_OPTIONS.filter((o) => o.key.startsWith('product_'))).toEqual([]);
  });
  it('a record holding the generic "Sleep support" entry draws it as the person\'s own, not as the Sleep product', () => {
    const list = shownSupplements(menuFor('US'), [{ supplementKey: 'sleep', supplementName: 'Sleep support', status: 'active' }]);
    expect(list.rows.find((r) => r.title === 'Sleep')!.ticked).toBe(false);
    expect(list.others).toEqual(['sleep']);
  });
});

describe('US-80 AC25: an older typed entry ticks the row it names', () => {
  const typed = (key: string, name: string, status = 'active') => ({ supplementKey: key, supplementName: name, status });
  it('a typed "Taurine" ticks the Taurine row, is not drawn again among the others, and an untick stops that entry', () => {
    const list = shownSupplements(supplementMenu(ADULT), [typed('custom_taurine', ' taurine ')]);
    const row = list.rows.find((r) => r.key === 'taurine')!;
    expect([row.ticked, row.savedKey, row.savedName]).toEqual([true, 'custom_taurine', ' taurine ']);
    expect(list.others).toEqual([]);
    expect(tickStep(row, false)).toBe('stop');
  });
  it('matches the row\'s title too, and a stopped typed entry ticks nothing', () => {
    const list = shownSupplements(supplementMenu(ADULT), [typed('custom_omega_3', 'Omega-3'), typed('custom_glycine', 'Glycine', 'stopped')]);
    expect(list.rows.find((r) => r.key === 'omega3')!.savedKey).toBe('custom_omega_3');
    expect(list.rows.find((r) => r.key === 'glycine')!.ticked).toBe(false);
  });
  it('the row\'s own key wins, the typed entry then stays among the others; a product row matches by key only', () => {
    const list = shownSupplements(supplementMenu(ADULT), [typed('taurine', 'Taurine'), typed('custom_taurine', 'Taurine')]);
    expect(list.rows.find((r) => r.key === 'taurine')!.savedKey).toBe('taurine');
    expect(list.others).toEqual(['custom_taurine']);
    const us = shownSupplements(menuFor('US'), [typed('custom_sleep', 'Sleep')]);
    expect(us.rows.find((r) => r.title === 'Sleep')!.ticked).toBe(false);
    expect(us.others).toEqual(['custom_sleep']);
  });
  it('a typed entry the hidden group would name stays among the others', () => {
    const list = shownSupplements(menuFor('US'), [typed('custom_creatine', 'Creatine')]);
    expect(list.group).toBeNull();
    expect(list.others).toEqual(['custom_creatine']);
  });
});

describe('US-80 AC24: the drink is added from inside its card', () => {
  it.each([
    // [row, checked, step]
    ['drink', true, 'open'], ['drink', false, 'stop'], ['Powder', true, 'save'], ['Powder', false, 'stop'], ['Creatine', true, 'save'],
  ] as const)('%s ticked %s: %s', (title, checked, step) => {
    const list = shownSupplements(menuFor('US'), active(CAPSULES.key));
    const row = [...list.rows, ...list.group!.rows].find((r) => (title === 'drink' ? r.key === DRINK.key : r.title.startsWith(title === 'Powder' ? 'MicroVitamin' : title)))!;
    expect(tickStep(row, checked)).toBe(step);
  });
  it('only the drink confirms in its card, in every market that shows it', () => {
    for (const market of ['US', 'AU']) {
      const rows = shownSupplements(menuFor(market), []).rows;
      expect(rows.filter((r) => r.confirmInCard).map((r) => r.key), market).toEqual([DRINK.key]);
    }
  });
});

/** Each audience's list, as both clients must draw it: rows, ticks, group, others, lines and the links. */
const CASES: { name: string; market: string | null; posture?: 'brand'; medium?: 'ios'; minor?: true; ticked: string[]; named?: Record<string, string> }[] = [
  { name: 'US adult, web, nothing ticked', market: 'US', ticked: [] },
  { name: 'US adult, iPhone storefront, Powder ticked', market: 'USA', medium: 'ios', ticked: [POWDER.key] },
  { name: 'US adult, Capsules and creatine ticked', market: 'US', ticked: [CAPSULES.key, 'creatine', 'custom_beetroot'] },
  { name: 'US adult, an older Sleep support entry', market: 'US', ticked: ['sleep'] },
  { name: 'US adult, microvitamin.com', market: 'US', posture: 'brand', ticked: ['omega3'] },
  { name: 'Australia', market: 'AU', ticked: ['magnesium'] },
  { name: 'Australia, a typed Taurine', market: 'AU', ticked: ['custom_taurine'], named: { custom_taurine: 'Taurine' } },
  { name: 'New Zealand', market: 'NZ', ticked: [] },
  { name: 'no market (the Pages build)', market: null, ticked: ['tmg'] },
  { name: 'US minor', market: 'US', minor: true, ticked: [] },
];

it('US-80 AC15: the cases fixture the iPhone replays matches the table', () => {
  const minorCards = cardsOf(2015);
  const out = CASES.map(({ name, market, posture, medium, minor, ticked, named }) => {
    const cards = minor ? minorCards : ADULT;
    const context: SupplementListContext = { results: minor ? { age: 11, knownMinor: true } : adult, market, posture: posture ?? 'doctor', medium: medium ?? 'web',
      drinkWarning: { eGFR: undefined, potassiumMedicine: false } };
    const records = active(...ticked).map((r) => ({ ...r, supplementName: named?.[r.supplementKey] ?? r.supplementName }));
    const list = shownSupplements(productSupplementMenu(cards, context) ?? supplementMenu(cards), records);
    const row = (r: ShownSupplements['rows'][number]) => ({ key: r.key, title: r.title, ticked: r.ticked, savedKey: r.savedKey,
      confirmInCard: r.confirmInCard, link: r.product?.link?.url ?? null });
    return { name, market, posture: context.posture, medium: context.medium, minor: !!minor, ticked, named: named ?? {},
      rows: list.rows.map(row), group: list.group && list.group.rows.map(row), others: list.others, lines: list.lines, fdaLine: list.fdaLine };
  });
  const path = join(__dirname, '../src/__fixtures__/supplement-list-cases.json');
  const text = JSON.stringify(out, null, 2) + '\n';
  if (process.env.WRITE_SUPPLEMENT_LIST_CASES) writeFileSync(path, text);
  expect(readFileSync(path, 'utf8')).toBe(text);
});
