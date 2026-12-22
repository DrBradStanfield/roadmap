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
import { supplementNameKey } from './input-form';
import { EGFR_THRESHOLDS } from './units';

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
  /** A tick on the closed row opens the card instead, and a control inside it saves (US-80 AC24: the drink, whose
   *  warning is read first). Unticking still works from the row. */
  confirmInCard: boolean;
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

/** A row as shown: ticked when the person's record holds an active row with its key, or an active typed entry with its
 *  name (US-80 AC25); `savedKey` is that record row's key, which an untick, a dose or "Which one?" saves to. */
export type ShownSupplementRow = SupplementMenuRow & { ticked: boolean; savedName: string | null; savedKey: string | null };

/** The list's own words, the same on both clients. */
export const SUPPLEMENT_LIST_WORDS = {
  /** Over a product's ingredient rows. */
  inside: 'What\'s inside, and why',
  /** A ticked generic row's optional name box and its placeholder. */
  whichOne: 'Which one? (optional)',
  placeholder: 'Brand or product name',
  /** Inside an opened card whose row confirms there (`confirmInCard`). */
  confirm: 'Add to my supplements',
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
  return { key, name: optionName(key, card.title), title: card.title, line, card, dose: true, product: null, confirmInCard: false };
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

/** What a tick on a closed row does (US-80 AC5, AC24): ticking saves, or opens the card when the row confirms there;
 *  unticking stops the record row that ticks it. */
export function tickStep(row: Pick<ShownSupplementRow, 'confirmInCard'>, checked: boolean): 'save' | 'open' | 'stop' {
  if (!checked) return 'stop';
  return row.confirmInCard ? 'open' : 'save';
}

/** The record row that ticks a list row (US-80 AC25): the active row with its key, else, for a generic row, an active
 *  typed entry (`custom_` key) whose name reads as the row's name or title, so a person who typed "Taurine" before the
 *  list existed sees that row ticked and cannot add it twice. A product row matches by key only. */
export function savedKeyFor(row: Pick<SupplementMenuRow, 'key' | 'name' | 'title' | 'product'>, active: ReadonlyMap<string, string>, taken: ReadonlySet<string> = new Set()): string | null {
  if (active.has(row.key)) return row.key;
  if (row.product) return null;
  const names = new Set([row.name, row.title].map(supplementNameKey));
  for (const [key, name] of active) {
    if (key.startsWith('custom_') && !taken.has(key) && names.has(supplementNameKey(name.trim()))) return key;
  }
  return null;
}

/** What the record knows that the drink's warning names (US-80 AC26, AC27): the eGFR the plan's potassium gate reads
 *  (suggestions.ts potassiumSafe, record-plan.ts recordPotassiumCards), and whether a current medicine or an active
 *  supplement is one the warning names (potassium-medicines.ts). */
export interface DrinkWarningRecord { eGFR: number | undefined; potassiumMedicine: boolean }

/** Whether the record shows the person is covered by the drink's warning, so its row is not shown (US-80 AC26, AC27):
 *  a recorded eGFR below 45, the potassium gate's threshold, current or outdated, or a medicine the warning names. */
export function drinkWarningApplies({ eGFR, potassiumMedicine }: DrinkWarningRecord): boolean {
  return potassiumMedicine || (eGFR !== undefined && eGFR < EGFR_THRESHOLDS.mildlyDecreased);
}

/** The menu as the person's record shows it (US-80 AC5 to AC7, AC13, AC25). */
export function shownSupplements(menu: SupplementMenu, records: readonly SupplementRecordRow[]): ShownSupplements {
  const active = new Map(records.filter((r) => r.status === 'active').map((r) => [r.supplementKey, r.supplementName]));
  const taken = new Set<string>();
  const savedKey = (row: SupplementMenuRow) => {
    const key = savedKeyFor(row, active, taken);
    if (key) taken.add(key);
    return key;
  };
  const shown = (row: SupplementMenuRow): ShownSupplementRow => {
    const key = savedKey(row);
    return { ...row, ticked: key !== null, savedName: key ? active.get(key) ?? null : null, savedKey: key };
  };
  // The list's rows first, so a typed entry ticks the first row it names; the group's only once it shows.
  const all = menu.rows.map(shown);
  const ticked = (key: string) => all.some((r) => r.key === key && r.ticked);
  const hidden = menu.exclusive && excludedKey(menu.exclusive, ticked);
  const rows = all.filter((r) => r.key !== hidden);
  const group = menu.group && ticked(menu.group.when) ? { title: menu.group.title, rows: menu.group.rows.map(shown) } : null;
  const listed = new Set([...rows, ...(group?.rows ?? [])].flatMap((r) => (r.savedKey ? [r.savedKey] : [])));
  const others = [...active.keys()].filter((key) => !listed.has(key));
  return { words: SUPPLEMENT_LIST_WORDS, rows, group, others, lines: menu.lines, fdaLine: menu.fdaLine };
}
