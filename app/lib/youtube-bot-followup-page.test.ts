// US-27 AC6a: the live follow-up scan, like the kept-answer pass (US-27 AC6), does not speak in a thread whose
// replies do not fit on one page, because the owner's own reply may be on a page it never read.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: {} }));
vi.mock('./chat-system-prompt.server', () => ({ chatDocs: () => ({ kind: 'ready', docs: { youtubePrompt: 'test' } }) }));
vi.mock('./youtube-bot-config.server', async (original) => ({
  ...await original<typeof import('./youtube-bot-config.server')>(),
  CHANNEL_ID: 'channel', CLIENT_ID: 'test', CLIENT_SECRET: 'test', REFRESH_TOKEN: 'test',
}));
// The reply list itself is NOT mocked: the real `comments.list` reader runs against a stubbed fetch.
vi.mock('./youtube-bot-api.server', async (original) => ({
  ...await original<typeof import('./youtube-bot-api.server')>(),
  getAccessToken: async () => 'test', listRecentThreads: async () => [], getChannelHandle: async () => null,
  resolveHandle: vi.fn(async () => '@viewer'), postReply: vi.fn(),
}));
vi.mock('./youtube-bot-pipeline.server', async (original) => ({
  ...await original<typeof import('./youtube-bot-pipeline.server')>(),
  loadVideoBody: vi.fn(() => ({ entry: {}, body: 'article' })), runPipeline: vi.fn(),
}));
vi.mock('./youtube-bot-store.server', () => ({
  claimComment: vi.fn(), finishClaim: vi.fn(), unclaimComment: vi.fn(), persistYouTubeTurn: vi.fn(),
  readPostingCaps: vi.fn(), cleanupSkippedRows: vi.fn(), readFollowUpClaims: async () => new Map(),
  fetchRecentPostedThreads: async () => ({
    threadIds: ['parent'], botPostedIds: new Set(['parent.bot']),
    threadMeta: new Map([['parent', { originalAuthor: 'Viewer', originalComment: 'Opening', videoId: 'video' }]]),
  }),
}));
vi.mock('./youtube-bot-owed.server', async () => ({
  postOwed: async () => (await import('./youtube-bot-post-result')).OPEN_POSTING, reportExpiredOwed: vi.fn(),
}));
vi.mock('./youtube-bot-post.server', async (original) => ({
  ...await original<typeof import('./youtube-bot-post.server')>(), postClaimed: vi.fn(),
}));

import { startYouTubeBot, stopYouTubeBot } from './youtube-bot.server';
import { runPipeline } from './youtube-bot-pipeline.server';
import { postClaimed } from './youtube-bot-post.server';
import { claimComment, readPostingCaps } from './youtube-bot-store.server';

const now = Date.now();
const at = (msAgo: number) => new Date(now - msAgo).toISOString();
const item = (id: string, channel: string, name: string, text: string, publishedAt: string) =>
  ({ id, snippet: { authorDisplayName: name, authorChannelId: { value: channel }, textOriginal: text, publishedAt } });
/** A full first page as Google sends it: the bot's reply, 98 other viewers, then the author's follow-up. */
const firstPage = [
  item('parent.bot', 'channel', 'Dr Brad', 'Prior answer', at(500_000)),
  ...Array.from({ length: 98 }, (_, i) => item(`parent.v${i}`, `viewer${i}`, `Other ${i}`, 'Agreed', at(400_000 - i))),
  item('parent.ask', 'viewer', 'Viewer', 'Does it cause blindness too', at(1000)),
];
const listPage = (nextPageToken?: string) => new Response(JSON.stringify({ items: firstPage, ...(nextPageToken && { nextPageToken }) }), { status: 200 });

let fetchMock: ReturnType<typeof vi.fn>;
let tickLog: () => Record<string, unknown>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('YOUTUBE_BOT_FORCE_START', 'true');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  tickLog = () => JSON.parse(String(log.mock.calls.map((c) => c[0]).find((m) => String(m).includes('"youtube_bot_tick"'))));
  vi.mocked(readPostingCaps).mockResolvedValue({ dailyCount: 0, videoPostCounts: new Map() });
  vi.mocked(claimComment).mockResolvedValue(22);
  vi.mocked(runPipeline).mockResolvedValue({ posted: true, replyText: 'Answer' } as never);
  vi.mocked(postClaimed).mockResolvedValue('posted');
});
afterEach(() => {
  stopYouTubeBot();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
const tick = async () => { startYouTubeBot(); await vi.advanceTimersByTimeAsync(30_000); };

describe('US-27 AC6a: the follow-up scan reads only threads whose replies fit on one page', () => {
  it('a thread Google says has more replies gets no claim, no model run and no post, and the tick counts it', async () => {
    fetchMock = vi.fn(async () => listPage('page-2-token'));
    vi.stubGlobal('fetch', fetchMock);
    await tick();
    expect(String(fetchMock.mock.calls[0][0])).toContain('parentId=parent');
    expect(claimComment).not.toHaveBeenCalled();
    expect(runPipeline).not.toHaveBeenCalled();
    expect(postClaimed).not.toHaveBeenCalled();
    expect(tickLog().followUpGates).toEqual({ 'more-replies': 1 });
  });

  it('the same page with no next-page token is answered', async () => {
    fetchMock = vi.fn(async () => listPage());
    vi.stubGlobal('fetch', fetchMock);
    await tick();
    expect(claimComment).toHaveBeenCalledWith('parent.ask');
    expect(postClaimed).toHaveBeenCalledTimes(1);
    expect(vi.mocked(postClaimed).mock.calls[0][3]).toBe('@viewer Answer');
    expect(tickLog().followUpGates).toEqual({});
  });
});
