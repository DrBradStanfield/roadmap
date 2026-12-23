import * as Sentry from '@sentry/react-router';
import {
  CHANNEL_ID,
  CLIENT_ID,
  CLIENT_SECRET,
  REFRESH_TOKEN,
  COMMENTS_PER_TICK,
  YOUTUBE_TIMEOUT_MS,
} from './youtube-bot-config.server';
import { classifyPost, type PostResult } from './youtube-bot-post-result';

let cachedAccessToken: string | null = null;
let cachedAccessTokenExpiresAt = 0;

export async function getAccessToken(): Promise<string> {
  // 60s buffer to avoid mid-request expiry.
  if (cachedAccessToken && Date.now() < cachedAccessTokenExpiresAt - 60_000) {
    return cachedAccessToken;
  }
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID!,
      client_secret: CLIENT_SECRET!,
      refresh_token: REFRESH_TOKEN!,
      grant_type: 'refresh_token',
    }).toString(),
    signal: AbortSignal.timeout(YOUTUBE_TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`YouTube OAuth refresh failed: ${res.status} ${body.slice(0, 200)}`);
  }
  const data = await res.json() as { access_token: string; expires_in: number };
  cachedAccessToken = data.access_token;
  cachedAccessTokenExpiresAt = Date.now() + data.expires_in * 1000;
  return cachedAccessToken;
}

export interface YouTubeThread {
  topLevelCommentId: string;
  videoId: string;
  authorDisplayName: string;
  authorChannelId: string | null;
  text: string;
  publishedAt: string;
  // Absent on follow-up pseudo-threads.
  canReply?: boolean;
}

export async function listRecentThreads(token: string): Promise<YouTubeThread[]> {
  const url = new URL('https://www.googleapis.com/youtube/v3/commentThreads');
  url.searchParams.set('allThreadsRelatedToChannelId', CHANNEL_ID!);
  url.searchParams.set('order', 'time');
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('maxResults', String(COMMENTS_PER_TICK));
  url.searchParams.set('textFormat', 'plainText');

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(YOUTUBE_TIMEOUT_MS),
  });
  if (!res.ok) throw await readFailure('list', res, true);
  const data = await res.json() as {
    items?: Array<{
      snippet: {
        videoId: string;
        canReply?: boolean;
        topLevelComment: {
          id: string;
          snippet: {
            authorDisplayName: string;
            authorChannelId?: { value: string };
            textOriginal: string;
            publishedAt: string;
          };
        };
      };
    }>;
  };

  return (data.items ?? []).map(item => {
    const top = item.snippet.topLevelComment;
    return {
      topLevelCommentId: top.id,
      videoId: item.snippet.videoId,
      authorDisplayName: top.snippet.authorDisplayName,
      authorChannelId: top.snippet.authorChannelId?.value ?? null,
      text: top.snippet.textOriginal,
      publishedAt: top.snippet.publishedAt,
      canReply: item.snippet.canReply,
    };
  });
}

export class YouTubeReadError extends Error {
  constructor(message: string, readonly result: PostResult) { super(message); }
}

async function readFailure(what: string, res: Response, withBody: boolean): Promise<YouTubeReadError> {
  if (res.status === 401) cachedAccessToken = null;
  const body = await res.text().catch(() => '');
  return new YouTubeReadError(`YouTube ${what} failed: ${res.status}${withBody ? ` ${body.slice(0, 200)}` : ''}`, classifyPost({ status: res.status, body }));
}

// gone means the top-level comment was deleted or hidden.
export async function readThreadState(token: string, threadId: string): Promise<'open' | 'closed' | 'gone'> {
  const url = new URL('https://www.googleapis.com/youtube/v3/commentThreads');
  url.searchParams.set('id', threadId);
  url.searchParams.set('part', 'snippet');
  const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(YOUTUBE_TIMEOUT_MS) });
  if (!res.ok) throw await readFailure('thread read', res, false);
  const item = ((await res.json()) as { items?: Array<{ snippet?: { canReply?: boolean } }> }).items?.[0];
  if (!item) return 'gone';
  return item.snippet?.canReply === false ? 'closed' : 'open';
}

