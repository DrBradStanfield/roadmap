// Replays one tick per scenario through the real tick, follow-up gates, filters and post path, with the
// database, YouTube and the model faked, and records every write and outside call in order (US-27 AC5,
// AC5a; US-15 AC56, AC68). Set REPLAY_OUT to a file path to also dump every call's full arguments.
import { writeFileSync } from 'node:fs';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const w = vi.hoisted(() => ({
  log: [] as string[],
  full: [] as unknown[],
  rec(name: string, line: string, args: unknown[]) { w.log.push(line); w.full.push([name, ...args]); },
}));

vi.mock('@sentry/react-router', () => ({
  captureException: vi.fn((...a: unknown[]) => w.rec('captureException', 'error', a)),
  captureMessage: vi.fn((m: string, ...a: unknown[]) => w.rec('captureMessage', `sentry ${m}`, [m, ...a])),
}));
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: {} }));
vi.mock('./chat-system-prompt.server', () => ({ chatDocs: () => ({ kind: 'ready', docs: { youtubePrompt: 'test' } }) }));
vi.mock('./youtube-bot-config.server', async original => ({
  ...await original<typeof import('./youtube-bot-config.server')>(),
  CHANNEL_ID: 'channel', CLIENT_ID: 'test', CLIENT_SECRET: 'test', REFRESH_TOKEN: 'test',
}));
vi.mock('./youtube-bot-api.server', async original => ({
  ...await original<typeof import('./youtube-bot-api.server')>(),
  getAccessToken: async () => 'tok', listRecentThreads: vi.fn(), readReplies: vi.fn(), getChannelHandle: async () => null,
  resolveHandle: vi.fn(async (_t: string, ch: string) => { w.rec('resolveHandle', `handle ${ch}`, [ch]); return '@viewer'; }),
  postReply: vi.fn(),
}));
vi.mock('./youtube-bot-pipeline.server', async original => ({
  ...await original<typeof import('./youtube-bot-pipeline.server')>(),
  loadVideoBody: vi.fn(), runPipeline: vi.fn(),
}));
vi.mock('./youtube-bot-store.server', () => ({
  claimComment: vi.fn(), finishClaim: vi.fn(), unclaimComment: vi.fn(), persistYouTubeTurn: vi.fn(),
  markPosting: vi.fn(), releasePostingMark: vi.fn(), markPosted: vi.fn(),
  readPostingCaps: vi.fn(), cleanupSkippedRows: async () => {}, readFollowUpClaims: async () => new Map(),
  fetchRecentPostedThreads: vi.fn(),
}));
vi.mock('./youtube-bot-owed.server', async () => ({
  postOwed: async () => (await import('./youtube-bot-post-result')).OPEN_POSTING, reportExpiredOwed: async () => {},
}));

import { startYouTubeBot, stopYouTubeBot } from './youtube-bot.server';
import { listRecentThreads, readReplies, postReply, type YouTubeThread } from './youtube-bot-api.server';
import { loadVideoBody, runPipeline, type PipelineOutcome } from './youtube-bot-pipeline.server';
import { DAILY_REPLY_CAP, PER_VIDEO_REPLY_CAP } from './youtube-bot-config.server';
import type { PostResult } from './youtube-bot-post-result';
import {
  claimComment, finishClaim, unclaimComment, persistYouTubeTurn, markPosting, releasePostingMark, markPosted,
  readPostingCaps, fetchRecentPostedThreads,
} from './youtube-bot-store.server';

const NOW = Date.parse('2026-12-01T00:00:00Z');
const at = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const QUESTION = 'Does vitamin D help bone density at my age';
const ANSWER: PipelineOutcome = { posted: true, replyText: 'Answer', classification: 'ROUTE' } as PipelineOutcome;

type Scenario = {
  name: string;
  scan: 'top' | 'follow' | 'both';
  text?: string;
  dailyCount?: number;
  videoCount?: number;
  claim?: 'won' | 'lost' | 'throws';
  video?: boolean;
  model?: 'answer' | 'throws' | 'fallback' | 'skip';
  finish?: 'ok' | 'throws';
  unclaim?: 'ok' | 'throws';
  mark?: 'verified' | 'lost' | 'failed';
  post?: PostResult;
  expected: string[];
};

