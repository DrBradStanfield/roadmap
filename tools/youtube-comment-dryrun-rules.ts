import type { BlogIndexEntry } from '../app/lib/blog-index.server';
import type { Classification } from '../packages/health-core/src/models';

export function extractVideoId(input: string): string {
  const patterns = [
    /[?&]v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const p of patterns) {
    const m = input.match(p);
    if (m) return m[1];
  }
  throw new Error(`Could not extract video ID from: ${input}`);
}

export interface BlogPost {
  slug: string;
  title: string;
  body: string;
  entry: BlogIndexEntry;
}

export interface YouTubeComment {
  author: string;
  text: string;
  likes: number;
  replyCount: number;
  publishedAt: string;
}

interface FilterDecision {
  keep: boolean;
  reason?: string;
}

// Pass only top-level comments. fetchComments omits replies.
export function filterComment(c: YouTubeComment): FilterDecision {
  const text = c.text.trim();
  if (!text) return { keep: false, reason: 'empty' };
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  if (wordCount < 5) return { keep: false, reason: `too short (${wordCount} words)` };
  // The dry run guesses from the display name. YouTube's authorChannelId identifies the channel.
  if (/^Dr\.?\s*Brad\s*Stanfield$/i.test(c.author.trim())) return { keep: false, reason: "Brad's own comment" };
  return { keep: true };
}

export interface DryRunResult {
  comment: YouTubeComment;
  filter: FilterDecision;
  classification?: Classification;
  routerHandles?: string[];
  routerError?: string | null;
  reply?: string;
  replyError?: string | null;
  willPost: boolean;
  skipReason?: string;
}
