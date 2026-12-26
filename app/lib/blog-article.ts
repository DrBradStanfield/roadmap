import fs from 'fs';
import path from 'path';
import { loadBlogIndex, type BlogIndexEntry } from './blog-index.server';

// Keep this file free of Sentry and server imports: tsx tools import it directly.
// Run those tools from the repo root because paths resolve from process.cwd().

const articleCache = new Map<string, string | null>();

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
