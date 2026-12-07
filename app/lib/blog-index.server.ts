import { readFileSync } from 'fs';
import path from 'path';
import { ISO_DATE } from '../../packages/health-core/src/measurement-history';

export interface BlogIndexEntry {
  title: string;
  handle: string;
  url: string;
  /** microvitamin.com (commerce) SEO post URL, when a commerce version exists.
   *  `url` stays the drstanfield.com (education) URL. The chatbot cites
   *  `commerceUrl` on the brand surface and `url` on the doctor surface
   *  (see chat-posture-brand.md / chat-posture-doctor.md). */
  commerceUrl?: string;
  tags: string[];
  keywords?: string[];
  publishedAt: string;
  youtube?: string;
  summary?: string;
  type?: 'reference' | 'article' | 'guideline';
  /** Master handles this post is about (US-50 AC2). */
  topics?: string[];
  /** Set only on a single-subject post: the router drops it once its masters are up to date (US-50 AC3). */
  router?: 'hidden';
  /** A master's or condition guide's review date, YYYY-MM-DD (US-50 AC1, US-70 AC1). */
  reviewed?: string;
  /** A condition guide (US-70): a guideline the loader puts first. */
  kind?: 'condition';
}

/** A topic master (US-50 AC1): a reference with a review date. */
export const isMaster = (entry: BlogIndexEntry) => entry.type === 'reference' && ISO_DATE.test(entry.reviewed ?? '');

/** A condition guide (US-70 AC1): a guideline marked `kind: condition`. */
export const isConditionGuide = (entry: BlogIndexEntry | undefined) => entry?.type === 'guideline' && entry.kind === 'condition';

export const BLOG_INDEX_FILE = 'docs/blog/index.json';

/**
 * Read and parse `<root>/docs/blog/index.json`, uncached. Returns `[]` if the
 * file is missing or malformed (warning logged). The chat docs read it through
 * loadBlogIndex (chat-system-prompt.server.ts), tests from their own root.
 */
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

/**
 * The working directory's index, cached for the lifetime of the process — the
 * file is rebuilt at deploy time, and process restarts pick up new entries.
 */
export function loadBlogIndex(): BlogIndexEntry[] {
  return (cached ??= readBlogIndex(process.cwd()));
}

/**
 * Find the blog post written for a given YouTube video ID. Matches against
 * the entry's `youtube` URL field (which the /blog-post skill sets to either
 * `https://www.youtube.com/watch?v=<id>` or `https://youtu.be/<id>`).
 * Returns null if no entry has that video ID.
 */
export function findBlogByVideoId(videoId: string): BlogIndexEntry | null {
  if (!videoId) return null;
  for (const entry of loadBlogIndex()) {
    if (entry.youtube?.includes(videoId)) return entry;
  }
  return null;
}
