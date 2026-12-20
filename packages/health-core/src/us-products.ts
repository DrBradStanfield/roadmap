/**
 * US-61: Brad's own products on the US version of the plan's supplement cards.
 *
 * The engine (generateSuggestions, runRoadmap, get_plan, the CLI, the chat
 * context) never reads this file: it emits the same generic cards in every
 * country. Only the screen overlays a product block, on the Shopify web build
 * and the iPhone app, for a known adult in the US. Import this module by path,
 * and only under SHOPIFY_SURFACE on the web, so the GitHub Pages bundle carries
 * no product name. The package has no root entry, so nothing pulls it in by accident.
 *
 * Pure and JSON-shaped, so the iPhone's engine bundle can call it too.
 */
import type { HealthResults, Suggestion, UsProductCardId, UsVariantCardId } from './types';
import type { PlanCard, PlanSection } from './plan-sections';
import { medicinesShown } from './suggestions-context';
import { US_SUPPLEMENT_DESCRIPTIONS } from './suggestions-supplements';
import { US_SUPPLEMENT_REFERENCES } from './evidence-general';
import { CAUTION_PRODUCTS } from './card-cautions';
import { genericRow, optionName, supplementMenu, type SupplementMenu, type SupplementMenuRow } from './supplement-list';
import { CAPSULES, DRINK, FDA_LINE, NOT_IN_CAPSULES, OMEGA3, OMEGA3_BRAND, POWDER, SLEEP, US_LIST_OWNERSHIP_LINE, type ProductWords } from './us-product-cards';

export type UsProduct = 'microvitamin_plus' | 'microvitamin_capsules' | 'sleep' | 'omega3_whc' | 'potassium_fiber_drink';
export type UsProductMedium = 'web' | 'ios';

/** Each product's name and page. The server's event schema takes these keys as the `product` words (US-61 AC8, US-80). */
export const US_PRODUCTS: Readonly<Record<UsProduct, { name: string; url: string }>> = {
  microvitamin_plus: { name: 'MicroVitamin+', url: 'https://microvitamin.com/products/microvitamin-plus' },
  microvitamin_capsules: { name: 'MicroVitamin Capsules', url: 'https://microvitamin.com/products/microvitamin' },
  sleep: { name: 'Sleep', url: 'https://microvitamin.com/products/sleep' },
  omega3_whc: { name: OMEGA3.name, url: OMEGA3.link.url },
  potassium_fiber_drink: { name: DRINK.name, url: DRINK.usUrl },
};

/** Card id → its product and line (Brad's final text, 2026-10-31). Only these six IDs get blocks. The Sleep product stays on Melatonin. */
export const US_PRODUCT_LINES: Readonly<Record<UsProductCardId, { product: UsProduct; line: string }>> = {
  'supplement-micronutrient-base': {
    product: 'microvitamin_plus',
    line: 'COSMOS tested a standard multivitamin (Centrum Silver), not MicroVitamin+. It is the trial that led Dr Brad to create MicroVitamin+, which uses doses close to daily needs rather than megadoses.',
  },
  'supplement-creatine': { product: 'microvitamin_plus', line: 'MicroVitamin+ contains 5 g of creatine monohydrate.' },
  'supplement-collagen': { product: 'microvitamin_plus', line: 'MicroVitamin+ contains 12.5 g of collagen peptides.' },
  'supplement-lutein-zeaxanthin': {
    product: 'microvitamin_plus',
    line: 'MicroVitamin+ contains 10 mg of lutein and 2 mg of zeaxanthin, the doses used in the AREDS2 trial.',
  },
  'supplement-tmg': { product: 'microvitamin_plus', line: 'MicroVitamin+ contains 500 mg of TMG.' },
  'supplement-sleep': {
    product: 'sleep',
    line: 'Sleep contains 0.8 mg of sustained-release melatonin, 2,400 mg of glycine and magnesium bisglycinate.',
  },
};

/** Shown once, under the last Supplements card, whenever any block shows. */
export const US_OWNERSHIP_LINE = 'Brad Stanfield founded and owns the company that sells MicroVitamin+ and Sleep.';

/** A page with the tool's UTM tag. */
const tagged = (url: string, medium: UsProductMedium) => `${url}?utm_source=health-tool&utm_medium=${medium}`;

/** The product page with the tool's UTM tag. */
export function usProductUrl(product: UsProduct, medium: UsProductMedium): string {
  return tagged(US_PRODUCTS[product].url, medium);
}

