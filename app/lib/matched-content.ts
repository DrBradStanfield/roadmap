import fs from 'fs';
import path from 'path';
import { isConditionGuide, isMaster, loadBlogIndex, type BlogIndexEntry } from './blog-index.server';
import { parseFrontmatter, stripFrontmatter } from './frontmatter';
// youtube-context imports this file. Keep both uses inside functions.
import { reducedDrops, reducedMaster } from './youtube-context';

// Keep this file free of Sentry and server imports: tsx tools import it directly.
// Run those tools from the repo root because paths resolve from process.cwd().

// Any single routed entry must fit whole.
export const MAX_BLOG_CHARS = 160_000;
const SEPARATOR = '\n\n---\n\n';

const articleCache = new Map<string, string | null>();
const formsCache = new Map<string, { raw: string; forms: readonly string[] }>();

function contentDir(handle: string): string {
  const type = loadBlogIndex().find(a => a.handle === handle)?.type;
  if (type === 'guideline') return 'docs/guideline';
  return 'docs/blog';
}

// Articles do not change at runtime.
export function loadBlogArticle(handle: string): string | null {
  // Validate the handle to prevent path traversal.
  if (!/^[a-z0-9-]+$/.test(handle)) return null;

  const cached = articleCache.get(handle);
  if (cached !== undefined) return cached;

  try {
    const content = fs.readFileSync(
      path.join(process.cwd(), contentDir(handle), `${handle}.md`), 'utf-8',
    );
    articleCache.set(handle, content);
    return content;
  } catch {
    articleCache.set(handle, null);
    return null;
  }
}

export function contentHeader(entry: BlogIndexEntry | undefined, fm: Record<string, unknown>): string {
  const type = entry?.type ?? 'article';
  const day = entry?.publishedAt?.slice(0, 10);
  const kind = type === 'article' && entry?.youtube ? 'video post' : type;
  const label = entry?.reviewed ? `${kind} — reviewed ${entry.reviewed}` : day ? `${kind} — published ${day}` : kind;
  const links = ['title', 'url', 'commerceUrl', 'youtube'].filter(k => typeof fm[k] === 'string').map(k => `${k}: ${fm[k]}`);
  return [`[${label}]`, ...links].join('\n');
}

export function contentBlock(handle: string, content: string): string {
  const entry = loadBlogIndex().find(a => a.handle === handle);
  return `${contentHeader(entry, parseFrontmatter(content) ?? {})}\n\n${stripFrontmatter(content)}`;
}

// Keep the full entry first, then reduced forms in order of preference.
export function contentForms(handle: string, raw: string): readonly string[] {
  const hit = formsCache.get(handle);
  if (hit?.raw === raw) return hit.forms;
  const entry = loadBlogIndex().find(a => a.handle === handle);
  const forms = [contentBlock(handle, raw)];
  if (entry && isMaster(entry)) {
    const note = `${contentHeader(entry, parseFrontmatter(raw) ?? {})}\n\n[Internal note, do not quote: this page is shortened to fit. For anything not below, say the full page covers it and give its link from the lines above.]\n\n`;
    for (const reduced of [reducedMaster(raw, true), reducedMaster(raw)]) if (reduced) forms.push(note + reduced);
  }
  formsCache.set(handle, { raw, forms });
  return forms;
}

// Leave room for later masters at their smallest. Masters shrink before posts.
// Titles come from the blog index, never model output.
export function loadMatchedContent(handles: string[]): { content: string | null; titles: string[]; skipped: string[]; reduced: string[] } {
  const items = [...new Set(handles)].flatMap(handle => {
    const raw = loadBlogArticle(handle);
    if (!raw) return [];
    const forms = contentForms(handle, raw);
    const entry = loadBlogIndex().find(a => a.handle === handle);
    return [{ handle, raw, entry, forms, master: forms.length > 1, guide: isConditionGuide(entry) }];
  }).sort((a, b) => Number(b.guide) - Number(a.guide));
  const shortest = (forms: readonly string[]) => forms.reduce((a, b) => (b.length < a.length ? b : a));
  const smallest = (forms: readonly string[]) => shortest(forms).length + SEPARATOR.length;
  const parts: string[] = [];
  const titles: string[] = [];
  const skipped: string[] = [];
  const reduced: string[] = [];
  let totalChars = 0;
  for (const [i, { handle, raw, entry, forms, master }] of items.entries()) {
    const room = MAX_BLOG_CHARS - totalChars - (parts.length > 0 ? SEPARATOR.length : 0);
    const later = items.slice(i + 1);
    let reserve = later.filter(it => it.master && smallest(it.forms) <= MAX_BLOG_CHARS).reduce((n, it) => n + smallest(it.forms), 0);
    if (master) for (const it of later) if (!it.master && shortest(forms).length + reserve + smallest(it.forms) <= room) reserve += smallest(it.forms);
    const fits = forms.filter(f => f.length <= room);
    const content = forms.find(f => f.length <= room - reserve) ?? (master && fits.length > 0 ? shortest(fits) : undefined);
    if (content === undefined) {
      skipped.push(handle);
      continue;
    }
    if (content !== forms[0]) {
      reduced.push(handle);
      for (const why of reducedDrops(raw)) console.warn(`Chat reduced master: ${why}, dropped: ${handle}`);
    }
    totalChars += content.length + (parts.length > 0 ? SEPARATOR.length : 0);
    parts.push(content);
    if (entry?.title) titles.push(entry.title);
  }
  return { content: parts.length > 0 ? parts.join(SEPARATOR) : null, titles, skipped, reduced };
}
