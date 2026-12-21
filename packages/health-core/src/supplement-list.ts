/**
 * US-80: the Supplements topic's suggested list, one table both clients draw. A row is a supplement card the
 * person can tick: a tick saves an active supplement row keyed by the row's key, through the existing save path.
 *
 * Two steps. `supplementMenu` (here, product-free, so the engine may import it) and the US overlay's
 * `productSupplementMenu` (us-products.ts) say which rows the list may hold. `shownSupplements` then reads the
 * person's own supplement rows: which rows are ticked, which product hides the other, whether the
 * "Not in the capsules" group shows, and which of their supplements are not in the list. Both are pure.
 */
import { SUPPLEMENT_OPTIONS, type Suggestion, type SuggestionReference } from './types';
import { firstSentence } from './card-wording-general';

/** One evidence point on a product card: its sentence and the studies it cites. */
export interface SupplementPoint { text: string; sources: SuggestionReference[] }

/** One "What's inside, and why" row: its words, the card it opens (none for a label only), and a line under that card. */
export interface SupplementInsideRow { title: string; card: Suggestion | null; note: string | null }

/** A product row's card (US-80 AC8). Built only by the US overlay; never in the engine's plan. */
export interface SupplementProductCard {
  /** The product word the usage events carry (us-products.ts UsProduct). */
  product: string;
  /** The photo's file name (us-product-cards.ts), drawn at the top of the opened card; none for a product without one. */
  image: string | null;
  /** The safety sentences its ingredients' explainers carry, verbatim, drawn first in the opened card (owner 2026-12-21). */
  safety: string[];
  headline: string | null;
  subline: string | null;
  points: SupplementPoint[];
  /** Lines drawn under the points, in order. */
  lines: string[];
  link: { label: string; url: string } | null;
  /** The line under the link (the Amazon commission line), web only. */
  linkNote: string | null;
  inside: SupplementInsideRow[];
}

export interface SupplementMenuRow {
  /** The key a tick saves (FileSupplement.supplementKey). */
  key: string;
  /** The name a tick saves. */
  name: string;
  title: string;
  /** One line under the closed title. */
  line: string | null;
  /** What the row opens, when it is not a product. */
  card: Suggestion | null;
  /** A ticked row offers today's dose box and "Which one?" (generic rows); a product row saves no dose. */
  dose: boolean;
  product: SupplementProductCard | null;
}

export interface SupplementMenu {
  rows: SupplementMenuRow[];
  /** Two rows that hide each other when one of them is ticked (US-80 AC6). */
  exclusive: readonly [string, string] | null;
  /** Rows shown only while the `when` row is ticked (US-80 AC7). */
  group: { title: string; when: string; rows: SupplementMenuRow[] } | null;
  /** Lines under the list (the ownership line). */
  lines: string[];
  /** The iPhone's FDA line for its disclaimer (owner's ruling G1): US adults on the iPhone only. */
  fdaLine: string | null;
}

/** A row as shown: ticked when the person's record holds an active row with its key, and the name that row holds. */
export type ShownSupplementRow = SupplementMenuRow & { ticked: boolean; savedName: string | null };

/** The list's own words, the same on both clients. */
export const SUPPLEMENT_LIST_WORDS = {
  /** Over a product's ingredient rows. */
  inside: 'What\'s inside, and why',
  /** A ticked generic row's optional name box and its placeholder. */
  whichOne: 'Which one? (optional)',
  placeholder: 'Brand or product name',
} as const;

/** The list ready to draw (`myData.supplements.list` on the iPhone). */
export interface ShownSupplements {
  words: typeof SUPPLEMENT_LIST_WORDS;
  rows: ShownSupplementRow[];
  group: { title: string; rows: ShownSupplementRow[] } | null;
  /** The person's other active supplements, by key, drawn in the same list as today's rows (US-80 AC13). */
  others: string[];
  lines: string[];
  fdaLine: string | null;
}

/** A person's supplement row, as the record and the web's list both hold it. */
export interface SupplementRecordRow { supplementKey: string; supplementName: string; status?: string }