function setUp(s: Scenario): void {
  const top: YouTubeThread = { authorChannelId: 'viewer', authorDisplayName: 'Viewer', topLevelCommentId: 'top',
    videoId: 'video', text: s.scan === 'follow' ? QUESTION : s.text ?? QUESTION, publishedAt: at(60_000) };
  const replies = [
    { id: 'bot', authorChannelId: 'channel', authorDisplayName: 'Brad', text: 'Prior answer', publishedAt: at(3000) },
    { id: 'r1', authorChannelId: 'viewer', authorDisplayName: 'Viewer',
      text: s.scan === 'top' ? QUESTION : s.text ?? 'Does it cause blindness too', publishedAt: at(1000) },
  ];
  vi.mocked(listRecentThreads).mockResolvedValue(s.scan === 'follow' ? [] : [top]);
  vi.mocked(readReplies).mockResolvedValue({ replies, more: false });
  vi.mocked(fetchRecentPostedThreads).mockResolvedValue(s.scan === 'top'
    ? { threadIds: [], botPostedIds: new Set(), threadMeta: new Map() }
    : { threadIds: ['parent'], botPostedIds: new Set(['bot']),
      threadMeta: new Map([['parent', { originalAuthor: 'Viewer', originalComment: 'Opening question', videoId: 'video' }]]) });
  vi.mocked(readPostingCaps).mockResolvedValue({ dailyCount: s.dailyCount ?? 0, videoPostCounts: new Map([['video', s.videoCount ?? 0]]) });
  vi.mocked(claimComment).mockImplementation(async id => {
    w.rec('claimComment', `claim ${id}`, [id]);
    if (s.claim === 'throws') throw new Error('db');
    return s.claim === 'lost' ? null : id === 'top' ? 11 : 22;
  });
  vi.mocked(finishClaim).mockImplementation(async (id, row, cls) => {
    w.rec('finishClaim', `finish ${id} ${row} ${cls}`, [id, row, cls]);
    if (s.finish === 'throws') throw new Error('db');
  });
  vi.mocked(unclaimComment).mockImplementation(async (id, row) => {
    w.rec('unclaimComment', `unclaim ${id} ${row}`, [id, row]);
    if (s.unclaim === 'throws') throw new Error('db');
  });
  vi.mocked(persistYouTubeTurn).mockImplementation(async p => {
    w.rec('persistYouTubeTurn', `persist ${p.thread.topLevelCommentId} ${p.followUpCommentId ?? '-'} ${p.postedYoutubeId}`, [p]);
  });
  vi.mocked(markPosting).mockImplementation(async (id, row, video, from) => {
    w.rec('markPosting', `mark ${id} ${row}`, [id, row, video, from]);
    return { state: s.mark ?? 'verified', token: 'mark' };
  });
  vi.mocked(releasePostingMark).mockImplementation(async (id, row, token, to, thread) => {
    w.rec('releasePostingMark', `release ${id} ${row} ${to.kind}`, [id, row, token, to, thread]);
  });
  vi.mocked(markPosted).mockImplementation(async p => { w.rec('markPosted', `posted ${p.commentId} ${p.postedYoutubeId}`, [p]); });
  vi.mocked(postReply).mockImplementation(async (_t, parent, text) => {
    w.rec('postReply', `post ${parent} ${text}`, [parent, text]);
    return s.post ?? { kind: 'posted', id: 'yt1' };
  });
  vi.mocked(loadVideoBody).mockReturnValue(s.video === false ? null : { entry: {} as never, body: 'article' });
  vi.mocked(runPipeline).mockImplementation(async (...a) => {
    const [thread, , , history, router] = a;
    w.rec('runPipeline', `model ${thread.topLevelCommentId} n=${a.length} h=${history?.length ?? '-'} r=${router?.length ?? '-'}`, a);
    if (s.model === 'throws') throw new Error('offline');
    if (s.model === 'fallback') return { posted: false, classification: 'ROUTE', isFallback: true } as PipelineOutcome;
    if (s.model === 'skip') return { posted: false, classification: 'SKIP_NO_REPLY' } as PipelineOutcome;
    return ANSWER;
  });
}

const REFUSED: PostResult = { kind: 'refused', status: 403, reason: 'forbidden' };
const ACCOUNT_WIDE: PostResult = { kind: 'refused', status: 429, reason: 'rateLimitExceeded' };
const UNKNOWN: PostResult = { kind: 'unknown', why: 'timeout' };

const topRun = ['claim top', 'model top n=3 h=- r=-'];
const topPost = [...topRun, 'mark top 11', 'post top Answer', 'posted top yt1', 'persist top - yt1'];
const followRun = ['claim r1', 'model parent n=5 h=2 r=1'];
const followPost = [...followRun, 'handle viewer', 'mark r1 22', 'post parent @viewer Answer', 'posted r1 yt1', 'persist parent r1 yt1'];
const postFail = (run: string[], id: string, row: number, parent: string, text: string, extra: string[] = []) =>
  [...run, ...extra, `mark ${id} ${row}`, `post ${parent} ${text}`];

