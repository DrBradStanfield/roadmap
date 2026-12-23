import ABBREVIATIONS from './search-knowledge-abbreviations.json';

export const DEFAULT_K = 3;
export const MAX_K = 8;

const STOPWORDS = new Set((
  'a about am an and any are as at be been being but by can could did do does for from get got had has have how i ' +
  "i'm if im in into is it its just me my of on or our should so than that the their them then there these they " +
  'this those to too was we were what when where which who why will with would you your'
).split(' '));

const UNITS = new Set('mmol mmhg mm hg mg mcg iu ml dl kg cm mol nmol pmol umol'.split(' '));

function stem(word: string): string {
  let w = word.replace(/ae|oe/g, 'e');
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed') && !w.endsWith('eed')) w = w.slice(0, -2);
  return w;
}

// Keys are lower-case words before stemming.
const abbreviations: Record<string, string> = ABBREVIATIONS;

export function tokenize(text: string): string[] {
  return (text.toLowerCase().replace(/\b(vitamin|hepatitis)\s+([a-z])\b/g, '$1 $1$2').match(/[a-z0-9']+/g) ?? [])
    .map((t) => t.replace(/^'+|'+$/g, '').replace(/^\d+(?=[a-z]+$)/, ''))
    .filter((t) => t.length > 1 && !/^\d+$/.test(t) && !STOPWORDS.has(t) && !UNITS.has(t))
    .map(stem);
}

export interface Entry {
  handle: string;
  title: string;
  summary?: string;
  keywords?: string[];
  type?: 'reference' | 'article' | 'guideline';
}

/** Weight per occurrence in each field. Missing fields are not read. */
export type Weights = Partial<Record<'summary' | 'keywords' | 'title' | 'handle', number>>;

export const VARIANTS = {
  summary: { summary: 1 },
  'summary+keywords': { summary: 1, keywords: 1 },
  'summary+keywords+title+handle': { summary: 1, keywords: 1, title: 1, handle: 1 },
} satisfies Record<string, Weights>;
export const BEST: Weights = VARIANTS['summary+keywords+title+handle'];

export interface Hit {
  handle: string;
  type: string;
  title: string;
  summary: string;
  score: number;
}

interface Doc {
  entry: Entry;
  tf: Map<string, number>;
  length: number;
}

export interface Index {
  docs: Doc[];
  df: Map<string, number>;
  avgLength: number;
}

function fieldText(entry: Entry, field: keyof Weights): string {
  if (field === 'keywords') return (entry.keywords ?? []).join(' ');
  if (field === 'handle') return entry.handle.replace(/-/g, ' ');
  return entry[field] ?? '';
}

export function buildIndex(entries: Entry[], weights: Weights = BEST): Index {
  const df = new Map<string, number>();
  const docs = entries.map((entry) => {
    const tf = new Map<string, number>();
    let length = 0;
    for (const [field, weight] of Object.entries(weights) as [keyof Weights, number][]) {
      for (const token of tokenize(fieldText(entry, field))) {
        tf.set(token, (tf.get(token) ?? 0) + weight);
        length += weight;
      }
    }
    for (const token of tf.keys()) df.set(token, (df.get(token) ?? 0) + 1);
    return { entry, tf, length };
  });
  const avgLength = docs.reduce((sum, d) => sum + d.length, 0) / Math.max(docs.length, 1);
  return { docs, df, avgLength };
}

function queryTerms(query: string): string[] {
  const words = query.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  return [...new Set(tokenize(words.map((w) => Object.hasOwn(abbreviations, w) ? `${w} ${abbreviations[w]}` : w).join(' ')))];
}

const K1 = 1.2;
const B = 0.75;

export function search(index: Index, query: string, k = DEFAULT_K, max = MAX_K): Hit[] {
  const terms = queryTerms(query);
  const n = index.docs.length;
  const scored: { doc: Doc; score: number }[] = [];
  for (const doc of index.docs) {
    let score = 0;
    for (const term of terms) {
      const tf = doc.tf.get(term);
      if (!tf) continue;
      const df = index.df.get(term) ?? 0;
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      score += idf * (tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * doc.length) / index.avgLength));
    }
    if (score > 0) scored.push({ doc, score });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(Math.max(k, 1), max))
    .map(({ doc: { entry }, score }) => ({
      handle: entry.handle,
      type: entry.type ?? 'article',
      title: entry.title,
      summary: entry.summary ?? '',
      score: Math.round(score * 100) / 100,
    }));
}

export function bestSection(text: string, query: string, maxChars: number): string {
  const terms = queryTerms(query);
  let best = text;
  let bestScore = 0;
  for (const section of text.split(/\n(?=#{1,6} )/)) {
    const tokens = new Set(tokenize(section));
    const score = terms.filter((t) => tokens.has(t)).length;
    if (score > bestScore) [best, bestScore] = [section, score];
  }
  return best.trim().slice(0, maxChars);
}
