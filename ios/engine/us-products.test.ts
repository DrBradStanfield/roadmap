// US-80 on the iPhone (amends US-61 AC4, AC5, AC7, AC8): screenJson carries health-core's suggested supplement list in
// myData.supplements.list, the products in it for a known adult on a US App Store storefront. The plan's own sections
// stay the web's planSections, product-free, and no US-61 overlay (plan.usProducts) is sent in any country.
import { readCode } from '../../tests/source-code.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { US_SUPPLEMENT_DESCRIPTIONS } from '../../packages/health-core/src/suggestions';
import { US_SUPPLEMENT_REFERENCES } from '../../packages/health-core/src/evidence-general';
import { marketOf } from '../../packages/health-core/src/us-products';
import { FDA_LINE } from '../../packages/health-core/src/us-product-cards';
import { provider } from '../../packages/health-core/src/medication-record.fixtures';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { applyEdit, newRecord } from './my-data';
import { screenJson } from './entry';

const NOW = '2026-10-21T08:00:00.000Z';
const sample = readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8');

function record(profile: { birthYear?: number; birthMonth?: number }): string {
  const outcome = applyEdit(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland') as RoadmapFile,
    { kind: 'profile', sex: 'male', height: 180, ...profile }, NOW);
  if (!outcome.ok) throw new Error(outcome.message);
  return JSON.stringify(outcome.file);
}

type Card = { id: string; description: string; references?: unknown };
type Row = { key: string; card?: Card | null; product?: { link?: { url: string } | null; inside: { card?: Card | null }[] } | null };
const screenOf = (text: string, ...more: unknown[]) => JSON.parse((screenJson as (...a: unknown[]) => string)(text, NOW, 'phone', '{}', ...more));
const listOf = (text: string, ...more: unknown[]) => screenOf(text, ...more).myData.supplements.list as { rows: Row[]; lines: string[]; fdaLine: string | null };
const cardsOf = (rows: Row[]) => rows.flatMap((row) => [row.card, ...row.product?.inside.map((i) => i.card) ?? []]).filter((c): c is Card => !!c);