/** Dr Brad's product on one card. */
export interface UsProductBlock {
  product: UsProduct;
  name: string;
  line: string;
  url: string;
}

/** A card's suggestion with its US text and references in place, and its block. */
export type UsSuggestion = Suggestion & { usProduct?: UsProductBlock };
export type UsPlanCard = Omit<PlanCard, 'suggestions'> & { suggestions: UsSuggestion[] };
/** A section; `ownershipLine` is US_OWNERSHIP_LINE on the Supplements section when it shows a block. */
export type UsPlanSection = Omit<PlanSection, 'cards'> & { cards: UsPlanCard[]; ownershipLine?: string };

function isProductCard(id: string): id is UsProductCardId {
  return Object.prototype.hasOwnProperty.call(US_PRODUCT_LINES, id);
}

function withProduct(s: Suggestion, medium: UsProductMedium): UsSuggestion {
  if (!isProductCard(s.id)) return s;
  const { product, line } = US_PRODUCT_LINES[s.id];
  // Use a shorter description where needed to keep disease outcomes away from named products.
  const description = US_SUPPLEMENT_DESCRIPTIONS[s.id];
  return {
    ...s,
    ...(description ? { description, references: US_SUPPLEMENT_REFERENCES[s.id] } : {}),
    usProduct: { product, name: US_PRODUCTS[product].name, line, url: usProductUrl(product, medium) },
  };
}

/**
 * planSections' layout as the US overlay shows it (US-61 AC2, AC4–AC7), the one
 * place that decides it: on the Supplements section only, each mapped card takes
 * its block and its US text and references when it has them, and the section
 * takes the ownership line. Null when nothing shows, so the caller draws the
 * sections as they are: blocks show only to a known adult (medicinesShown,
 * checked here) in the US (web: Liquid's market country; iPhone: App Store
 * storefront USA). They depend only on which cards are present, never on a
 * health value.
 */
export function usProductSections(
  sections: readonly PlanSection[],
  results: Pick<HealthResults, 'age' | 'knownMinor'>,
  isUS: boolean,
  medium: UsProductMedium,
): UsPlanSection[] | null {
  if (!isUS || !medicinesShown(results)) return null;
  let shown = false;
  const overlaid = sections.map((section): UsPlanSection => {
    if (section.key !== 'supplements') return section;
    // Single cards only: a grouped card has no block to draw on the web.
    const cards = section.cards.map((card): UsPlanCard => card.suggestions.length === 1 ? { ...card, suggestions: [withProduct(card.suggestions[0], medium)] } : card);
    if (!cards.some((c) => c.suggestions.some((s) => s.usProduct))) return section;
    shown = true;
    return { ...section, cards, ownershipLine: US_OWNERSHIP_LINE };
  });
  return shown ? overlaid : null;
}

/** Where the list is drawn and for whom (US-80 AC2). `market`: the web's Liquid market country or the iPhone's
 *  App Store storefront (ISO alpha-2 or alpha-3); `posture`: microvitamin.com's brand surface or the doctor's. */
export interface SupplementListContext {
  results: Pick<HealthResults, 'age' | 'knownMinor'>;
  market: string | null | undefined;
  posture: 'doctor' | 'brand';
  medium: UsProductMedium;
}

/** A market code as two letters: the storefront's "USA" and "NZL" read as "US" and "NZ"; no code, no market. */
export function marketOf(code: string | null | undefined): string | null {
  const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (c === 'USA') return 'US';
  if (c === 'NZL') return 'NZ';
  return /^[A-Z]{2,3}$/.test(c) ? c : null;
}

type Cards = ReadonlyMap<string, Suggestion>;

/** A card as it reads beside a named product: its US text and references when it has them (US-80 AC9). */
function usCard(cards: Cards, id: string): Suggestion | null {
  const card = cards.get(id);
  if (!card) return null;
  const description = US_SUPPLEMENT_DESCRIPTIONS[id as UsVariantCardId];
  return description ? { ...card, description, references: US_SUPPLEMENT_REFERENCES[id as UsVariantCardId] ?? card.references } : card;
}

