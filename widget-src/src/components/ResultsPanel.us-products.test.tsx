// @vitest-environment jsdom
/**
 * US-61 — a US adult sees Brad's own products on the plan's supplement cards.
 * The overlay is the web half: the engine's cards are unchanged, and the
 * Shopify build alone lays the product blocks, the US card text and the one
 * ownership line over them, for a known adult in the US market.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statTiles } from '@roadmap/health-core/stat-tiles';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { calculateHealthResults } from '@roadmap/health-core/calculations';
import { US_SUPPLEMENT_DESCRIPTIONS } from '@roadmap/health-core/suggestions';
import { US_SUPPLEMENT_REFERENCES } from '@roadmap/health-core/evidence';
import { US_OWNERSHIP_LINE, US_PRODUCT_LINES, type UsPlanSection } from '@roadmap/health-core/us-products';
import { resolveMarketCountry } from '../lib/host-page';
import { cascaded, parseRules, STYLES } from '../testing/css-cascade';

const mocks = vi.hoisted(() => ({
  trackProductEvent: vi.fn(),
  shopify: { value: true },
  country: { value: 'US' as string | null },
  /** Stands in for usProductSections when set. */
  overlay: { value: null as null | ((...args: unknown[]) => UsPlanSection[] | null) },
}));
vi.mock('../lib/roadmap-data', () => ({
  getReportHtml: vi.fn(), sendGuestReport: vi.fn(), getReportEmailCaptured: () => false, markReportEmailCaptured: vi.fn(), getShownErase: () => 'erase-1',
}));
vi.mock('../lib/server-api', () => ({ trackProductEvent: mocks.trackProductEvent }));
vi.mock('../lib/build-flags', () => ({ get SHOPIFY_SURFACE() { return mocks.shopify.value; }, LOCAL_FIRST: true }));
vi.mock('../lib/market-country', async (original) => ({
  ...await original<typeof import('../lib/market-country')>(),
  getMarketCountry: () => mocks.country.value,
}));
vi.mock('./FeedbackForm', () => ({ FeedbackForm: () => null }));
vi.mock('@roadmap/health-core/us-products', async (original) => {
  const real = await original<typeof import('@roadmap/health-core/us-products')>();
  return { ...real, usProductSections: (...args: Parameters<typeof real.usProductSections>) => (mocks.overlay.value ?? real.usProductSections)(...args) };
});
import { PlanHost as ResultsPanel } from '../testing/plan-host';

const YEAR = new Date().getFullYear();
const adult = calculateHealthResults({ heightCm: 175, sex: 'male', weightKg: 80, birthYear: YEAR - 55 });
// A very different adult: the same blocks (AC4).
const otherAdult = calculateHealthResults({ heightCm: 160, sex: 'female', weightKg: 95, birthYear: YEAR - 30, ldlC: 5.2, hba1c: 50 });
const minor = calculateHealthResults({ heightCm: 150, sex: 'female', weightKg: 45, birthYear: YEAR - 10 });
const unknownAge = calculateHealthResults({ heightCm: 175, sex: 'male', weightKg: 80 });

const PRODUCT_CARDS = Object.keys(US_PRODUCT_LINES) as (keyof typeof US_PRODUCT_LINES)[];
const WHO_SENTENCE = "WHO's 2026 dementia guideline";

/** The plan with every card opened, since a card is closed to its title (US-73 AC18); `closed` leaves them shut. */
function show(results = adult, closed = false) {
  const view = render(<ResultsPanel results={results} isValid tiles={results ? statTiles(results, { unitSystem: 'si' }) : []} />);
  if (!closed) for (const head of view.container.querySelectorAll('.suggestion-head')) fireEvent.click(head);
  return view;
}
function cardById(container: HTMLElement, id: string): HTMLElement {
  const title = adult.suggestions.find((s) => s.id === id)!.title;
  const card = Array.from(container.querySelectorAll<HTMLElement>('[data-topic="supplements"] .suggestion-subsection'))
    .find((c) => c.querySelector('.suggestion-title-text')?.textContent === title);
  if (!card) throw new Error(`no card for ${id}`);
  return card;
}
function blockedCardTitles(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('.us-product'))
    .map((b) => b.closest('.suggestion-subsection')?.querySelector('.suggestion-title-text')?.textContent ?? '');
}

