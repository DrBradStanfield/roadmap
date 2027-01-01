// US-80 AC19, AC21, AC22: a product card's safety text, its link's host and its photo, decided once in health-core.
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeRecordPlan } from '../src/record-plan';
import { planSections } from '../src/plan-sections';
import { shownSupplements } from '../src/supplement-list';
import { productLinkAllowed, productSupplementMenu, PRODUCT_LINK_HOSTS, type UsProductMedium } from '../src/us-products';
import { BASE_K2, OMEGA3_SAFETY, US_SUPPLEMENT_DESCRIPTIONS } from '../src/suggestions-supplements';
import { D3_K2_CLOTTING } from '../src/card-wording-general';
import { DRINK } from '../src/us-product-cards';
import type { Suggestion } from '../src/types';
import { newRecord } from '../../../ios/engine/my-data';
import { NOW, edited } from '../../../ios/engine/my-data.test-helpers';

const file = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', sex: 'female', height: 165, birthYear: 1970, birthMonth: 1 });
const CARDS: Suggestion[] = planSections(computeRecordPlan(file, new Date(NOW), {})!.suggestions).flatMap((s) => s.cards.flatMap((c) => c.suggestions));
const products = (market: string, medium: UsProductMedium = 'web') =>
  shownSupplements(productSupplementMenu(CARDS, { results: { age: 56 }, market, posture: 'doctor', medium, drinkWarning: { eGFR: undefined, potassiumMedicine: false } })!, []).rows.filter((r) => r.product);

describe('US-80 AC19: the safety text drawn first in an opened product card', () => {
  it('is the approved explainers\' own sentences: the warfarin line for Powder and Capsules, the AF line for Omega-3, the drink\'s warning; none for Sleep', () => {
    const safety = Object.fromEntries(products('US').map((r) => [r.product!.product, r.product!.safety]));
    expect(safety).toEqual({
      microvitamin_plus: [D3_K2_CLOTTING], microvitamin_capsules: [BASE_K2], sleep: [], omega3_whc: [OMEGA3_SAFETY], potassium_fiber_drink: [...DRINK.safety],
    });
    for (const medium of ['ios', 'web'] as const) {
      const inside = products('US', medium).find(r => r.product!.product === 'microvitamin_plus')!.product!.inside;
      expect(inside.find(r => r.title === 'Multivitamin-mineral core')?.card?.description).toContain(BASE_K2);
      expect(inside.find(r => r.title.startsWith('Vitamin D3'))?.card?.description).toContain(D3_K2_CLOTTING);
    }
    // Verbatim from the explainers the person can open: no new wording.
    expect(US_SUPPLEMENT_DESCRIPTIONS['supplement-micronutrient-base']).toContain(BASE_K2);
    expect(US_SUPPLEMENT_DESCRIPTIONS['supplement-omega3']).toContain(OMEGA3_SAFETY);
    expect(DRINK.safety[0]).toMatch(/^Contains 500 mg of added potassium per serving .* If you are pregnant or breastfeeding, ask your doctor first\.$/);
    // The warning is drawn once, first, not again among the lines.
    expect(products('AU').at(-1)!.product!.lines.join(' ')).not.toContain('added potassium');
  });
});

