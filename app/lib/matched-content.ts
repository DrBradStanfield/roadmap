import { contentHeader, loadBlogArticle } from './blog-article';
import { isConditionGuide, isMaster, loadBlogIndex } from './blog-index.server';
import { parseFrontmatter, stripFrontmatter } from './frontmatter';
import { reducedDrops, reducedMaster } from './youtube-context';
export { contentHeader, loadBlogArticle } from './blog-article';

// Keep this file free of Sentry and server imports: tsx tools import it directly.

// Any single routed entry must fit whole.
export const MAX_BLOG_CHARS = 160_000;
const SEPARATOR = '\n\n---\n\n';

const formsCache = new Map<string, { raw: string; forms: readonly string[] }>();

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
