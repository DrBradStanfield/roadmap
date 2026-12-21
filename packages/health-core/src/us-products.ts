/**
 * US-61, US-80: Brad's own products in the suggested supplement list.
 *
 * The engine (generateSuggestions, runRoadmap, get_plan, the CLI, the chat
 * context) never reads this file: it emits the same generic cards in every
 * country. Only the screen's supplement list shows a product, on the Shopify web
 * build and the iPhone app, for a known adult in the US. Import this module by path,
 * and only under SHOPIFY_SURFACE on the web, so the GitHub Pages bundle carries
 * no product name. The package has no root entry, so nothing pulls it in by accident.
 *
 * Pure and JSON-shaped, so the iPhone's engine bundle can call it too.
 */
import type { HealthResults, Suggestion, UsVariantCardId } from './types';
import { medicinesShown } from './suggestions-context';
import { US_SUPPLEMENT_DESCRIPTIONS } from './suggestions-supplements';
import { US_SUPPLEMENT_REFERENCES } from './evidence-general';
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

/** A page with the tool's UTM tag. */
const tagged = (url: string, medium: UsProductMedium) => `${url}?utm_source=health-tool&utm_medium=${medium}`;

/** The only hosts a product link may open, by client (US-80 AC21): https, the host itself or its `www.`, nothing
 *  else. The engine drops any other link where it builds the list, and each client checks again where it opens one. */
export const PRODUCT_LINK_HOSTS: Readonly<Record<UsProductMedium, readonly string[]>> = {
  ios: ['microvitamin.com', 'potassiumfiber.com'],
  web: ['microvitamin.com', 'potassiumfiber.com', 'amzn.to'],
};

/** Whether `url` may open as a product link on `medium`: https, no user, password or port, and a host on the list
 *  (exact, or with one leading `www.`). A look-alike (microvitamin.com.evil.example, a trailing dot, userinfo) fails. */
export function productLinkAllowed(url: string, medium: UsProductMedium): boolean {
  // A string check, not `URL`: the iPhone's JavaScriptCore has no URL global. The authority before the first / ? or #
  // must be a bare host name: no user, password, port, percent sign, backslash or space can pass.
  const authority = /^https:\/\/([^/?#]*)(?:[/?#][^\s\\]*)?$/i.exec(url)?.[1].toLowerCase();
  if (!authority || !/^[a-z0-9.-]+$/.test(authority)) return false;
  const host = authority.startsWith('www.') ? authority.slice(4) : authority;
  return PRODUCT_LINK_HOSTS[medium].includes(host);
}

/** A product's link as the list carries it, or none when its host is not on the list. */
const checked = (link: { label: string; url: string }, medium: UsProductMedium) => (productLinkAllowed(link.url, medium) ? link : null);

/** The product page with the tool's UTM tag. */
export function usProductUrl(product: UsProduct, medium: UsProductMedium): string {
  return tagged(US_PRODUCTS[product].url, medium);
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
    key: words.key, name: words.name, title: words.name, line: words.line, card: null, dose: false,
    product: {
      product, image: words.image, safety: [...words.safety], headline: words.headline, subline: words.subline, points: words.points, lines: words.lines,
      link: checked({ label: words.button, url: usProductUrl(product, medium) }, medium), linkNote: null,
      inside: words.inside.map(({ title, cardId, note }) => ({ title, card: cardId ? usCard(cards, cardId) : null, note: note ?? null })),
    },
  };
}

/** The drink's row (US-80 AC4): its full warning first, its nutrients and the profit line; no explainer, no dose. */
function drinkRow(market: string, medium: UsProductMedium): SupplementMenuRow {
  return {
    key: DRINK.key, name: DRINK.name, title: DRINK.name, line: null, card: null, dose: false,
    product: {
      product: DRINK.key, image: DRINK.image, safety: [...DRINK.safety], headline: null, subline: null, points: [], lines: [...DRINK.lines],
      link: checked({ label: DRINK.button, url: tagged(market === 'US' ? DRINK.usUrl : DRINK.url, medium) }, medium), linkNote: null, inside: [],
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
    key: OMEGA3.key, name: OMEGA3.name, title: OMEGA3.title, line: OMEGA3.line, card: null, dose: false,
    product: {
      product: OMEGA3.key, image: OMEGA3.image, safety: [...OMEGA3.safety], headline: null, subline: null, points: [], lines: [],
      link: medium === 'web' ? checked({ ...OMEGA3.link }, medium) : null, linkNote: medium === 'web' ? OMEGA3.linkNote : null,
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