/** The generic rows, in the plan's card order (US-80 D): each a card id and the key its tick saves. */
export const SUGGESTED_SUPPLEMENTS: readonly { key: string; cardId: string }[] = [
  { key: 'microvitamin', cardId: 'supplement-micronutrient-base' },
  { key: 'vitamin_d3_k2', cardId: 'supplement-vitamin-d3-k2' },
  { key: 'creatine', cardId: 'supplement-creatine' },
  { key: 'collagen', cardId: 'supplement-collagen' },
  { key: 'hyaluronic_acid', cardId: 'supplement-hyaluronic-acid' },
  { key: 'lutein_zeaxanthin', cardId: 'supplement-lutein-zeaxanthin' },
  { key: 'lycopene', cardId: 'supplement-lycopene' },
  { key: 'tmg', cardId: 'supplement-tmg' },
  { key: 'taurine', cardId: 'supplement-taurine' },
  { key: 'omega3', cardId: 'supplement-omega3' },
  { key: 'melatonin', cardId: 'supplement-sleep' },
  { key: 'glycine', cardId: 'supplement-glycine' },
  { key: 'magnesium', cardId: 'supplement-magnesium' },
];

/** Lines that are not the card's first sentence: the multivitamin's first sentence runs to 30 words, creatine's
 *  keeps its first clause. */
const LINES: Readonly<Record<string, string>> = {
  'supplement-micronutrient-base': 'Vitamins and minerals in one daily supplement.',
  'supplement-creatine': 'One of the most-studied supplements.',
};

/** The name a tick on `key` saves: the add search's own name for it, else the row's title. */
export const optionName = (key: string, title: string): string => SUPPLEMENT_OPTIONS.find((o) => o.key === key)?.name ?? title;

/** A generic row for `card`: ticks save `key` with a dose box; it opens the card itself. */
export function genericRow(key: string, card: Suggestion, line: string | null = LINES[card.id] ?? firstSentence(card.description)): SupplementMenuRow {
  return { key, name: optionName(key, card.title), title: card.title, line, card, dose: true, product: null };
}

/** The plan's supplement cards as the generic list (everyone without a product list): a row for each card the
 *  plan holds, in its order. A known minor's plan holds none, so the list is empty. */
export function supplementMenu(suggestions: readonly Suggestion[]): SupplementMenu {
  const byId = new Map(suggestions.map((s) => [s.id, s]));
  const rows = SUGGESTED_SUPPLEMENTS.flatMap(({ key, cardId }) => {
    const card = byId.get(cardId);
    return card ? [genericRow(key, card)] : [];
  });
  return { rows, exclusive: null, group: null, lines: [], fdaLine: null };
}

/** Of two rows that exclude each other, the one hidden: the other's, while exactly one is ticked (US-80 AC6).
 *  Both ticked (two devices, or an older record) shows both, so either can be unticked; neither is ever stopped. */
export function excludedKey(pair: readonly [string, string], ticked: (key: string) => boolean): string | null {
  const [a, b] = pair;
  if (ticked(a) && !ticked(b)) return b;
  if (ticked(b) && !ticked(a)) return a;
  return null;
}

/** The menu as the person's record shows it (US-80 AC5 to AC7, AC13). */
export function shownSupplements(menu: SupplementMenu, records: readonly SupplementRecordRow[]): ShownSupplements {
  const active = new Map(records.filter((r) => r.status === 'active').map((r) => [r.supplementKey, r.supplementName]));
  const ticked = (key: string) => active.has(key);
  const shown = (row: SupplementMenuRow): ShownSupplementRow => ({ ...row, ticked: ticked(row.key), savedName: active.get(row.key) ?? null });
  const hidden = menu.exclusive && excludedKey(menu.exclusive, ticked);
  const rows = menu.rows.filter((r) => r.key !== hidden).map(shown);
  const group = menu.group && ticked(menu.group.when) ? { title: menu.group.title, rows: menu.group.rows.map(shown) } : null;
  const listed = new Set([...rows, ...(group?.rows ?? [])].map((r) => r.key));
  const others = [...active.keys()].filter((key) => !listed.has(key));
  return { words: SUPPLEMENT_LIST_WORDS, rows, group, others, lines: menu.lines, fdaLine: menu.fdaLine };
}