export interface YouTubeReply {
  id: string;
  authorDisplayName: string;
  authorChannelId: string | null;
  text: string;
  publishedAt: string;
}

// First page only. Every YouTube reply has the top-level comment as parentId.
// Reply IDs are <threadId>.<suffix>.
export async function listReplies(token: string, topLevelCommentId: string): Promise<YouTubeReply[]> {
  return (await readReplies(token, topLevelCommentId)).replies;
}

// more means this is not the whole thread.
export async function readReplies(token: string, topLevelCommentId: string): Promise<{ replies: YouTubeReply[]; more: boolean }> {
  const url = new URL('https://www.googleapis.com/youtube/v3/comments');
  url.searchParams.set('parentId', topLevelCommentId);
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('maxResults', '100');
  url.searchParams.set('textFormat', 'plainText');

  const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(YOUTUBE_TIMEOUT_MS) });
  if (!res.ok) throw await readFailure('replies list', res, true);
  const data = await res.json() as {
    nextPageToken?: string;
    items?: Array<{
      id: string;
      snippet: {
        authorDisplayName: string;
        authorChannelId?: { value: string };
        textOriginal: string;
        publishedAt: string;
      };
    }>;
  };
  const replies = (data.items ?? [])
    .map(item => ({
      id: item.id,
      authorDisplayName: item.snippet.authorDisplayName,
      authorChannelId: item.snippet.authorChannelId?.value ?? null,
      text: item.snippet.textOriginal,
      publishedAt: item.snippet.publishedAt,
    }))
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  return { replies, more: Boolean(data.nextPageToken) };
}

// A cached null means YouTube answered with no handle. Failed lookups are never cached.
const handleCache = new Map<string, string | null>();

// Callers must degrade silently on lookup failure.
export async function resolveHandle(token: string, channelId: string): Promise<string | null> {
  const cached = handleCache.get(channelId);
  if (cached !== undefined) return cached;
  let handle: string | null = null;
  try {
    const url = new URL('https://www.googleapis.com/youtube/v3/channels');
    url.searchParams.set('id', channelId);
    url.searchParams.set('part', 'snippet');
    const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(YOUTUBE_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`channels.list ${res.status}`);
    const data = await res.json() as { items?: Array<{ snippet?: { customUrl?: string } }> };
    handle = data.items?.[0]?.snippet?.customUrl ?? null;
  } catch (err) {
    Sentry.captureException(err, { tags: { feature: 'youtube-bot', subsystem: 'resolve-handle' } });
    return null;
  }
  handleCache.set(channelId, handle);
  return handle;
}

// YouTube prefixes our handle when a viewer replies to us.
// If lookup fails, only the original author passes the addressee check.
export async function getChannelHandle(token: string): Promise<string | null> {
  return resolveHandle(token, CHANNEL_ID!);
}

// YouTube notifies the top-level author directly. Threads are flat,
// so tag follow-ups to notify a replier who isn't the author.
export function addressReply(replyText: string, handle: string | null): string {
  if (!handle) return replyText;
  const at = handle.startsWith('@') ? handle : `@${handle}`;
  if (replyText.toLowerCase().startsWith(at.toLowerCase())) return replyText;
  return `${at} ${replyText}`;
}

// A timeout or network error is unknown because Google may have taken the reply.
export async function postReply(token: string, parentCommentId: string, text: string): Promise<PostResult> {
  try {
    const res = await fetch('https://www.googleapis.com/youtube/v3/comments?part=snippet', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        snippet: {
          parentId: parentCommentId,
          textOriginal: text,
        },
      }),
      signal: AbortSignal.timeout(YOUTUBE_TIMEOUT_MS),
    });
    // Keep the status if the body is unreadable. A 400 may be processingFailure
    // so its outcome is unknown.
    const body = await res.text().catch(() => '');
    const result = classifyPost({ status: res.status, body });
    if (result.kind === 'refused' && result.status === 401) cachedAccessToken = null;
    return result;
  } catch (error) {
    return classifyPost({ error });
  }
}
