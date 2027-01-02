// Keep product names out of the generic engine and GitHub Pages.
// Import by path only under SHOPIFY_SURFACE on the web.
import type { HealthResults, Suggestion, UsVariantCardId } from './types';
import { medicinesShown } from './suggestions-context';
import { US_SUPPLEMENT_DESCRIPTIONS } from './suggestions-supplements';
import { US_SUPPLEMENT_REFERENCES } from './evidence-general';
import { drinkWarningApplies, genericRow, optionName, supplementMenu, type DrinkWarningRecord, type SupplementMenu, type SupplementMenuRow } from './supplement-list';
import { US_PRODUCT_WORDS, type UsProduct, CAPSULES, DRINK, FDA_LINE, NOT_IN_CAPSULES, OMEGA3, OMEGA3_BRAND, POWDER, SLEEP, US_LIST_OWNERSHIP_LINE, type ProductWords } from './us-product-cards';

// Keep product names in sync with the server event schema.
export { US_PRODUCT_WORDS, type UsProduct } from './us-product-cards';
export type UsProductMedium = 'web' | 'ios' | 'android';

// The health record determines drink visibility. Never send drink counts or ticks to the server.
export const eventProduct = (product: string): UsProduct | null => (US_PRODUCT_WORDS as readonly string[]).includes(product) ? product as UsProduct : null;

const tagged = (url: string, medium: UsProductMedium) => `${url}?utm_source=health-tool&utm_medium=${medium}`;

// Clients must recheck links before opening them, even after the engine checks them.
export const PRODUCT_LINK_HOSTS: Readonly<Record<UsProductMedium, readonly string[]>> = {
  android: ['microvitamin.com', 'potassiumfiber.com'],
  ios: ['microvitamin.com', 'potassiumfiber.com'],
  web: ['microvitamin.com', 'potassiumfiber.com', 'link.amazon'],
};

// Reject lookalike hosts. Require HTTPS and an exact host with at most one www. prefix.
// Never allow credentials or ports.
export function productLinkAllowed(url: string, medium: UsProductMedium): boolean {
  // iPhone JavaScriptCore has no URL global.
  const authority = /^https:\/\/([^/?#]*)(?:[/?#][^\s\\]*)?$/i.exec(url)?.[1]?.toLowerCase();
  if (!authority || !/^[a-z0-9.-]+$/.test(authority)) return false;
  const host = authority.startsWith('www.') ? authority.slice(4) : authority;
  return PRODUCT_LINK_HOSTS[medium].includes(host);
}

const checked = (link: { label: string; url: string }, medium: UsProductMedium) => (productLinkAllowed(link.url, medium) ? link : null);

// market is the Shopify Liquid country or App Store storefront (ISO alpha-2 or alpha-3).
export interface SupplementListContext {
  results: Pick<HealthResults, 'age' | 'knownMinor'>;
  market: string | null | undefined;
  posture: 'doctor' | 'brand';
  medium: UsProductMedium;
  // Never send these health details anywhere.
  drinkWarning: DrinkWarningRecord;
}

export function marketOf(code: string | null | undefined): string | null {
  const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (c === 'USA') return 'US';
  if (c === 'NZL') return 'NZ';
  return /^[A-Z]{2,3}$/.test(c) ? c : null;
}

type Cards = ReadonlyMap<string, Suggestion>;

function usCard(cards: Cards, id: string): Suggestion | null {
  const card = cards.get(id);
  if (!card) return null;
  const description = US_SUPPLEMENT_DESCRIPTIONS[id as UsVariantCardId];
  return description ? { ...card, description, references: US_SUPPLEMENT_REFERENCES[id as UsVariantCardId] ?? card.references } : card;
}

function productRow(words: ProductWords, cards: Cards, medium: UsProductMedium): SupplementMenuRow {
  return {
    key: words.key, name: words.name, title: words.name, line: words.line, card: null, dose: false, confirmInCard: false,
    product: {
      product: words.product, image: words.image, safety: [...words.safety], headline: words.headline, subline: words.subline, points: words.points, lines: words.lines,
      link: checked({ label: words.button, url: tagged(words.url, medium) }, medium), linkNote: null,
      inside: words.inside.map(({ cardId, note, ...row }) => ({ ...row, card: cardId ? usCard(cards, cardId) : null, note: note ?? null })),
    },
  };
}

// Show the full warning before allowing the user to add the drink. Never tag its link.
function drinkRow(market: string, medium: UsProductMedium): SupplementMenuRow {
  return {
    key: DRINK.key, name: DRINK.name, title: DRINK.name, line: null, card: null, dose: false, confirmInCard: true,
    product: {
      product: DRINK.product, image: DRINK.image, safety: [...DRINK.safety], headline: null, subline: null, points: [], lines: [...DRINK.lines],
      link: checked({ label: DRINK.button, url: market === 'US' ? DRINK.usUrl : DRINK.url }, medium), linkNote: null, inside: [],
    },
  };
}

function omega3Row(cards: Cards, posture: SupplementListContext['posture'], medium: UsProductMedium): SupplementMenuRow | null {
  const card = cards.get('supplement-omega3');
  if (posture === 'brand') {
    return card ? genericRow(OMEGA3_BRAND.key, { ...card, title: OMEGA3_BRAND.name, description: OMEGA3_BRAND.criteria, references: [] }) : null;
  }
  return {
    key: OMEGA3.key, name: OMEGA3.name, title: OMEGA3.title, line: OMEGA3.line, card: null, dose: false, confirmInCard: false,
    product: {
      product: OMEGA3.product, image: OMEGA3.image, safety: [...OMEGA3.safety], headline: null, subline: null, points: [], lines: [],
      link: medium === 'web' ? checked({ ...OMEGA3.link }, medium) : null, linkNote: medium === 'web' ? OMEGA3.linkNote : null,
      inside: [{ title: 'Omega-3', card: usCard(cards, 'supplement-omega3'), note: null }],
    },
  };
}

// Only show products to known adults in known markets. If the drink warning applies,
// omit the drink without revealing the reason or any health value.
export function productSupplementMenu(suggestions: readonly Suggestion[], { results, market, posture, medium, drinkWarning }: SupplementListContext): SupplementMenu | null {
  const where = marketOf(market);
  if (!where || !medicinesShown(results)) return null;
  const generic = supplementMenu(suggestions);
  const drink = where === 'NZ' || drinkWarningApplies(drinkWarning) ? [] : [drinkRow(where, medium)];
  if (where !== 'US') return drink.length ? { ...generic, rows: [...generic.rows, ...drink] } : null;
  const cards: Cards = new Map(suggestions.map((s) => [s.id, s]));
  const omega3 = omega3Row(cards, posture, medium);
  const group = NOT_IN_CAPSULES.keys.flatMap(([key, id]) => {
    const card = usCard(cards, id);
    // Show fiber's description only; its "Why" names heart outcomes (Dr Brad's rule).
    const shown = card && id === 'fiber' ? { ...card, title: optionName(key, card.title), reason: undefined, guidelines: undefined, references: undefined } : card;
    return shown ? [genericRow(key, shown)] : [];
  });
  return {
    rows: [productRow(POWDER, cards, medium), productRow(CAPSULES, cards, medium), productRow(SLEEP, cards, medium), ...(omega3 ? [omega3] : []), ...drink],
    exclusive: [POWDER.key, CAPSULES.key],
    group: { title: NOT_IN_CAPSULES.title, when: CAPSULES.key, rows: group },
    lines: [US_LIST_OWNERSHIP_LINE],
    fdaLine: medium !== 'web' ? FDA_LINE : null,
  };
}
