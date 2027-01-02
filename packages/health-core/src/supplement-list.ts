import { SUPPLEMENT_OPTIONS, type Suggestion, type SuggestionReference } from './types';
import { firstSentence } from './card-wording-general';
import { newestSupplement, supplementNameKey } from './input-form';
import type { Comparator } from './lab-limits';
import { EGFR_THRESHOLDS } from './units';

export interface SupplementPoint { text: string; sources: SuggestionReference[] }

export interface SupplementInsideRow { title: string; card: Suggestion | null; note: string | null; sources?: SuggestionReference[] }

// Only the US overlay builds product cards. Keep them out of the engine's plan.
export interface SupplementProductCard {
  /** Product key carried in usage events. */
  product: string;
  image: string | null;
  /** Show the ingredient explainers' safety sentences verbatim, first in the opened card. */
  safety: string[];
  headline: string | null;
  subline: string | null;
  points: SupplementPoint[];
  lines: string[];
  link: { label: string; url: string } | null;
  /** Amazon commission line, web only. */
  linkNote: string | null;
  inside: SupplementInsideRow[];
}

export interface SupplementMenuRow {
  /** A tick saves this supplementKey and name. */
  key: string;
  name: string;
  title: string;
  line: string | null;
  card: Suggestion | null;
  /** When true, offer the dose box and "Which one?" on ticked rows. Product rows save no dose. */
  dose: boolean;
  product: SupplementProductCard | null;
  /** Show the warning before saving from inside the card. Unticking still works from the row. */
  confirmInCard: boolean;
}

export interface SupplementMenu {
  rows: SupplementMenuRow[];
  /** Hide the other row only while exactly one is ticked. Never stop either. */
  exclusive: readonly [string, string] | null;
  group: { title: string; when: string; rows: SupplementMenuRow[] } | null;
  lines: string[];
  /** Disclaimer for US adults on the iPhone only. */
  fdaLine: string | null;
}

/** Untick and edit the matched record row using `savedKey`, which may be a `custom_` key.
 *  `stoppedKey` is the stopped record row a tick brings back. */
export type ShownSupplementRow = SupplementMenuRow & { ticked: boolean; savedName: string | null; savedKey: string | null; stoppedKey?: string };

export const SUPPLEMENT_LIST_WORDS = {
  inside: 'What\'s inside, and why',
  whichOne: 'Which one? (optional)',
  placeholder: 'Brand or product name',
  confirm: 'Add to my supplements',
} as const;

export interface ShownSupplements {
  words: typeof SUPPLEMENT_LIST_WORDS;
  rows: ShownSupplementRow[];
  group: { title: string; rows: ShownSupplementRow[] } | null;
  others: string[];
  lines: string[];
  fdaLine: string | null;
}

export interface SupplementRecordRow { supplementKey: string; supplementName: string; status?: string; updatedAt?: string }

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

const LINES: Readonly<Record<string, string>> = {
  'supplement-micronutrient-base': 'Vitamins and minerals in one daily supplement.',
  'supplement-creatine': 'One of the most-studied supplements.',
};

export const optionName = (key: string, title: string): string => SUPPLEMENT_OPTIONS.find((o) => o.key === key)?.name ?? title;

export function genericRow(key: string, card: Suggestion, line: string | null = LINES[card.id] ?? firstSentence(card.description)): SupplementMenuRow {
  return { key, name: optionName(key, card.title), title: card.title, line, card, dose: true, product: null, confirmInCard: false };
}

export function supplementMenu(suggestions: readonly Suggestion[]): SupplementMenu {
  const byId = new Map(suggestions.map((s) => [s.id, s]));
  const rows = SUGGESTED_SUPPLEMENTS.flatMap(({ key, cardId }) => {
    const card = byId.get(cardId);
    return card ? [genericRow(key, card)] : [];
  });
  return { rows, exclusive: null, group: null, lines: [], fdaLine: null };
}

export function excludedKey(pair: readonly [string, string], ticked: (key: string) => boolean): string | null {
  const [a, b] = pair;
  if (ticked(a) && !ticked(b)) return b;
  if (ticked(b) && !ticked(a)) return a;
  return null;
}