const scenarios: Scenario[] = [];
for (const scan of ['top', 'follow'] as const) {
  const top = scan === 'top';
  const [id, row, parent, text, run, post] = top
    ? ['top', 11, 'top', 'Answer', topRun, topPost]
    : ['r1', 22, 'parent', '@viewer Answer', followRun, followPost];
  const handle = top ? [] : ['handle viewer'];
  scenarios.push(
    { name: 'eligible', scan, expected: post },
    // A short top-level comment keeps its claim; a short follow-up is gated before any claim.
    { name: 'ineligible', scan, text: top ? 'Great video' : 'thanks', expected: top ? ['claim top'] : [] },
    { name: 'short crisis', scan, text: top ? 'chest pain' : 'overdosed', expected: post },
    { name: 'daily cap reached', scan, dailyCount: DAILY_REPLY_CAP, expected: [] },
    { name: 'video cap reached', scan, videoCount: PER_VIDEO_REPLY_CAP, expected: top ? ['claim top'] : [] },
    { name: 'claim lost to another worker', scan, claim: 'lost', expected: [`claim ${id}`] },
    { name: 'claim error', scan, claim: 'throws', expected: [`claim ${id}`, 'error'] },
    { name: 'no video', scan, video: false, expected: top ? ['claim top'] : ['claim r1', 'finish r1 22 NO_VIDEO'] },
    { name: 'model error', scan, model: 'throws', expected: [...run, 'error', `unclaim ${id} ${row}`] },
    { name: 'model fallback', scan, model: 'fallback', expected: [...run, `persist ${parent} ${top ? '-' : id} null`, `unclaim ${id} ${row}`] },
    { name: 'model skip', scan, model: 'skip',
      expected: [...run, `persist ${parent} ${top ? '-' : id} null`, ...top ? [] : [`finish ${id} ${row} SKIP_NO_REPLY`]] },
    // finishClaim runs only on a follow-up; its error ends the follow-up scan and is logged by the tick.
    { name: 'finish error', scan, model: 'skip', finish: 'throws',
      expected: [...run, `persist ${parent} ${top ? '-' : id} null`, ...top ? [] : [`finish ${id} ${row} SKIP_NO_REPLY`, 'error']] },
    { name: 'unclaim error', scan, model: 'throws', unclaim: 'throws', expected: [...run, 'error', `unclaim ${id} ${row}`, 'error'] },
    { name: 'post refused', scan, post: REFUSED,
      expected: [...postFail(run, id, row, parent, text, handle), `release ${id} ${row} done`, 'sentry YouTube bot: post refused'] },
    { name: 'post refused account-wide', scan, post: ACCOUNT_WIDE,
      expected: [...postFail(run, id, row, parent, text, handle), `release ${id} ${row} owed`, `persist ${parent} ${top ? '-' : id} null`,
        'sentry YouTube bot: post refused'] },
    { name: 'post outcome unknown', scan, post: UNKNOWN,
      expected: [...postFail(run, id, row, parent, text, handle), `persist ${parent} ${top ? '-' : id} null`,
        'sentry YouTube bot: post outcome unknown'] },
    { name: 'mark failed', scan, mark: 'failed', expected: [...run, ...handle, `mark ${id} ${row}`, `release ${id} ${row} free`, `unclaim ${id} ${row}`] },
    { name: 'mark lost', scan, mark: 'lost', expected: [...run, ...handle, `mark ${id} ${row}`] },
  );
}
scenarios.push(
  { name: 'unknown post spends the last daily slot', scan: 'both', dailyCount: DAILY_REPLY_CAP - 1, post: UNKNOWN,
    expected: [...postFail(topRun, 'top', 11, 'top', 'Answer'), 'persist top - null', 'sentry YouTube bot: post outcome unknown'] },
  { name: 'account-wide refusal halts the follow-up scan', scan: 'both', post: ACCOUNT_WIDE,
    expected: [...postFail(topRun, 'top', 11, 'top', 'Answer'), 'release top 11 owed', 'persist top - null', 'sentry YouTube bot: post refused'] },
  { name: 'both scans post', scan: 'both', expected: [...topPost, ...followPost] },
);

const dump: Record<string, unknown[]> = {};
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv('YOUTUBE_BOT_FORCE_START', 'true');
  w.log.length = 0;
  w.full.length = 0;
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { w.full.push(['console.log', ...a]); });
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { w.full.push(['console.error', ...a]); });
});
afterEach(() => {
  stopYouTubeBot();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
afterAll(() => {
  if (process.env.REPLAY_OUT) writeFileSync(process.env.REPLAY_OUT, JSON.stringify(dump, null, 1));
});

describe('US-27 AC5, AC5a and US-15 AC56, AC68: one tick per candidate scenario, calls in order', () => {
  it.each(scenarios.map(s => [`${s.scan}: ${s.name}`, s] as const))('%s', async (key, s) => {
    setUp(s);
    startYouTubeBot();
    await vi.advanceTimersByTimeAsync(30_000);
    dump[key] = JSON.parse(JSON.stringify(w.full));
    expect(w.log).toEqual(s.expected);
  });
});