describe('screenJson: the supplement list on the iPhone (US-80 AC2, AC12, AC14)', () => {
  it('gives a US adult the products, with the ios UTM tag, no Amazon link, the ownership line and the FDA line', () => {
    for (const args of [[true], [false, 'USA'], [undefined, 'USA']]) {
      const list = listOf(sample, ...args);
      expect(list.rows.map((r) => r.key), String(args)).toEqual(['product_microvitamin_plus', 'product_microvitamin_capsules', 'product_sleep', 'product_omega3_whc', 'product_potassium_fiber_drink']);
      const links = list.rows.map((r) => r.product?.link?.url ?? null);
      expect(links[3], 'omega-3: no link on the iPhone (AC12)').toBeNull();
      for (const url of links.slice(0, 3)) expect(url).toMatch(/^https:\/\/microvitamin\.com\/products\/[a-z-]+\?utm_source=health-tool&utm_medium=ios$/);
      // AC27: the drink's link is the plain page, with no UTM tag.
      expect(links[4]).toBe('https://microvitamin.com/products/potassium-fiber-drink');
      expect(JSON.stringify(list)).not.toMatch(/amzn\.to|commission/i);
      expect(list.lines).toHaveLength(1);
      expect(list.fdaLine).toBe(FDA_LINE);
    }
  });

  it('opens each card in its US text beside a product, while the plan\'s sections keep the full text (AC9)', () => {
    const screen = screenOf(sample, true);
    const shown = cardsOf(screen.myData.supplements.list.rows);
    for (const id of ['supplement-micronutrient-base', 'supplement-creatine', 'supplement-tmg'] as const) {
      const card = shown.find((c) => c.id === id)!;
      expect(card.description, id).toBe(US_SUPPLEMENT_DESCRIPTIONS[id]);
      expect(card.references, id).toEqual(US_SUPPLEMENT_REFERENCES[id]);
    }
    expect(JSON.stringify(screen.plan.sections)).not.toMatch(/MicroVitamin|microvitamin\.com|usProduct|ownershipLine/);
    expect(screen.plan.sections).toEqual(screenOf(sample, false).plan.sections);
  });

  it('sends no US-61 overlay in any country, or to an app that sends four arguments', () => {
    for (const args of [[], [true], [false], [true, 'USA'], [false, 'AUS']]) expect(screenOf(sample, ...args).plan.usProducts, String(args)).toBeUndefined();
    // I-2 step 2: an isUS that is not a boolean is refused where it enters (the contract's type).
    for (const isUS of ['true', 1, 'USA']) expect(() => screenOf(sample, isUS), String(isUS)).toThrow('screenJson: isUS');
  });

  it('gives an older app (four arguments) and a storefront with no code the generic list: no product, no FDA line', () => {
    for (const list of [listOf(sample), listOf(sample, false)]) {
      expect(list.rows.some((r) => r.product)).toBe(false);
      expect(list.rows.map((r) => r.key)).toContain('vitamin_d3_k2');
      expect(list.fdaLine).toBeNull();
    }
  });

  it('gives a storefront elsewhere than New Zealand the generic list and the drink; New Zealand no drink (AC4)', () => {
    const elsewhere = listOf(sample, false, 'AUS');
    expect(elsewhere.rows.at(-1)!.key).toBe('product_potassium_fiber_drink');
    expect(elsewhere.rows.at(-1)!.product!.link!.url).toBe('https://potassiumfiber.com');
    expect(elsewhere.fdaLine).toBeNull();
    expect(listOf(sample, false, 'NZL').rows.map((r) => r.key)).not.toContain('product_potassium_fiber_drink');
  });

  it('leaves out the drink for a recorded eGFR below 45, in the US and elsewhere; the person\'s own entry stays (AC26)', () => {
    const withEgfr = (value: number, ticked = false) => {
      const record = JSON.parse(sample);
      record.labValues.push({ ...record.labValues[0], id: `test-egfr-${value}`, metricName: 'egfr', value, unit: 'mL/min/1.73m²' });
      if (ticked) record.supplements.push({ id: 'test-drink', supplementKey: 'product_potassium_fiber_drink', supplementName: 'Potassium Fiber Drink',
        doseValue: null, doseUnit: null, status: 'active', startedAt: '2026-05-12T08:00:00Z', updatedAt: '2026-05-12T08:00:00Z', deviceId: 'phone' });
      return JSON.stringify(record);
    };
    for (const args of [[true, 'USA'], [false, 'AUS']]) {
      expect(listOf(withEgfr(44), ...args).rows.map((r) => r.key), String(args)).not.toContain('product_potassium_fiber_drink');
      expect(listOf(withEgfr(45), ...args).rows.map((r) => r.key), String(args)).toContain('product_potassium_fiber_drink');
      expect((listOf(withEgfr(44, true), ...args) as unknown as { others: string[] }).others, String(args)).toContain('product_potassium_fiber_drink');
    }
  });

  it('leaves out the drink for a current medicine its warning names, in the US and elsewhere; a stopped one does not (AC27)', () => {
    const medicine = (providerStatus: string) => {
      const record = JSON.parse(sample);
      record.schemaVersion = 5;
      record.medicationRecords = [{ ...provider, displayName: 'Lisinopril 10 mg oral tablet', providerStatus }];
      record.medicationDecisions = [];
      return JSON.stringify(record);
    };
    for (const args of [[true, 'USA'], [false, 'AUS']]) {
      expect(listOf(medicine('active'), ...args).rows.map((r) => r.key), String(args)).not.toContain('product_potassium_fiber_drink');
      expect(listOf(medicine('stopped'), ...args).rows.map((r) => r.key), String(args)).toContain('product_potassium_fiber_drink');
    }
    expect(JSON.stringify(listOf(medicine('active'), true, 'USA'))).not.toMatch(/lisinopril/i);
  });

  it('gives a known minor and an unknown age no product, even in the US (medicinesShown)', () => {
    expect(listOf(record({ birthYear: 2012, birthMonth: 1 }), true, 'USA').rows).toEqual([]);
    expect(listOf(record({}), true, 'USA').rows.some((r) => r.product)).toBe(false);
    expect(listOf(record({ birthYear: 1970, birthMonth: 1 }), true, 'USA').rows.some((r) => r.product)).toBe(true);
  });
});

// The iPhone passes StoreKit's code as it is; its one literal, the US code an engine before US-80 reads as isUS, is
// the code health-core's marketOf reads as the US.
describe('US-80 AC2: the Swift storefront code is health-core\'s', () => {
  it('AppStoreCountry.us reads as the US', () => {
    const swift = readCode(join(__dirname, '../HealthRoadmap/App/AppStoreCountry.swift'));
    const us = /static let us = "([^"]*)"/.exec(swift)?.[1];
    expect(us).toBe('USA');
    expect(marketOf(us)).toBe('US');
  });
});
