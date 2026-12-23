import { readCode } from '../../tests/source-code.mjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: {} }));
vi.mock('./chat-system-prompt.server', () => ({ chatDocs: () => ({ kind: 'ready', docs: { youtubePrompt: 'test' } }) }));
vi.mock('./youtube-bot-config.server', async (original) => ({
  ...await original<typeof import('./youtube-bot-config.server')>(),
  CHANNEL_ID: 'channel', CLIENT_ID: 'test', CLIENT_SECRET: 'test', REFRESH_TOKEN: 'test',
}));
vi.mock('./youtube-bot-api.server', async (original) => ({
  ...await original<typeof import('./youtube-bot-api.server')>(),
  getAccessToken: async () => 'test', listRecentThreads: async () => [top],
  readReplies: async () => ({ replies, more: false }), getChannelHandle: async () => null,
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
    threadIds: ['parent'], botPostedIds: new Set(['bot']),
    threadMeta: new Map([['parent', { originalAuthor: 'Viewer', originalComment: 'Opening', videoId: 'video' }]]),
  }),
}));
vi.mock('./youtube-bot-owed.server', () => ({
  postOwed: async () => OPEN_POSTING, reportExpiredOwed: vi.fn(),
}));
vi.mock('./youtube-bot-post.server', async (original) => ({
  ...await original<typeof import('./youtube-bot-post.server')>(), postClaimed: vi.fn(),
}));

import { startYouTubeBot, stopYouTubeBot } from './youtube-bot.server';
import { runPipeline } from './youtube-bot-pipeline.server';
import { DAILY_REPLY_CAP, PER_VIDEO_REPLY_CAP, POLL_INTERVAL_MS } from './youtube-bot-config.server';
import { OPEN_POSTING } from './youtube-bot-post-result';
import { postClaimed } from './youtube-bot-post.server';
import { claimComment, finishClaim, unclaimComment, persistYouTubeTurn, readPostingCaps } from './youtube-bot-store.server';

const viewer = { authorChannelId: 'viewer', authorDisplayName: 'Viewer' };
const now = Date.now();
const top = { ...viewer, topLevelCommentId: 'top', videoId: 'video', text: 'chest pain', publishedAt: new Date(now).toISOString() };
const replies = [
  { ...viewer, id: 'bot', authorChannelId: 'channel', text: 'Prior answer', publishedAt: new Date(now - 3000).toISOString() },
  { ...viewer, id: 'other', authorChannelId: 'other', text: 'Aside', publishedAt: new Date(now - 2000).toISOString() },
  { ...viewer, id: 'short', text: 'Thanks', publishedAt: new Date(now - 1000).toISOString() },
  { ...viewer, id: 'parent.reply', text: 'overdosed', publishedAt: top.publishedAt },
];
const answer = { posted: true, replyText: 'Answer' };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('YOUTUBE_BOT_FORCE_START', 'true');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(readPostingCaps).mockResolvedValue({ dailyCount: 0, videoPostCounts: new Map() });
  vi.mocked(claimComment).mockImplementation(async id => id === 'top' ? 11 : 22);
  vi.mocked(runPipeline).mockResolvedValue(answer);
  vi.mocked(postClaimed).mockResolvedValue('posted');
  startYouTubeBot();
});
afterEach(() => {
  stopYouTubeBot();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
const tick = () => vi.advanceTimersByTimeAsync(30_000);

describe('US-15 AC56, AC68, AC75 and US-27 AC5, AC5a: both YouTube candidates', () => {
  it('keeps one claim, pipeline and post call site for both scans (S-3)', () => {
    const source = readCode(new URL('./youtube-bot.server.ts', import.meta.url));
    for (const call of ['claimComment', 'runPipeline', 'postClaimed']) {
      expect(source.match(new RegExp('\\b' + call + '\\s*\\(', 'g')), call).toHaveLength(1);
    }
  });

  it('runs both short crisis comments and keeps the two histories and handle on the follow-up alone', async () => {
    await tick();
    expect(runPipeline).toHaveBeenNthCalledWith(1, top, {}, 'article');
    expect(runPipeline).toHaveBeenNthCalledWith(2, expect.objectContaining({ topLevelCommentId: 'parent', text: 'overdosed' }), {}, 'article', [
      { role: 'user', content: 'Viewer: Opening' }, { role: 'assistant', content: 'Prior answer' },
      { role: 'user', content: 'Viewer: Aside\n\nViewer: Thanks' },
    ], [{ role: 'user', content: 'Opening' }, { role: 'user', content: 'Thanks' }]);
    expect(postClaimed).toHaveBeenNthCalledWith(1, 'test', top, { id: 'top', rowId: 11 }, 'Answer', answer);
    expect(postClaimed).toHaveBeenNthCalledWith(2, 'test', expect.objectContaining({ topLevelCommentId: 'parent' }),
      { id: 'parent.reply', rowId: 22 }, '@viewer Answer', answer);
  });

  it.each(['throw', 'fallback', 'skip'] as const)('handles a pipeline %s on both claims', async mode => {
    if (mode === 'throw') vi.mocked(runPipeline).mockRejectedValue(new Error('offline'));
    else vi.mocked(runPipeline).mockResolvedValue({ posted: false, classification: 'ROUTE', isFallback: mode === 'fallback' });
    await tick();
    expect(postClaimed).not.toHaveBeenCalled();
    expect(persistYouTubeTurn).toHaveBeenCalledTimes(mode === 'throw' ? 0 : 2);
    if (mode !== 'throw') {
      expect(persistYouTubeTurn).toHaveBeenLastCalledWith(expect.objectContaining({ followUpCommentId: 'parent.reply', postedYoutubeId: null }));
    }
    if (mode === 'skip') {
      expect(unclaimComment).not.toHaveBeenCalled();
      expect(vi.mocked(finishClaim).mock.calls).toEqual([['parent.reply', 22, 'ROUTE']]);
    } else {
      expect(vi.mocked(unclaimComment).mock.calls).toEqual([['top', 11], ['parent.reply', 22]]);
      expect(finishClaim).not.toHaveBeenCalled();
      vi.mocked(runPipeline).mockResolvedValue(answer);
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
      expect(postClaimed).toHaveBeenCalledTimes(2);
    }
  });

  it('runs neither candidate when the claims already exist', async () => {
    vi.mocked(claimComment).mockResolvedValue(null);
    await tick();
    expect(vi.mocked(claimComment).mock.calls).toEqual([['top'], ['parent.reply']]);
    expect(runPipeline).not.toHaveBeenCalled();
    expect(postClaimed).not.toHaveBeenCalled();
  });

  it.each(['daily', 'video'] as const)('an unknown top-level post spends the last %s slot before the follow-up claim', async cap => {
    vi.mocked(readPostingCaps).mockResolvedValue({
      dailyCount: cap === 'daily' ? DAILY_REPLY_CAP - 1 : 0,
      videoPostCounts: new Map([['video', cap === 'video' ? PER_VIDEO_REPLY_CAP - 1 : 0]]),
    });
    vi.mocked(postClaimed).mockResolvedValue('unknown');
    await tick();
    expect(vi.mocked(claimComment).mock.calls).toEqual([['top']]);
    expect(postClaimed).toHaveBeenCalledTimes(1);
  });
});
