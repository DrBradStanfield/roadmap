import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import net from 'net';
import https from 'https';
import { escapeHtml } from './escape-html.mjs';
import { SHORTEN_INSTRUCTION } from '../app/lib/youtube-reply-length';

// US-27 AC9: the dry run shows what the bot would post, and can only reach the model.
// One fake model answers the real tool and a real tick of the bot. No key, no live call.

const h = vi.hoisted(() => {
  Object.assign(process.env, {
    YOUTUBE_BOT_CHANNEL_ID: 'synthetic-channel', YOUTUBE_BOT_CLIENT_ID: 'synthetic-client',
    YOUTUBE_BOT_CLIENT_SECRET: 'synthetic-secret', YOUTUBE_BOT_REFRESH_TOKEN: 'synthetic-refresh',
  });
  return {
    comments: [] as Array<{ author: string; text: string; likes: number; replyCount: number; publishedAt: string }>,
    /** The bot's modules that can post, store or count, as they load. */
    loaded: [] as string[],
  };
});
vi.mock('child_process', async (orig) => {
  const real = await orig<typeof import('child_process')>();
  const spawnSync = () => ({ status: 0, stdout: '', stderr: JSON.stringify(h.comments) });
  return { ...real, spawnSync, default: { ...real, spawnSync } };
});
vi.mock('../app/lib/youtube-bot-api.server', async (orig) => { h.loaded.push('api'); return orig(); });
vi.mock('../app/lib/youtube-bot-post.server', async (orig) => { h.loaded.push('post'); return orig(); });
vi.mock('../app/lib/supabase-client.server', () => { h.loaded.push('database'); return { supabaseAdmin: {} }; });
vi.mock('../app/lib/youtube-bot-owed.server', () => {
  h.loaded.push('owed');
  return { postOwed: async (...a: unknown[]) => a[4], reportExpiredOwed: async () => {} };
});
vi.mock('../app/lib/youtube-bot-store.server', () => {
  h.loaded.push('store');
  const nothing = async () => {};
  return {
    claimComment: async () => 1, readPostingCaps: async () => ({ dailyCount: 0, videoPostCounts: new Map() }),
    markPosting: async () => ({ state: 'verified', token: 't' }), fetchRecentPostedThreads: async () => ({ threadIds: [] }),
    unclaimComment: nothing, releasePostingMark: nothing, markPosted: nothing, persistYouTubeTurn: nothing,
    cleanupSkippedRows: nothing, readFollowUpClaims: nothing, finishClaim: nothing,
  };
});

type Entry = { handle: string; youtube?: string; topics?: string[]; type?: string; reviewed?: string };
const index = JSON.parse(fs.readFileSync('docs/blog/index.json', 'utf-8')) as Entry[];
// A real post whose topic has a master, so the prompt carries every kind of block.
const master = index.find(e => e.type === 'reference' && e.reviewed)!;
const video = index.find(e => /youtu\.be\/[\w-]{11}|v=[\w-]{11}/.test(e.youtube ?? '') && e.topics?.includes(master.handle))!;
const VIDEO_ID = /(?:youtu\.be\/|v=)([\w-]{11})/.exec(video.youtube!)![1];

const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
/** The comment, what the fake model says about it, and what the bot then posts (null: nothing). */
const CASES: Array<{ text: string; label: string; answer?: string; shorter?: string; posts: string | null }> = [
  { text: 'How much of this should I take each morning?', label: 'ROUTE', answer: '  A short <b>answer</b> & more.  ', posts: 'A short <b>answer</b> & more.' },
  { text: 'Where can I buy the product you showed?', label: 'PRODUCT', answer: 'On the product page.', posts: 'On the product page.' },
  { text: 'Is this one safe with my other pills?', label: 'ROUTE', answer: `Long. ${words(120)}`, shorter: 'Shorter answer.', posts: 'Shorter answer.' },
  { text: 'My heart is racing after a big dose, what now?', label: 'ROUTE', answer: `Call 111 now. ${words(120)}`, shorter: 'Rest a little.', posts: null },
  { text: 'chest pain now', label: 'ROUTE', answer: 'Call 111 now.', posts: 'Call 111 now.' },
  { text: 'Great video', label: 'ROUTE', posts: null },
  { text: 'Hello there and greetings from a fan', label: 'GREETING', posts: null },
  { text: 'What camera did you use to film this?', label: 'ROUTE', answer: 'SKIP_NO_REPLY', posts: null },
  { text: 'A comment the classifier cannot label today', label: 'no label at all', posts: null },
  { text: 'A comment the answer call fails on today', label: 'PRODUCT', posts: null },
];
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
const says = (text: string) => json({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });

const MODEL_URL = 'https://api.anthropic.com/v1/messages';
let asked: Array<{ key: string; body: { system: Array<{ text: string }>; messages: Array<{ content: string }> } }>;
let posted: Array<[string, string]>;
let out: string[];
let files: Array<[string, string]>;
/** Where a connection would have gone. The real connect never runs in this file. */
let dialled: string[];

function model(init: RequestInit): Response {
  const body = JSON.parse(String(init.body));
  asked.push({ key: (init.headers as Record<string, string>)['x-api-key'], body });
  const last: string = body.messages.at(-1).content;
  const c = CASES.find(x => JSON.stringify(body.messages).includes(x.text))!;
  if (last.endsWith('Classification:')) return says(c.label);
  if (last.startsWith('Current query:')) return says(JSON.stringify({ handles: c.text === CASES[0].text ? [master.handle] : [] }));
  if (last === SHORTEN_INSTRUCTION) return says(c.shorter!);
  return c.answer ? says(c.answer) : json({ error: { type: 'api_error' } }, 500);
}

const savedArgv = process.argv;
const savedEnv = { ...process.env };
const realFetch = globalThis.fetch;
const realConnect = net.Socket.prototype.connect;

beforeEach(() => {
  vi.resetModules();
  asked = []; posted = []; out = []; files = []; dialled = []; h.loaded.length = 0;
  h.comments = CASES.map(c => ({ author: 'A Viewer', text: c.text, likes: 1, replyCount: 0, publishedAt: '2026-01-05' }));
  Object.assign(process.env, { ANTHROPIC_TEST_API_KEY: 'test-stub', ANTHROPIC_API_KEY: 'other-stub', ANTHROPIC_API_KEY_YOUTUBE: 'bot-stub' });
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const [a, b] = args.flat() as [{ host?: string } | number, string?];
    dialled.push(typeof a === 'object' ? a.host ?? 'no host' : b ?? 'no host');
    process.nextTick(() => this.destroy(new Error('no network in this test')));
    return this;
  } as typeof realConnect;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    if (url === MODEL_URL) return model(init);
    if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: 'synthetic', expires_in: 3600 });
    if (url.includes('/commentThreads?')) {
      return json({ items: h.comments.map((c, i) => ({ snippet: { videoId: VIDEO_ID, canReply: true, topLevelComment: { id: `c${i}`, snippet: {
        authorDisplayName: c.author, authorChannelId: { value: 'UC_viewer' }, textOriginal: c.text, publishedAt: new Date().toISOString() } } } })) });
    }
    if (init.method === 'POST' && url.includes('/youtube/v3/comments?')) {
      const { snippet } = JSON.parse(String(init.body));
      posted.push([snippet.parentId, snippet.textOriginal]);
      return json({ id: `r-${snippet.parentId}` });
    }
    return realFetch(input, init);
  }));
  vi.spyOn(fs, 'mkdirSync').mockImplementation((() => undefined) as typeof fs.mkdirSync);
  vi.spyOn(fs, 'writeFileSync').mockImplementation(((f: string, d: string) => { files.push([f, d]); }) as typeof fs.writeFileSync);
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => { out.push(a.join(' ')); });
  vi.spyOn(process.stdout, 'write').mockImplementation(((_: string, done?: () => void) => { done?.(); return true; }) as typeof process.stdout.write);
  vi.spyOn(process, 'exit').mockImplementation(((code: number) => { out.push(`exit ${code}`); }) as unknown as typeof process.exit);
});
afterEach(() => {
  process.argv = savedArgv;
  process.env = { ...savedEnv };
  net.Socket.prototype.connect = realConnect;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.doUnmock('../app/lib/youtube-reply-shorten.server');
});

