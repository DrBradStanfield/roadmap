import type { FormField, FormSection } from './input-form';
import type { Suggestion } from './types';
import { CARD_FIGURES } from './library/figures/cards';

export type PlanSectionKey = 'urgent' | 'attention' | 'info' | 'skin' | 'supplements';

export interface PlanCard {
  category: Suggestion['category'];
  /** The card's badge is the highest priority among its suggestions. */
  priority: Suggestion['priority'];
  suggestions: Suggestion[];
}

export interface PlanSection {
  key: PlanSectionKey;
  title: string;
  cards: PlanCard[];
}

const GROUPED_CATEGORIES: readonly string[] = ['nutrition', 'screening', 'bloodwork', 'medication'];

const CATEGORY_ORDER: readonly string[] = ['nutrition', 'exercise', 'sleep', 'screening', 'bloodwork', 'medication', 'blood_pressure', 'general'];

export const LEADING_IDS = ['measure-waist', 'measure-bp'] as const;
const isLeading = (id: string) => (LEADING_IDS as readonly string[]).includes(id);

function highestPriority(suggestions: Suggestion[]): Suggestion['priority'] {
  if (suggestions.some((s) => s.priority === 'urgent')) return 'urgent';
  return suggestions.some((s) => s.priority === 'attention') ? 'attention' : 'info';
}

export function plainSuggestion(s: Suggestion): boolean {
  return !s.figure && !s.reason && !s.guidelines?.length && !s.references?.length && !s.ingredients?.length && !s.link
    && s.description.trim().length > 0 && s.description.length <= 80 && !/[\r\n]/.test(s.description);
}

function card<S extends Suggestion>(suggestions: S[]): TopicCard<S> {
  return { category: suggestions[0].category, priority: highestPriority(suggestions),
    suggestions: suggestions.map(s => {
      const figure = CARD_FIGURES.get(s.id);
      return figure ? { ...s, figure } : plainSuggestion(s) ? { ...s, plain: true } : s;
    }) };
}

const isSectionedApart = (s: Pick<Suggestion, 'category'>) => s.category === 'supplements' || s.category === 'skin';

function push<K, T>(map: Map<K, T[]>, key: K, item: T): void {
  const list = map.get(key);
  if (list) list.push(item);
  else map.set(key, [item]);
}

function orderedCards(suggestions: Suggestion[]): PlanCard[] {
  const cards: PlanCard[] = LEADING_IDS.flatMap((id) => suggestions.filter((s) => s.id === id).map((s) => card([s])));
  const byCategory = new Map<string, Suggestion[]>();
  for (const s of suggestions) {
    if (!isLeading(s.id)) byCategory.set(s.category, [...(byCategory.get(s.category) ?? []), s]);
  }

  for (const category of CATEGORY_ORDER) {
    const items = byCategory.get(category);
    if (!items) continue;
    if (GROUPED_CATEGORIES.includes(category) && items.length > 1) cards.push(card(items));
    else cards.push(...items.map((s) => card([s])));
  }
  for (const [category, items] of byCategory) {
    if (!CATEGORY_ORDER.includes(category)) cards.push(...items.map((s) => card([s])));
  }
  return cards;
}

export function planSections(suggestions: Suggestion[]): PlanSection[] {
  const sections: PlanSection[] = [
    { key: 'urgent', title: 'Requires Attention', cards: orderedCards(suggestions.filter((s) => s.priority === 'urgent')) },
    { key: 'attention', title: 'Next Steps', cards: orderedCards(suggestions.filter((s) => s.priority === 'attention')) },
    { key: 'info', title: 'Foundation', cards: orderedCards(suggestions.filter((s) => s.priority === 'info' && !isSectionedApart(s))) },
    { key: 'skin', title: 'Skin Health', cards: suggestions.filter((s) => s.category === 'skin').map((s) => card([s])) },
    { key: 'supplements', title: 'Supplements', cards: suggestions.filter((s) => s.category === 'supplements').map((s) => card([s])) },
  ];
  return sections.filter((section) => section.cards.length > 0);
}

export type TopicId = 'weight' | 'sleep' | 'fitness' | 'bloodPressure' | 'cholesterol' | 'screening' | 'skin' | 'bloodTests' | 'supplements' | 'other';