function productRow(words: ProductWords, cards: Cards, medium: UsProductMedium): SupplementMenuRow {
  const product = words.key as UsProduct;
  return {
    key: words.key, name: words.name, title: words.name, line: words.line, card: null,
    caution: CAUTION_PRODUCTS.includes(product), dose: false,
    product: {
      product, image: null, headline: words.headline, subline: words.subline, points: words.points, lines: words.lines,
      link: { label: words.button, url: usProductUrl(product, medium) }, linkNote: null,
      inside: words.inside.map(({ title, cardId, note }) => ({ title, card: cardId ? usCard(cards, cardId) : null, note: note ?? null })),
    },
  };
}

/** The drink's row (US-80 AC4): its nutrients, the full warning and the profit line; no explainer, no dose. */
function drinkRow(market: string, medium: UsProductMedium): SupplementMenuRow {
  return {
    key: DRINK.key, name: DRINK.name, title: DRINK.name, line: null, card: null, caution: CAUTION_PRODUCTS.includes(DRINK.key), dose: false,
    product: {
      product: DRINK.key, image: null, headline: null, subline: null, points: [], lines: [...DRINK.lines],
      link: { label: DRINK.button, url: tagged(market === 'US' ? DRINK.usUrl : DRINK.url, medium) }, linkNote: null, inside: [],
    },
  };
}

/** Omega-3 (US-80 AC12): the fish oil Brad takes, its explainer under it, and on the web only the Amazon link and
 *  its commission line. On microvitamin.com, a generic row with the EPA and DHA criteria: no brand, link or Dr Brad. */
function omega3Row(cards: Cards, posture: SupplementListContext['posture'], medium: UsProductMedium): SupplementMenuRow | null {
  const card = cards.get('supplement-omega3');
  if (posture === 'brand') {
    return card ? genericRow(OMEGA3_BRAND.key, { ...card, title: OMEGA3_BRAND.name, description: OMEGA3_BRAND.criteria, references: [] }) : null;
  }
  return {
    key: OMEGA3.key, name: OMEGA3.name, title: OMEGA3.title, line: OMEGA3.line, card: null, caution: CAUTION_PRODUCTS.includes(OMEGA3.key), dose: false,
    product: {
      product: OMEGA3.key, image: null, headline: null, subline: null, points: [], lines: [],
      link: medium === 'web' ? { ...OMEGA3.link } : null, linkNote: medium === 'web' ? OMEGA3.linkNote : null,
      inside: [{ title: 'Omega-3', card: usCard(cards, 'supplement-omega3'), note: null }],
    },
  };
}

/**
 * The suggested list with Dr Brad's products (US-80), the one place that decides it; null when the generic list
 * (supplement-list.ts supplementMenu) stands as it is. Only a known adult (medicinesShown) with a known market sees
 * a product: in the US, MicroVitamin+ Powder, MicroVitamin Capsules, Sleep, Omega-3 and the drink, in that order,
 * the Powder and the Capsules hiding each other, "Not in the capsules" under a ticked Capsules, the ownership line
 * under it all; elsewhere but New Zealand, the generic list and the drink. Never a health value.
 */
export function productSupplementMenu(suggestions: readonly Suggestion[], { results, market, posture, medium }: SupplementListContext): SupplementMenu | null {
  const where = marketOf(market);
  if (!where || !medicinesShown(results)) return null;
  const generic = supplementMenu(suggestions);
  const drink = where === 'NZ' ? [] : [drinkRow(where, medium)];
  if (where !== 'US') return drink.length ? { ...generic, rows: [...generic.rows, ...drink] } : null;
  const cards: Cards = new Map(suggestions.map((s) => [s.id, s]));
  const omega3 = omega3Row(cards, posture, medium);
  const group = NOT_IN_CAPSULES.keys.flatMap(([key, id]) => {
    const card = usCard(cards, id);
    // Fiber is named as a supplement, and opens its description only: its "Why" names heart outcomes (owner's ruling G10).
    const shown = card && id === 'fiber' ? { ...card, title: optionName(key, card.title), reason: undefined, guidelines: undefined, references: undefined } : card;
    return shown ? [genericRow(key, shown)] : [];
  });
  return {
    rows: [productRow(POWDER, cards, medium), productRow(CAPSULES, cards, medium), productRow(SLEEP, cards, medium), ...(omega3 ? [omega3] : []), ...drink],
    exclusive: [POWDER.key, CAPSULES.key],
    group: { title: NOT_IN_CAPSULES.title, when: CAPSULES.key, rows: group },
    lines: [US_LIST_OWNERSHIP_LINE],
    fdaLine: medium === 'ios' ? FDA_LINE : null,
  };
}