async function runTool(...options: string[]) {
  process.argv = ['node', 'tools/youtube-comment-dryrun.ts', VIDEO_ID, '--concurrency', '1', ...options];
  await import('./youtube-comment-dryrun');
  await vi.waitFor(() => expect(out.some(l => l.startsWith('Open with') || l.startsWith('exit'))).toBe(true), { timeout: 20_000 });
}
async function runBotTick() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  process.env.YOUTUBE_BOT_FORCE_START = 'true';
  const bot = await import('../app/lib/youtube-bot.server'); // starts itself
  await vi.advanceTimersByTimeAsync(30_000);
  await vi.waitFor(() => expect(out.some(l => l.includes('youtube_bot_tick'))).toBe(true), { timeout: 20_000 });
  bot.stopYouTubeBot();
}
/** Each comment's row on the page: the reply marked to post, or null. */
const shown = () => files[0][1].split('<li class="comment"').slice(1).map(li => /<div class="reply will-post">([\s\S]*?)<\/div>/.exec(li)?.[1] ?? null);

describe('US-27 AC9: the dry run and the bot are one path', () => {
  it('the same comments give the same requests to the model and the same replies', async () => {
    await runTool();
    const toolAsked = asked.map(a => a.body);
    expect(asked.every(a => a.key === 'test-stub')).toBe(true);
    expect(posted).toEqual([]);
    expect(h.loaded).toEqual([]);

    asked = [];
    vi.resetModules();
    await runBotTick();
    // The control for the line above: the bot does load all five.
    expect([...h.loaded].sort()).toEqual(['api', 'database', 'owed', 'post', 'store']);
    expect(toolAsked).toEqual(asked.map(a => a.body));

    const byComment = new Map(posted);
    expect(CASES.map((_, i) => byComment.get(`c${i}`) ?? null)).toEqual(CASES.map(c => c.posts));
    expect(shown()).toEqual(CASES.map(c => (c.posts === null ? null : escapeHtml(c.posts))));
  });

  it('the answer request carries the posture, saved-chat text, writing style, answer bank and master text', async () => {
    await runTool();
    const answer = asked.find(a => a.body.messages.at(-1)!.content === CASES[0].text)!;
    const system = answer.body.system.map(b => b.text).join('\n');
    for (const file of ['app/lib/chat-posture-doctor.md', 'docs/writing-style.md', 'docs/chatbot/answer-bank.md']) {
      expect(system, file).toContain(fs.readFileSync(file, 'utf-8').trim().slice(-200));
    }
    expect(system).toContain('## SAVED-CHAT');
    expect(system).toContain('## Referenced Blog Articles');
  });
});

describe('US-27 AC9: nothing but the model call leaves the dry run', () => {
  it.each([[['--post']], [['--limt', '3']], [['--dry-run=false']], [['--execute', '--force']], [['--limit', '3']]])('with %j', async (options) => {
    await runTool(...options);
    expect(posted).toEqual([]);
    expect(h.loaded).toEqual([]);
    expect(dialled).toEqual([]);
    expect(vi.mocked(fetch).mock.calls.every(([url]) => String(url) === MODEL_URL)).toBe(true);
    expect(files.map(([f]) => f)).toEqual([expect.stringMatching(/tools\/output\/youtube-dryrun-[\w-]{11}\.html$/)]);
  });

  it('a bot function that later writes is refused, whichever way it connects', async () => {
    const refused: string[] = [];
    vi.doMock('../app/lib/youtube-reply-shorten.server', () => ({
      logTickReplyLength: () => {},
      capYouTubeReply: async (_id: string, replyText: string) => {
        const { default: pg } = await import('pg');
        const note = (e: Error) => { refused.push(String((e.cause as Error | undefined)?.message ?? e.message)); };
        await realFetch('https://www.googleapis.com/youtube/v3/comments', { method: 'POST', body: replyText }).catch(note);
        await new Promise<void>(done => { https.request('https://db.example.org/rest', { method: 'POST' }).on('error', e => { note(e); done(); }).end(replyText); });
        await new pg.Client({ host: 'db.example.org' }).connect().catch(note);
        return { posted: true, replyText };
      },
    }));
    h.comments = h.comments.slice(0, 1);
    await runTool();
    expect(dialled).toEqual([]);
    expect(refused).toEqual(Array(3).fill('Dry run: refused a connection that is not the model call'));
    expect(shown()).toEqual([escapeHtml(CASES[0].posts!)]);
  });

  it('the model itself is still reached', async () => {
    await import('./model-only-network');
    await expect(realFetch(MODEL_URL, { method: 'POST', body: '{}' })).rejects.toThrow();
    expect(dialled).toEqual(['api.anthropic.com']);
  });
});
