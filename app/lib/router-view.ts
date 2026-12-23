// Keep Sentry-free so tools/test-chatbot-matching.ts can import this under tsx.
import { isMaster, type BlogIndexEntry } from './blog-index.server';

// Keep a newer video visible until every topic master catches up.
export function routerView(index: BlogIndexEntry[], hide = process.env.TOPIC_MASTER_HIDE !== 'off'): BlogIndexEntry[] {
  if (!hide) return index;
  const byHandle = new Map(index.map(e => [e.handle, e]));
  return index.filter(e => !(e.router === 'hidden' && (e.type ?? 'article') === 'article' && covered(e, byHandle)));
}

function covered(post: BlogIndexEntry, byHandle: Map<string, BlogIndexEntry>): boolean {
  const day = post.publishedAt?.slice(0, 10);
  return !!day && !!post.topics?.length && post.topics.every(t => {
    const master = byHandle.get(t);
    return !!master && isMaster(master) && master.reviewed! >= day;
  });
}

const slugsOf = (e: BlogIndexEntry) => [e.handle, e.commerceUrl?.split(/[?#]/)[0].split('/').pop()];

const isArticle = (e: BlogIndexEntry) => (e.type ?? 'article') === 'article';

// Pass the whole message, never the router's 2,000-character cut.
export function namedArticles(index: BlogIndexEntry[], message: string): Set<string> {
  const text = message.toLowerCase();
  const said = new Map<string, number>();
  for (const m of text.matchAll(/\/blogs\/[^/\s]+\/([a-z0-9-]+)/g)) if (!said.has(m[1])) said.set(m[1], m.index!);
  for (const m of text.matchAll(/(?<![a-z0-9])[a-z0-9]+(?:-[a-z0-9]+){3,}/g)) if (!said.has(m[0])) said.set(m[0], m.index!);
  const at = (e: BlogIndexEntry) => Math.min(...slugsOf(e).map(s => (s && said.has(s) ? said.get(s)! : Infinity)));
  return new Set(index.filter(e => isArticle(e) && at(e) < Infinity).sort((a, b) => at(a) - at(b)).map(e => e.handle));
}

const GENERIC_TAIL = /\s+(supplements|boosters|powders|powder|fish oil|oil|peptides|extract)$/;

const topicNames = (e: BlogIndexEntry) => {
  const names = new Set<string>();
  for (const part of e.title.split(':')[0].split(/[(),/]|\s+and\s+/).map(p => p.trim()).filter(Boolean)) {
    let name = part.toLowerCase();
    names.add(name);
    for (let tail; (tail = GENERIC_TAIL.exec(name)); name = name.slice(0, tail.index)) if (tail[1] === 'fish oil') names.add('fish oil');
    names.add(name);
    const word = part.split(/\s+/)[0];
    if (/[\d-]/.test(word) || (word.length > 1 && word === word.toUpperCase() && /[A-Z]/.test(word))) names.add(word.toLowerCase());
  }
  return [...names].map(n => new RegExp(`(?<![a-z0-9])${n.replace(/s$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?(?![a-z0-9])`));
};

// `value` is untrusted. Only compare it with index slugs. Never store it.
export function openArticle(index: BlogIndexEntry[], value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  return index.find(e => isArticle(e) && slugsOf(e).includes(value))?.handle;
}

// Call only on a turn the router ran. `keep` protects the video's own post when picked.
export function preferMasters(picks: string[], index: BlogIndexEntry[], message: string, opts: { open?: string; keep?: string[] } = {}): { handles: string[]; replaced: string[] } {
  const { open, keep = [] } = opts;
  const byHandle = new Map(index.map(e => [e.handle, e]));
  const text = message.toLowerCase();
  const named = namedArticles(index, message);
  const mentionedAt = (m: string) => Math.min(Infinity, ...topicNames(byHandle.get(m)!).map(re => text.search(re)).filter(i => i >= 0));
  const mastersOf = (h: string) => {
    const entry = byHandle.get(h);
    const masters = entry && isArticle(entry) ? (entry.topics ?? []).filter(t => { const m = byHandle.get(t); return !!m && isMaster(m); }) : [];
    return masters.map((m, i) => ({ m, i, at: mentionedAt(m) })).sort((a, b) => a.at - b.at || a.i - b.i).map(x => x.m);
  };
  // Sort keys use slot × 100 plus place in the slot.
  const chosen = new Map<string, number>();
  const LAST = 1e6;
  const take = (h: string, key: number) => { if (!chosen.has(h) && chosen.size < 3) chosen.set(h, key); };
  const rest: [string, number][] = [];
  const replaced: string[] = [];
  const unique = [...new Set(picks)];
  const toReplace: [string[], number][] = [];
  const staying: [string, number][] = [];
  unique.forEach((pick, slot) => {
    const masters = mastersOf(pick);
    const entry = byHandle.get(pick);
    const isNamed = named.has(pick) || pick === open || keep.includes(pick);
    if (!isNamed && !!entry && isArticle(entry) && covered(entry, byHandle)) { replaced.push(pick); toReplace.push([masters, slot]); return; }
    take(pick, slot * 100);
    if (isNamed) staying.push([pick, slot * 100]);
  });
  for (const [masters, slot] of toReplace) {
    const first = masters.find(m => !chosen.has(m));
    if (first) take(first, slot * 100);
    masters.forEach((m, j) => rest.push([m, slot * 100 + 1 + j]));
  }
  const forced: string[] = [];
  const openFits = !!open && (unique.length === 0 || mastersOf(open).some(m => chosen.has(m)));
  for (const post of [...(open && openFits ? [open] : []), ...[...named].filter(h => !keep.includes(h))]) {
    if (unique.includes(post) || chosen.has(post) || chosen.size >= 3) continue;
    chosen.set(post, LAST);
    forced.push(post);
    staying.push([post, LAST]);
  }
  for (const [post, key] of staying) mastersOf(post).forEach((m, j) => take(m, key === LAST ? LAST + chosen.size : key + 1 + j));
  for (const [m, key] of rest.sort((a, b) => a[1] - b[1])) take(m, key);
  const handles = [...chosen].filter(([h]) => !forced.includes(h)).sort((a, b) => a[1] - b[1]).map(([h]) => h);
  for (const post of forced) {
    const anchor = mastersOf(post).map(m => handles.indexOf(m)).find(i => i >= 0);
    handles.splice(anchor === undefined ? handles.length : anchor + 1, 0, post);
  }
  return { handles, replaced };
}

export const ROUTER_SUMMARY_MAX_CHARS = 150;

function capSummary(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  for (const sep of ['. ', '; ', ', ', ' ']) {
    const p = cut.lastIndexOf(sep);
    if (p > max * 0.6) return cut.slice(0, p).replace(/[ ,;.]+$/, '');
  }
  return cut.trimEnd();
}

const TYPE_ORDER: Record<string, number> = { guideline: 0, reference: 1, article: 2 };
const typeRank = (e: BlogIndexEntry) => TYPE_ORDER[e.type ?? 'article'] ?? 2;

// Changing the sort order breaks Anthropic cache hits.
export function routerIndexBlock(view: BlogIndexEntry[], summaryCap = ROUTER_SUMMARY_MAX_CHARS): string {
  return [...view]
    .sort((a, b) => typeRank(a) - typeRank(b) || a.handle.localeCompare(b.handle))
    .map(e => `[${e.type ?? 'article'}] ${e.handle}: ${capSummary(e.summary ?? e.title ?? '', summaryCap)}`)
    .join('\n');
}