beforeEach(() => {
  mocks.shopify.value = true;
  mocks.country.value = 'US';
  mocks.overlay.value = null;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe('US-61 AC4/AC5: blocks for a known adult in the US, on the Shopify build', () => {
  it('lays one block on each mapped supplement card, in card order, and none on omega-3 or fiber (AC6)', () => {
    const { container } = show();
    const expected = adult.suggestions.filter((s) => (PRODUCT_CARDS as string[]).includes(s.id)).map((s) => s.title);
    expect(expected).toHaveLength(6);
    expect(blockedCardTitles(container)).toEqual(expected);
    for (const id of ['omega3', 'vitamin-d3-k2', 'lycopene', 'hyaluronic-acid', 'taurine', 'glycine', 'magnesium']) {
      expect(cardById(container, 'supplement-' + id).querySelector('.us-product')).toBeNull();
    }
    // Fiber sits in the Nutrition card, which the overlay never touches.
    expect(container.querySelector('[data-topic="weight"] .us-product')).toBeNull();
    expect(container.querySelectorAll('.us-ownership')).toHaveLength(1);
    expect(container.querySelector('.mh-status, .suggestion-urgent')).toBeNull();
  });

  it('each block shows its line and a link to its product with the web UTM tag, in a new tab', () => {
    const { container } = show();
    for (const id of PRODUCT_CARDS) {
      const block = cardById(container, id).querySelector('.us-product')!;
      expect(block.querySelector('.us-product-line')?.textContent).toBe(US_PRODUCT_LINES[id].line);
      const link = block.querySelector('a')!;
      const product = US_PRODUCT_LINES[id].product;
      expect(link.getAttribute('href')).toBe(product === 'sleep'
        ? 'https://microvitamin.com/products/sleep?utm_source=health-tool&utm_medium=web'
        : 'https://microvitamin.com/products/microvitamin-plus?utm_source=health-tool&utm_medium=web');
      expect(link.textContent).toContain(product === 'sleep' ? 'Sleep' : 'MicroVitamin+');
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener');
    }
  });

  it('shows two very different adults the same blocks', () => {
    const first = blockedCardTitles(show(adult).container);
    cleanup();
    expect(blockedCardTitles(show(otherAdult).container)).toEqual(first);
  });

  it.each([
    ['outside the US', () => { mocks.country.value = 'NZ'; }, adult],
    ['with no market country', () => { mocks.country.value = null; }, adult],
    ['for a known minor', () => {}, minor],
    ['for an unknown age', () => {}, unknownAge],
    ['on the GitHub Pages build', () => { mocks.shopify.value = false; }, adult],
  ])('shows no block and no ownership line %s', (_label, setUp, results) => {
    setUp();
    const { container } = show(results);
    expect(container.querySelector('.us-product')).toBeNull();
    expect(container.querySelector('.us-ownership')).toBeNull();
    expect(container.textContent).not.toContain('MicroVitamin+');
    expect(container.textContent).not.toContain(US_OWNERSHIP_LINE);
  });
});

describe('US-61 AC2: the US card text replaces the base text on the US cards only', () => {
  it('only creatine and lutein swap text and references', () => {
    const { container } = show();
    for (const id of ['supplement-creatine', 'supplement-lutein-zeaxanthin'] as const) {
      const card = cardById(container, id);
      expect(card.querySelector('.suggestion-desc')?.textContent).toBe(US_SUPPLEMENT_DESCRIPTIONS[id]);
      const refs = Array.from(card.querySelectorAll('.evidence-refs a')).map((a) => a.getAttribute('href'));
      expect(refs).toEqual(US_SUPPLEMENT_REFERENCES[id]!.map((r) => r.url));
    }
    expect(cardById(container, 'supplement-micronutrient-base').textContent).not.toContain(WHO_SENTENCE);
    for (const id of ['supplement-micronutrient-base', 'supplement-collagen', 'supplement-tmg', 'supplement-omega3', 'supplement-sleep']) {
      expect(cardById(container, id).querySelector('.suggestion-desc')?.textContent)
        .toBe(adult.suggestions.find((s) => s.id === id)!.description);
    }
  });

  // Supplement cards carry no `reason` (withEvidence), so the Why panel is the
  // reference labels alone: the swap must keep these outcomes off US cards.
  const WHY_BANNED: Record<string, RegExp> = {
    'supplement-micronutrient-base': /WHO|dementia/i,
    'supplement-creatine': /memory/i,
    'supplement-lutein-zeaxanthin': /AREDS|macular degeneration/i,
  };
  const whyPanel = (container: HTMLElement, id: string) => {
    const card = cardById(container, id);
    return card.querySelector('.evidence-content')!;
  };

  it('a US adult\'s Why panels name no dementia, memory or macular degeneration outcome', () => {
    const { container } = show();
    for (const [id, banned] of Object.entries(WHY_BANNED)) {
      const panel = whyPanel(container, id);
      expect(panel.querySelectorAll('.evidence-refs a').length).toBeGreaterThan(0);
      expect(panel.textContent).not.toMatch(banned);
    }
  });

  it('outside the US the Why panels keep every reference', () => {
    mocks.country.value = 'GB';
    const { container } = show();
    for (const [id, banned] of Object.entries(WHY_BANNED)) {
      const panel = whyPanel(container, id);
      if (id === 'supplement-micronutrient-base') expect(panel.textContent).not.toMatch(banned);
      else expect(panel.textContent).toMatch(banned);
      expect(panel.querySelectorAll('.evidence-refs a')).toHaveLength(adult.suggestions.find((s) => s.id === id)!.references!.length);
    }
  });

  it('outside the US every card keeps its base text', () => {
    mocks.country.value = 'GB';
    const { container } = show();
    for (const id of ['supplement-micronutrient-base', 'supplement-creatine', 'supplement-lutein-zeaxanthin']) {
      expect(cardById(container, id).querySelector('.suggestion-desc')?.textContent)
        .toBe(adult.suggestions.find((s) => s.id === id)!.description);
    }
    expect(cardById(container, 'supplement-micronutrient-base').textContent).not.toContain(WHO_SENTENCE);
  });
});

describe('US-61 AC7: one ownership line', () => {
  it('appears once, at the foot of the Supplements section, after its last card', () => {
    const { container } = show();
    const lines = container.querySelectorAll('.us-ownership');
    expect(lines).toHaveLength(1);
    expect(lines[0].textContent).toBe(US_OWNERSHIP_LINE);
    // My health's Supplements section (US-62 AC23): the line after its last card.
    const group = container.querySelector('[data-topic="supplements"]')!;
    expect(group.lastElementChild).toBe(lines[0]);
    expect(lines[0].previousElementSibling?.matches('.suggestion-card')).toBe(true);
  });

  it('the blocks and the line are never printed, on paper or in the PDF clone', () => {
    const { container } = show();
    for (const el of container.querySelectorAll('.us-product, .us-ownership')) expect(el.classList.contains('no-print')).toBe(true);
    // !important: a more specific rule that shows them does not bring them back on paper.
    const rival = [...STYLES, ...parseRules('.us-product:not(#x), .us-ownership:not(#x) { display: block }')];
    const blocks = container.querySelectorAll('.us-product, .us-ownership');
    expect(blocks.length).toBeGreaterThan(1);
    for (const el of blocks) {
      for (const width of [600, 768, 1280]) { // a printed page is narrower than a desktop screen
        expect(cascaded(el, 'display', { width, print: true }), `${el.className} @${width}`).toBe('none');
        expect(cascaded(el, 'display', { width, print: true }, rival), `${el.className} @${width}`).toBe('none');
      }
      expect(cascaded(el, 'display', 1280), el.className).toBeUndefined(); // shown on screen
    }
  });
});

describe('US-61: placement is us-products.ts\'s alone', () => {
  // The block goes wherever usProductSections puts it; topicSections (shared with the iPhone)
  // always draws the ownership line under the Supplements cards (US-62 AC18).
  it('draws the block wherever usProductSections puts it, and nowhere else; the line under Supplements', () => {
    // A stand-in that puts the block on the first Foundation card and the line under that section.
    mocks.overlay.value = (sections) => (sections as UsPlanSection[]).map((section) => section.key !== 'info' ? section : {
      ...section,
      ownershipLine: 'Owner line.',
      cards: section.cards.map((card, i) => i > 0 ? card : {
        ...card,
        suggestions: [{ ...card.suggestions[0], description: 'Stand-in text.', usProduct: { product: 'sleep', name: 'Sleep', line: 'A line.', url: 'https://microvitamin.com/products/sleep' } }],
      }),
    });
    const { container } = show();
    const blocks = container.querySelectorAll('.us-product');
    expect(blocks).toHaveLength(1);
    expect(blocks[0].closest('[data-topic]')?.getAttribute('data-topic')).not.toBe('supplements');
    expect(blocks[0].closest('.suggestion-subsection')?.querySelector('.suggestion-desc')?.textContent).toBe('Stand-in text.');
    expect(container.querySelector('[data-topic="supplements"] .us-product')).toBeNull();
    expect(Array.from(container.querySelectorAll('.us-ownership')).map((l) => l.textContent)).toEqual(['Owner line.']);
    expect(container.querySelector('[data-topic="supplements"] .us-ownership')).not.toBeNull();
  });
});

describe('US-61 AC8: the usage signal carries the product alone', () => {
  it('counts a product when the card holding its block opens, never on render or on its close', () => {
    const { container } = show(adult, true);
    const shown = () => mocks.trackProductEvent.mock.calls.filter(([name]) => name === 'us_product_shown');
    expect(shown()).toEqual([]);
    const head = cardById(container, 'supplement-sleep').querySelector('.suggestion-head')!;
    fireEvent.click(head);
    expect(shown()).toEqual([['us_product_shown', { product: 'sleep' }]]);
    fireEvent.click(head);
    expect(shown()).toHaveLength(1);
    fireEvent.click(cardById(container, 'supplement-omega3').querySelector('.suggestion-head')!);
    expect(shown()).toHaveLength(1); // a card with no block counts no product
  });

  it('counts a click with the product alone', () => {
    const { container } = show();
    fireEvent.click(cardById(container, 'supplement-sleep').querySelector('.us-product a')!);
    fireEvent.click(cardById(container, 'supplement-tmg').querySelector('.us-product a')!);
    const clicks = mocks.trackProductEvent.mock.calls.filter(([name]) => name === 'us_product_link_clicked');
    expect(clicks).toEqual([
      ['us_product_link_clicked', { product: 'sleep' }],
      ['us_product_link_clicked', { product: 'microvitamin_plus' }],
    ]);
  });

  it('sends nothing outside the US', () => {
    mocks.country.value = 'AU';
    show();
    expect(mocks.trackProductEvent.mock.calls.filter(([name]) => String(name).startsWith('us_product'))).toEqual([]);
  });
});

describe('US-61 AC5: the market country from the app block', () => {
  function root(country?: string) {
    const el = document.createElement('div');
    if (country !== undefined) el.dataset.country = country;
    return el;
  }
  it('takes a two-letter code and ignores anything else', () => {
    expect(resolveMarketCountry(root('US'))).toBe('US');
    expect(resolveMarketCountry(root(' us '))).toBe('US');
    for (const bad of ['', 'USA', 'U', '12', '<US>', 'U S']) expect(resolveMarketCountry(root(bad))).toBeNull();
    expect(resolveMarketCountry(root())).toBeNull();
    expect(resolveMarketCountry(null)).toBeNull();
  });

  it('the app block passes Shopify\'s market country to the widget root', () => {
    const liquid = readFileSync(resolve(__dirname, '../../../extensions/health-tool-widget/blocks/app-block.liquid'), 'utf8');
    const rootTag = liquid.slice(liquid.indexOf('id="health-tool-root"'));
    expect(rootTag.slice(0, rootTag.indexOf('\n>'))).toContain('data-country="{{ localization.country.iso_code | escape }}"');
  });
});