/** One colour of a topic, its band or its tint. */
export interface TopicBand { light: string; dark: string }
/** Behind a topic's cards on My health, on every client. Red means status only, so a red topic's band is neutral. A warm band turns brown in dark mode, so it takes a cool colour there. */
const BANDS = {
  purple: { light: '#F3E8FB', dark: '#150C1B' }, blue: { light: '#E1F1F9', dark: '#07151C' }, peachEmerald: { light: '#FDEADE', dark: '#04190F' }, peachPlum: { light: '#FDEADE', dark: '#190B1D' },
  amberAqua: { light: '#FDF2DA', dark: '#041A1C' }, indigo: { light: '#E9EAFB', dark: '#0E0E1E' }, green: { light: '#E5F5E8', dark: '#08170C' },
  neutral: { light: '#ECEEF2', dark: '#0E0F12' },
} satisfies Record<string, TopicBand>;
/** A topic's symbol: 3:1 or more on its band. */
export const TINTS = {
  purple: { light: '#AF52DE', dark: '#BE88DA' }, cyan: { light: '#0071A4', dark: '#92CDE6' }, orange: { light: '#C93400', dark: '#E6B261' }, orangeEmerald: { light: '#C93400', dark: '#5FCF9E' }, orangePlum: { light: '#C93400', dark: '#D79BE4' },
  red: { light: '#FF3B30', dark: '#E6817B' }, amberAqua: { light: '#B26A00', dark: '#62C6D0' }, indigo: { light: '#5856D6', dark: '#8684CF' },
  green: { light: '#248A3D', dark: '#65BC7B' }, gray: { light: '#6C6C70', dark: '#828284' },
} satisfies Record<string, TopicBand>;
export const DOCUMENTS_BAND: TopicBand = BANDS.neutral;

export const TOPICS: ReadonlyArray<{ topic: TopicId; title: string; shortcut: string; band: TopicBand; tint: TopicBand }> = [
  { topic: 'weight', title: 'Weight & blood sugar', shortcut: 'Weight & blood sugar', band: BANDS.purple, tint: TINTS.purple },
  { topic: 'sleep', title: 'Sleep', shortcut: 'Sleep', band: BANDS.blue, tint: TINTS.cyan },
  { topic: 'fitness', title: 'Fitness', shortcut: 'Fitness', band: BANDS.peachEmerald, tint: TINTS.orangeEmerald },
  { topic: 'bloodPressure', title: 'Blood pressure', shortcut: 'Blood pressure', band: BANDS.neutral, tint: TINTS.red },
  { topic: 'cholesterol', title: 'Cholesterol', shortcut: 'Cholesterol', band: BANDS.amberAqua, tint: TINTS.amberAqua },
  { topic: 'screening', title: 'Screening', shortcut: 'Screening', band: BANDS.indigo, tint: TINTS.indigo },
  { topic: 'skin', title: 'Skin', shortcut: 'Skin', band: BANDS.peachPlum, tint: TINTS.orangePlum },
  { topic: 'bloodTests', title: 'Blood tests', shortcut: 'Blood tests', band: BANDS.neutral, tint: TINTS.red },
  { topic: 'supplements', title: 'Supplements', shortcut: 'Supplements', band: BANDS.green, tint: TINTS.green },
  { topic: 'other', title: 'Other', shortcut: 'Other', band: BANDS.neutral, tint: TINTS.gray },
];

export interface TopicCard<S extends Suggestion = Suggestion> { category: Suggestion['category']; priority: Suggestion['priority']; suggestions: S[] }

export interface TopicSection<S extends Suggestion = Suggestion> {
  topic: TopicId;
  title: string;
  cards: TopicCard<S>[];
}

export interface TopicLayout<S extends Suggestion = Suggestion> {
  sections: TopicSection<S>[];
  /** Medicine rows use question keys and screening rows use group ids.
   *  An urgent suggestion in either row is a card too. */
  medicines: Array<{ key: string; suggestions: S[] }>;
  screenings: Array<{ group: string; suggestions: S[] }>;
}

const LIPID_PREFIXES = ['apob-', 'ldl-', 'non-hdl-', 'lpa-', 'total-chol-', 'hdl-', 'trig-'];

export function topicOf(s: Pick<Suggestion, 'id' | 'category'>): TopicId {
  switch (s.category) {
    case 'nutrition':
      if (s.id === 'low-salt' || s.id === 'high-potassium') return 'bloodPressure';
      return s.id === 'lipid-diet' || s.id === 'trig-nutrition' ? 'cholesterol' : 'weight';
    case 'bloodwork':
      if (s.id.startsWith('hba1c-')) return 'weight';
      return LIPID_PREFIXES.some((p) => s.id.startsWith(p)) ? 'cholesterol' : 'bloodTests';
    case 'medication':
      return s.id.startsWith('weight-') ? 'weight' : s.id.startsWith('med-') ? 'cholesterol' : 'other';
    case 'general': return 'weight';
    case 'exercise': return 'fitness';
    case 'sleep': return 'sleep';
    case 'blood_pressure': return 'bloodPressure';
    case 'screening': return 'screening';
    case 'skin': return 'skin';
    case 'supplements': return 'supplements';
    default: return 'other';
  }
}

