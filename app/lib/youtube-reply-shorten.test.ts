/**
 * US-27 AC8, through the real runPipeline and getChatCompletion: a YouTube reply over 90 words gets one
 * shorten call on the same Haiku model, inside the same handling of the same comment. Only the classifier,
 * the database, the retry sleep and the network are stubbed; no call leaves the machine.
 */
import { readCode } from '../../tests/source-code.mjs';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('./cron-helpers.server', async (orig) => ({ ...(await orig<typeof import('./cron-helpers.server')>()), sleep: async () => {} }));
vi.mock('./chat-classifier.server', () => ({
  classifyMessage: async () => ({ classification: 'SKIP', routerSkipped: true, latencyMs: 0, error: null }),
  shouldFireRouter: () => false,
  isUnreadableAnswer: () => false,
}));

process.env.ANTHROPIC_API_KEY ??= 'sk-test-dummy';

import { runPipeline, shouldUnclaim, reportTickFallbacks } from './youtube-bot.server';
import { OWNERSHIP_DISCLOSURE, SHORTEN_INSTRUCTION } from './youtube-reply-length';
import * as Sentry from '@sentry/react-router';

const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
const EMERGENCY = 'Call your local emergency number now: 111 in NZ.'; // 9 words
const thread = { topLevelCommentId: 't1', videoId: 'v1', authorDisplayName: 'A', authorChannelId: null, text: 'My chest feels tight right now.', publishedAt: '2026-12-07T00:00:00Z' };
const entry = { title: 'BP', handle: 'bp', url: 'https://drstanfield.com/blogs/news/bp', tags: [], publishedAt: '2026-09-01' };

const ok = (text: string) => new Response(JSON.stringify({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }),
  { status: 200, headers: { 'content-type': 'application/json' } });

const overloaded = () => new Response(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }),
  { status: 529, headers: { 'content-type': 'application/json' } });
const refused = () => new Response(JSON.stringify({ content: [], stop_reason: 'refusal', usage: { input_tokens: 1, output_tokens: 1 } }),
  { status: 200, headers: { 'content-type': 'application/json' } });
const STEP0 = 'Call 111 in NZ, 000 in Australia, 911 in the US or 999 in the UK now.';
const DRINK = `Each scoop has 8 g of fiber and 500 mg of potassium. ${OWNERSHIP_DISCLOSURE}`;