describe('US-80 AC21: a product link opens only on a listed host', () => {
  const table: [string, UsProductMedium, boolean][] = [
    ['https://microvitamin.com/products/microvitamin-plus?utm_source=health-tool&utm_medium=web', 'web', true],
    ['https://www.microvitamin.com/products/sleep', 'ios', true],
    ['https://microvitamin.com/products/sleep', 'android', true],
    ['https://link.amazon/', 'android', false],
    ['https://potassiumfiber.com?utm_source=health-tool&utm_medium=ios', 'ios', true],
    // AC27: the drink's plain pages, with no UTM tag.
    ['https://potassiumfiber.com', 'ios', true],
    ['https://microvitamin.com/products/potassium-fiber-drink', 'ios', true],
    ['https://link.amazon/B06OUNXbD', 'web', true],
    ['https://link.amazon/B06OUNXbD', 'ios', false],
    ['https://amzn.to/abc', 'web', false],
    ['https://link.amazon.evil.example/B06OUNXbD', 'web', false],
    ['HTTPS://MicroVitamin.COM/products/microvitamin', 'web', true],
    ['http://microvitamin.com/products/microvitamin', 'web', false],
    ['https://microvitamin.com.evil.example/products', 'web', false],
    ['https://evilmicrovitamin.com/', 'web', false],
    ['https://shop.microvitamin.com/', 'web', false],
    ['https://www.www.microvitamin.com/', 'web', false],
    ['https://microvitamin.com./products', 'web', false],
    ['https://microvitamin.com@evil.example/', 'web', false],
    ['https://user:pass@microvitamin.com/', 'web', false],
    ['https://microvitamin.com:8443/', 'web', false],
    ['https://xn--microvitamn-7ib.com/', 'web', false],
    ['javascript:alert(1)', 'web', false],
    ['not a url', 'web', false],
    ['https://microvitamin.com\\@evil.example/', 'web', false],
    ['https://microvitamin.com%2eevil.example/', 'web', false],
    [' https://microvitamin.com/', 'web', false],
    // A percent-encoded host the iPhone's URL would decode to a listed one (2026-12-21 review).
    ['https://microvitamin%2Ecom/products/sleep', 'ios', false],
    ['https://www%2emicrovitamin.com/', 'ios', false],
    ['https://potassiumfiber%2ecom', 'ios', false],
  ];

  it('the table is the one fixture the iPhone replays (product-link-cases.json), each case judged for all clients', () => {
    const rows = [...new Set(table.map(([url]) => url))].map((url) => ({ url, web: productLinkAllowed(url, 'web'), ios: productLinkAllowed(url, 'ios'), android: productLinkAllowed(url, 'android') }));
    const path = join(__dirname, '../src/__fixtures__/product-link-cases.json');
    const text = JSON.stringify(rows, null, 2) + '\n';
    if (process.env.WRITE_PRODUCT_LINK_CASES) writeFileSync(path, text);
    expect(readFileSync(path, 'utf8')).toBe(text);
  });

  it('needs no URL global, as the iPhone\'s JavaScriptCore has none', () => {
    const saved = globalThis.URL;
    try {
      Object.defineProperty(globalThis, 'URL', { value: undefined, configurable: true, writable: true });
      expect(productLinkAllowed('https://microvitamin.com/products/sleep?utm_source=health-tool&utm_medium=ios', 'ios')).toBe(true);
      expect(products('US', 'ios').filter((r) => r.product!.link).length).toBe(4);
    } finally {
      Object.defineProperty(globalThis, 'URL', { value: saved, configurable: true, writable: true });
    }
  });
  it.each(table)('%s on %s: %s', (url, medium, allowed) => {
    expect(productLinkAllowed(url, medium)).toBe(allowed);
  });

  it('every link the list builds passes, on all clients and in every market', () => {
    expect(PRODUCT_LINK_HOSTS).toEqual({ android: ['microvitamin.com', 'potassiumfiber.com'], ios: ['microvitamin.com', 'potassiumfiber.com'], web: ['microvitamin.com', 'potassiumfiber.com', 'link.amazon'] });
    for (const medium of ['web', 'ios', 'android'] as const) {
      for (const market of ['US', 'AU', 'GB']) {
        for (const row of products(market, medium)) {
          if (row.product!.link) expect(productLinkAllowed(row.product!.link.url, medium), row.key).toBe(true);
        }
      }
    }
  });
});

describe('US-80 AC22: each product carries its photo\'s file name', () => {
  it('a plain file name per product, the files all clients bundle', () => {
    expect(products('US').map((r) => [r.product!.product, r.product!.image])).toEqual([
      ['microvitamin_plus', 'supplement-powder.png'], ['microvitamin_capsules', 'supplement-capsules.png'], ['sleep', 'supplement-sleep.png'],
      ['omega3_whc', 'supplement-omega3.jpg'], ['potassium_fiber_drink', 'supplement-fiber-drink.jpg']]);
  });
});
