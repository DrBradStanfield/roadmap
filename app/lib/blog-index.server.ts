import { readFileSync } from 'fs';
import path from 'path';
import { ISO_DATE } from '../../packages/health-core/src/measurement-history';

export interface BlogIndexEntry {
  title: string;
  handle: string;
  url: string;
  /** `commerceUrl` is the microvitamin.com post. `url` stays the drstanfield.com post. */
  commerceUrl?: string;
  tags: string[];
  keywords?: string[];
  publishedAt: string;
  youtube?: string;
  summary?: string;
  type?: 'reference' | 'article' | 'guideline';
  /** Master handles this post is about. */
  topics?: string[];
  /** Only for a single-subject post. The router drops it once its masters are up to date. */
  router?: 'hidden';
  /** A master's or condition guide's review date, YYYY-MM-DD. */
  reviewed?: string;
  kind?: 'condition';
}

export const isMaster = (entry: BlogIndexEntry) => entry.type === 'reference' && ISO_DATE.test(entry.reviewed ?? '');

export const isConditionGuide = (entry: BlogIndexEntry | undefined) => entry?.type === 'guideline' && entry.kind === 'condition';

export const BLOG_INDEX_FILE = 'docs/blog/index.json';

export function readBlogIndex(root: string): BlogIndexEntry[] {
  const file = path.join(root, BLOG_INDEX_FILE);
  try {
    return JSON.parse(readFileSync(file, 'utf-8')) as BlogIndexEntry[];
  } catch {
    console.warn(`docs/blog/index.json not found at ${file} — features depending on blog data will be empty`);
    return [];
  }
}

let cached: BlogIndexEntry[] | null = null;

export function loadBlogIndex(): BlogIndexEntry[] {
  return (cached ??= readBlogIndex(process.cwd()));
}

export function findBlogByVideoId(videoId: string): BlogIndexEntry | null {
  if (!videoId) return null;
  for (const entry of loadBlogIndex()) {
    if (entry.youtube?.includes(videoId)) return entry;
  }
  return null;
}
