import fs from 'fs';
import path from 'path';
import { findBlogByVideoId, loadBlogIndex, type BlogIndexEntry } from '../app/lib/blog-index.server';
import { loadBlogArticle, loadMatchedContent } from '../app/lib/matched-content';
import { stripFrontmatter } from '../app/lib/frontmatter';
import { preferMasters } from '../app/lib/router-view';
import { buildYouTubePlatformContext, loadedHandles } from '../app/lib/youtube-context';
import { buildConversationMessages } from '../app/lib/chat.server';
import { sanitizeForRouter } from '../app/lib/chat-router.server';
import { DISCORD_SAVED_CHAT, SAVED_CHAT_BY_RETENTION, YOUTUBE_SAVED_CHAT, savedChatBlock } from '../app/lib/chat-save-answers';

type Turn = { role: 'user' | 'assistant'; content: string };
interface SurfaceFixture {
  query: string;
  surface?: string;
  // 'none' is the iPhone app, 'question-rows' the widget, 'transcript' the bubble and embed.
  saved_chat?: string;
  // The video's post handle.
  youtube_video?: string;
  user_context?: unknown;
  // YouTube needs fixed handles. The routed path can drop the video's own post when it prefers masters.
  answer_handles?: string[];
  expected?: string[];
}
export interface YouTubeVideo { videoId: string; entry: BlogIndexEntry; body: string }

export const surfaceOf = (q: { surface?: string }): string => q.surface ?? 'doctor';

export function routerUserText(query: string, history: readonly Turn[] = []): string {
  const user = history.filter(m => m.role === 'user').map(m => sanitizeForRouter(m.content));
  const first = user[0], recent = user.slice(-3);
  const lines: string[] = [];
  if (first) lines.push(`First: ${first}`);
  if (recent.length) lines.push(`Recent:\n${recent.map(m => `    - ${m}`).join('\n')}`);
  return `${lines.length ? `Conversation context:\n${lines.map(l => `  ${l}`).join('\n')}\n\n` : ''}Current query: ${sanitizeForRouter(query)}`;
}

export function loadPostures(repoRoot: string, queries: SurfaceFixture[]): Map<string, string> | string {
  const postures = new Map<string, string>();
  for (const q of queries) {
    const surface = surfaceOf(q);
    if (postures.has(surface)) continue;
    const file = path.join(repoRoot, 'app/lib', `chat-posture-${surface === 'youtube' ? 'doctor' : surface}.md`);
    if (!['doctor', 'brand', 'youtube'].includes(surface) || !fs.existsSync(file)) return `unknown surface "${surface}" on: ${q.query}`;
    postures.set(surface, fs.readFileSync(file, 'utf-8'));
  }
  return postures;
}

export function loadYouTubeVideos<Q extends SurfaceFixture>(queries: Q[]): Map<Q, YouTubeVideo> | string {
  const videos = new Map<Q, YouTubeVideo>();
  for (const q of queries) {
    const youtube = q.surface === 'youtube';
    if (youtube !== (q.youtube_video !== undefined) || (youtube && (q.user_context !== undefined || !q.answer_handles || q.expected))) {
      return `surface "youtube" needs youtube_video and answer_handles, takes no user_context or expected, and only it takes youtube_video, on: ${q.query}`;
    }
    if (!youtube) continue;
    const entry = loadBlogIndex().find(a => a.handle === q.youtube_video);
    const videoId = entry?.youtube?.match(/(?:v=|youtu\.be\/)([\w-]{11})/)?.[1];
    const raw = entry && loadBlogArticle(entry.handle);
    // Production finds the post by videoId (loadVideoBody), so a second post sharing that video is never picked.
    if (!entry || !videoId || !raw || findBlogByVideoId(videoId)?.handle !== entry.handle) return `youtube_video "${q.youtube_video}" is not a post with a video and a body, on: ${q.query}`;
    videos.set(q, { videoId, entry, body: stripFrontmatter(raw) });
  }
  return videos;
}

const SAVED_CHATS: Record<string, string> = { ...SAVED_CHAT_BY_RETENTION, discord: DISCORD_SAVED_CHAT, youtube: YOUTUBE_SAVED_CHAT };

const SAVED_CHAT_DEFAULT = (q: SurfaceFixture): string =>
  q.surface === 'youtube' ? 'youtube'
    : q.surface === 'brand' ? 'transcript'
      : q.user_context !== undefined ? 'question-rows'
        : 'transcript';

export function loadSavedChats<Q extends SurfaceFixture>(queries: Q[]): Map<Q, string> | string {
  const blocks = new Map<Q, string>();
  for (const q of queries) {
    const key = q.saved_chat ?? SAVED_CHAT_DEFAULT(q);
    if (!Object.hasOwn(SAVED_CHATS, key) || (q.surface === 'youtube') !== (key === 'youtube')
      || (q.surface === 'brand' && key !== 'transcript') || (q.user_context !== undefined && key === 'discord')) {
      return `saved_chat "${key}" is not one production sends on surface "${q.surface}", on: ${q.query}`;
    }
    blocks.set(q, savedChatBlock(SAVED_CHATS[key]));
  }
  return blocks;
}

export function loadSurfaces<Q extends SurfaceFixture>(repoRoot: string, queries: Q[]) {
  const postures = loadPostures(repoRoot, queries), videos = loadYouTubeVideos(queries), savedChats = loadSavedChats(queries);
  for (const problem of [postures, videos, savedChats]) if (typeof problem === 'string') { console.error(problem); process.exit(1); }
  return { postures: postures as Map<string, string>, videos: videos as Map<Q, YouTubeVideo>, savedChats: savedChats as Map<Q, string> };
}

// The comment is raw. History turns carry the "Name: " prefix.
// The harness normalizes case and markdown. Production skips only replies starting with SKIP_NO_REPLY.
export function youtubeTurn(video: YouTubeVideo, handles: string[], comment: string, history: Turn[], index: BlogIndexEntry[]) {
  const kept = preferMasters(handles, index, comment, { keep: [video.entry.handle] }).handles;
  const matched = loadMatchedContent(kept);
  // Production's loader returns null when nothing loads, and then no masters count as loaded.
  const loaded = loadedHandles(kept, matched.content ? matched : null);
  return {
    matchedContent: matched.content,
    platformContext: buildYouTubePlatformContext(video.videoId, video.entry, video.body, loaded, history.length > 0),
    messages: buildConversationMessages(history, comment),
  };
}