/** runPipeline with the model answering `replies` in turn: text, a thrown Error, or a function making a Response. */
async function run(...replies: Array<string | Error | (() => Response)>) {
  const fetchMock = vi.fn();
  for (const r of replies) fetchMock.mockImplementationOnce(async () => { if (r instanceof Error) throw r; return typeof r === 'function' ? r() : ok(r); });
  fetchMock.mockImplementation(async () => { throw new Error('no more stubbed replies'); });
  vi.stubGlobal('fetch', fetchMock);
  const outcome = await runPipeline(thread, entry, 'Video body');
  const bodies = fetchMock.mock.calls.map(c => JSON.parse(c[1].body));
  return { outcome, bodies };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('US-27 AC8: one shorten call for a reply over 90 words', () => {
  it('a reply within the cap makes no second call', async () => {
    const { outcome, bodies } = await run(words(90));
    expect(bodies).toHaveLength(1);
    expect(outcome).toMatchObject({ posted: true, replyText: words(90) });
  });

  it('over the cap, then a compliant shortened reply: the short one is posted, stored and kept', async () => {
    const long = `${EMERGENCY} ${words(120)}`;
    const short = `${EMERGENCY} ${words(50)}`;
    const { outcome, bodies } = await run(long, short);
    expect(bodies).toHaveLength(2);
    // Same model, same system, the long reply and the instruction after the conversation.
    expect(bodies[1].model).toBe('claude-haiku-5-5');
    expect(bodies[1].system).toEqual(bodies[0].system);
    expect(bodies[1].messages.slice(0, -2)).toEqual(bodies[0].messages);
    expect(bodies[1].messages.slice(-2)).toEqual([{ role: 'assistant', content: long }, { role: 'user', content: SHORTEN_INSTRUCTION }]);
    expect(outcome).toMatchObject({ posted: true, replyText: short });
    // persistYouTubeTurn stores completion.content as posted: it must be the short one.
    expect(outcome.completion?.content.trim()).toBe(short);
    // ...and it carries both calls' tokens, so the stored cost is the whole turn's.
    expect(outcome.completion?.usage).toMatchObject({ inputTokens: 2, outputTokens: 2 });
  });

  it('a drink reply of 80 words plus the ownership sentence is within the cap: no second call (review R2)', async () => {
    const reply = `${words(80)} ${OWNERSHIP_DISCLOSURE}`;
    const { outcome, bodies } = await run(reply);
    expect(bodies).toHaveLength(1);
    expect(outcome).toMatchObject({ posted: true, replyText: reply });
  });

  it('a dropped turn stores both calls\' tokens', async () => {
    const { outcome } = await run(`${EMERGENCY} ${words(120)}`, `${EMERGENCY} ${words(95)}`);
    expect(outcome.posted).toBe(false);
    expect(outcome.completion?.usage).toMatchObject({ inputTokens: 2, outputTokens: 2 });
  });

  it.each<[string, Array<string | Error | (() => Response)>, string]>([
    ['still over the cap', [`${EMERGENCY} ${words(120)}`, `${EMERGENCY} ${words(95)}`], 'REPLY_OVER_CAP'],
    ['the shortened reply dropped the emergency line', [`${EMERGENCY} ${words(120)}`, words(50)], 'REPLY_LOST_SAFETY_LINE'],
    ['four emergency numbers shortened to one (review R1)', [`${STEP0} ${words(100)}`, `Call 111 now. ${words(20)}`], 'REPLY_LOST_SAFETY_LINE'],
    ['the drink ownership sentence lost (review R2)', [`${DRINK} ${words(100)}`, `Each scoop has 500 mg of potassium. ${words(20)}`], 'REPLY_LOST_DISCLOSURE'],
    ['the shorten call throws', [`${EMERGENCY} ${words(120)}`, new Error('reset')], 'REPLY_SHORTEN_FAILED'],
    ['the shorten call falls back (529, then 529 on its retry)', [`${EMERGENCY} ${words(120)}`, overloaded, overloaded], 'REPLY_SHORTEN_FAILED'],
    ['the shorten call is refused', [`${EMERGENCY} ${words(120)}`, refused], 'REPLY_SHORTEN_FAILED'],
    ['the shorten call answers SKIP_NO_REPLY', [words(120), 'SKIP_NO_REPLY'], 'REPLY_SHORTEN_FAILED'],
  ])('%s: nothing posted, the claim kept as done, one retry only', async (_label, replies, reason) => {
    const { outcome, bodies } = await run(...replies);
    expect(bodies.length).toBe(replies.length);
    expect(outcome.posted).toBe(false);
    expect(outcome.replyText).toBeUndefined();
    expect(outcome.skipReason).toBe(reason);
    expect(outcome.isFallback).toBeUndefined();
    expect(shouldUnclaim(outcome)).toBe(false); // finished, never retried next tick
  });

  it('a dropped reply sends one Sentry warning with our id, the reason and the two counts, and no text', async () => {
    const capture = vi.mocked(Sentry.captureMessage);
    capture.mockClear();
    const long = `${EMERGENCY} ${words(120)}`;
    const second = `${EMERGENCY} ${words(95)}`;
    await run(long, second);
    const drops = capture.mock.calls.filter(c => c[0] === 'YouTube bot: reply dropped at the 90-word check');
    expect(drops).toEqual([['YouTube bot: reply dropped at the 90-word check', {
      level: 'warning', tags: { feature: 'youtube-bot', subsystem: 'reply-length', platform: 'youtube' },
      extra: { threadId: 't1', reason: 'REPLY_OVER_CAP', firstWords: 129, shortenedWords: 104 },
    }]]);
    const sent = JSON.stringify(drops);
    for (const text of [thread.text, thread.authorDisplayName + '"', 'emergency', 'word word']) expect(sent).not.toContain(text);
    capture.mockClear();
    await run(words(30));
    await run(words(120), words(40));
    expect(capture.mock.calls.filter(c => c[0] === 'YouTube bot: reply dropped at the 90-word check')).toHaveLength(0);
  });

  it('the tick log counts the outcomes, with no text in it', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    reportTickFallbacks(); // clear what the cases above counted
    log.mockClear();
    await run(words(120), words(40));
    await run(words(120), words(100));
    await run(words(30));
    reportTickFallbacks();
    const line = log.mock.calls.map(c => c.join(' ')).find(l => l.includes('reply length'));
    expect(line?.startsWith('YouTube bot: reply length this tick ')).toBe(true);
    expect(JSON.parse(line!.slice('YouTube bot: reply length this tick '.length))).toEqual({ within: 1, shortened: 1, REPLY_OVER_CAP: 1 });
    log.mockClear();
    reportTickFallbacks(); // counts start fresh each tick
    expect(log.mock.calls.some(c => c.join(' ').includes('reply length'))).toBe(false);
  });
});

describe('US-27 AC8: the web chat never shortens', () => {
  it('only the YouTube pipeline imports the shorten step', () => {
    const dir = join(process.cwd(), 'app');
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter(f => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
    const importers = files.filter(f => /from '\.{1,2}\/(lib\/)?youtube-reply-shorten\.server'/.test(readCode(join(dir, f))));
    expect(importers).toEqual(['lib/youtube-bot-pipeline.server.ts']);
  });
});