export function tickStep(row: Pick<ShownSupplementRow, 'confirmInCard'>, checked: boolean): 'save' | 'open' | 'stop' {
  if (!checked) return 'stop';
  return row.confirmInCard ? 'open' : 'save';
}

export function savedKeyFor(row: Pick<SupplementMenuRow, 'key' | 'name' | 'title' | 'product'>, active: ReadonlyMap<string, string>, taken: ReadonlySet<string> = new Set()): string | null {
  if (active.has(row.key)) return row.key;
  const names = typedNames(row);
  for (const [key, name] of active) if (!taken.has(key) && names(key, name)) return key;
  return null;
}

/** Whether an entry added by typing its name names this row. A product row takes only its own key. */
function typedNames(row: Pick<SupplementMenuRow, 'name' | 'title' | 'product'>): (key: string, name: string) => boolean {
  const names = new Set([row.name, row.title].map(supplementNameKey));
  return (key, name) => !row.product && key.startsWith('custom_') && names.has(supplementNameKey(name.trim()));
}

/** The entry the row last stood for. On one instant the row's own key, then the lowest, so every device picks the same. */
function stoppedKeyFor(row: SupplementMenuRow, records: readonly SupplementRecordRow[]): string | undefined {
  const names = typedNames(row);
  const own = (r: SupplementRecordRow) => Number(r.supplementKey !== row.key);
  const stopped = records.filter((r) => r.status === 'stopped' && typeof r.supplementName === 'string' && (r.supplementKey === row.key || names(r.supplementKey, r.supplementName)))
    .sort((a, b) => own(a) - own(b) || (a.supplementKey < b.supplementKey ? -1 : 1));
  return newestSupplement(stopped)?.supplementKey;
}

export interface SupplementSaved { key: string; name: string; dose: number | null; unit: string | null }

/** What a tick saves. A stopped row comes back as it was, and a new one takes the usual dose where its row offers one. */
export function tickSave(row: Pick<ShownSupplementRow, 'key' | 'name' | 'dose' | 'stoppedKey'>, { stopped, choices }: { stopped: readonly SupplementSaved[]; choices: readonly SupplementSaved[] }): SupplementSaved {
  const before = stopped.find((s) => s.key === row.stoppedKey);
  if (before) return { key: before.key, name: before.name, dose: before.dose, unit: before.unit };
  const { dose = null, unit = null } = (row.dose ? choices.find((s) => s.key === row.key) : undefined) ?? {};
  return { key: row.key, name: row.name, dose, unit };
}

/** Use the potassium gate's eGFR.
 *  potassiumMedicine includes current medicines and active supplements named in the warning. */
export interface DrinkWarningRecord {
  eGFR: number | undefined;
  egfrComparator?: Comparator | undefined;
  potassiumMedicine: boolean;
  highPotassium?: boolean;
}

// Hide the drink below the potassium gate’s eGFR threshold of 45, even if outdated.
export function drinkWarningApplies({ eGFR, egfrComparator, potassiumMedicine, highPotassium }: DrinkWarningRecord): boolean {
  // Even an upper bound above the cutoff can include a value below it.
  return potassiumMedicine || !!highPotassium || !!egfrComparator?.startsWith('<')
    || (eGFR !== undefined && eGFR < EGFR_THRESHOLDS.mildlyDecreased);
}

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
    const stoppedKey = key ? undefined : stoppedKeyFor(row, records);
    return { ...row, ticked: key !== null, savedName: key ? active.get(key) ?? null : null, savedKey: key, ...(stoppedKey && { stoppedKey }) };
  };
  // A typed entry ticks the first row it names. Group rows count only once shown.
  const all = menu.rows.map(shown);
  const ticked = (key: string) => all.some((r) => r.key === key && r.ticked);
  const hidden = menu.exclusive && excludedKey(menu.exclusive, ticked);
  const rows = all.filter((r) => r.key !== hidden);
  const group = menu.group && ticked(menu.group.when) ? { title: menu.group.title, rows: menu.group.rows.map(shown) } : null;
  const listed = new Set([...rows, ...(group?.rows ?? [])].flatMap((r) => (r.savedKey ? [r.savedKey] : [])));
  const others = [...active.keys()].filter((key) => !listed.has(key));
  return { words: SUPPLEMENT_LIST_WORDS, rows, group, others, lines: menu.lines, fdaLine: menu.fdaLine };
}