/** Best first. The suggestion sits on the first question the form asks in this list. */
export function questionKeys(id: string): string[] {
  const prefix = ['weight-med-', 'weight-', 'med-'].find((p) => id.startsWith(p));
  const key = (prefix ? id.slice(prefix.length) : id).replace(/-/g, '_');
  const drug = key.split('_')[0];
  return [key, `${drug}_escalation`, drug];
}

function screeningGroupOf(s: Pick<Suggestion, 'id' | 'category'>): string | null {
  return s.category === 'screening' && s.id.startsWith('screening-') ? s.id.slice('screening-'.length).split('-')[0] : null;
}

const RANK: Record<Suggestion['priority'], number> = { urgent: 0, attention: 1, info: 2 };
const isResult = (card: TopicCard) => card.suggestions.some((s) => s.category === 'bloodwork' || s.category === 'blood_pressure');

export function topicSections<S extends Suggestion>(
  sections: ReadonlyArray<{ key: PlanSectionKey; cards: ReadonlyArray<{ category: Suggestion['category']; suggestions: S[] }> }>,
  forms: { medications: readonly FormSection[]; screenings: readonly FormSection[] },
  destination: 'health' | 'report' = 'health',
): TopicLayout<S> {
  const fieldKey = (f: FormField) => (f.kind === 'measurement' ? f.metric : f.key);
  const asked = new Set(forms.medications.flatMap((section) => section.groups.flatMap((g) => g.fields.map(fieldKey))));
  const groups = new Set(forms.screenings.flatMap((section) => section.groups.filter((g) => g.fields.length > 0).map((g) => g.id)));
  const cards = new Map<TopicId, TopicCard<S>[]>();
  const medicines = new Map<string, S[]>();
  const screenings = new Map<string, S[]>();
  for (const section of sections) {
    // Keep the skin and supplement sections. Their urgent and attention copies are skipped here.
    const repeated = (s: S) => (section.key === 'urgent' || section.key === 'attention') && isSectionedApart(s);
    for (const { suggestions } of section.cards) {
      const byTopic = new Map<TopicId, S[]>();
      for (const s of suggestions) {
        if (repeated(s) || (destination === 'health' && s.id === 'measure-waist')) continue;
        const key = s.category === 'medication' ? questionKeys(s.id).find((k) => asked.has(k)) : undefined;
        const group = screeningGroupOf(s);
        if (key) push(medicines, key, s);
        else if (group && groups.has(group)) push(screenings, group, s);
        else { push(byTopic, topicOf(s), s); continue; }
        if (s.priority === 'urgent') push(byTopic, topicOf(s), s);
      }
      for (const [topic, inTopic] of byTopic) push(cards, topic, card(inTopic));
    }
  }
  return {
    sections: TOPICS.filter(({ topic }) => cards.has(topic)).map(({ topic, title }) => ({ topic, title, cards: ordered(topic, cards.get(topic)!) })),
    medicines: [...medicines].map(([key, suggestions]) => ({ key, suggestions })),
    screenings: [...screenings].map(([group, suggestions]) => ({ group, suggestions })),
  };
}

function ordered<S extends Suggestion>(topic: TopicId, cards: TopicCard<S>[]): TopicCard<S>[] {
  const sorted = cards.map((card, i) => ({ card, i }))
    .sort((a, b) => RANK[a.card.priority] - RANK[b.card.priority] || Number(isResult(b.card)) - Number(isResult(a.card)) || a.i - b.i)
    .map(({ card }) => card);
  if (topic !== 'weight') return sorted;
  const isFibre = (s: Suggestion) => s.id === 'fiber';
  const isProtein = (s: Suggestion) => s.id === 'protein-target';
  return after(sorted.map((card) => ({ ...card, suggestions: after(card.suggestions, isFibre, isProtein) })),
    (card) => card.suggestions.length === 1 && isFibre(card.suggestions[0]), (card) => card.suggestions.some(isProtein));
}

function after<T>(list: T[], moved: (item: T) => boolean, anchor: (item: T) => boolean): T[] {
  const item = list.find(moved);
  const rest = list.filter((x) => x !== item);
  const at = rest.findIndex(anchor);
  if (item === undefined || at < 0) return list;
  rest.splice(at + 1, 0, item);
  return rest;
}
