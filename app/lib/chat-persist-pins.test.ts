// US-15 AC70 (lead S-2): every write a Discord or a YouTube chat turn makes, in
// order, on success and on each failed write, pinned row for row. These pin what
// each surface does today, differences included, so a later shared persist
// function (lead S-1) cannot widen what is stored, drop a cut or change a
// failure path without a red test. The web turn's writes: api.chat-persist-pins.test.ts.
// US-15 AC73 (lead S-1): each surface's event row is the one matchEventRow builds.
// US-15 AC88 (lead S-1 step 4): each surface's answer row is the one answerRow builds.
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Write =
  | { op: 'insert'; table: string; row: Record<string, unknown> }
  | { op: 'update'; table: string; patch: Record<string, unknown>; eq: [string, unknown] };

const db = vi.hoisted(() => {
  // Read at module load: both persist functions are no-ops without them.
  process.env.DISCORD_BOT_PROFILE_ID = 'bot-profile';
  process.env.YOUTUBE_BOT_PROFILE_ID = 'bot-profile';
  return {
    writes: [] as Write[],
    /** Writes that answer an error, keyed `table` or `table:role`. */
    fail: new Set<string>(),
    /** The conversation YouTube's find-or-create finds, if any. */
    existing: null as null | { id: string },
    /** Makes from() throw, as a client fault would. */
    throws: false,
  };
});

// The real builders, watched, so a surface that builds its own event or answer row fails AC73's or AC88's tests.
vi.mock('./chat-persist.server', async (original) => {
  const real = await original<typeof import('./chat-persist.server')>();
  return { ...real, matchEventRow: vi.fn(real.matchEventRow), answerRow: vi.fn(real.answerRow) };
});
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('./supabase-client.server', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      if (db.throws) throw new Error('client fault');
      const res = (key: string) => (db.fail.has(key) || db.fail.has(table)
        ? { data: null, error: { message: 'boom' } }
        : { data: { id: 'conv-new' }, error: null });
      return {
        insert: (row: Record<string, unknown>) => {
          db.writes.push({ op: 'insert', table, row });
          const r = res(`${table}:${String(row.role ?? '')}`);
          return { select: () => ({ single: () => Promise.resolve(r) }), then: (ok: (v: unknown) => unknown) => Promise.resolve(r).then(ok) };
        },
        update: (patch: Record<string, unknown>) => ({
          eq: (col: string, val: unknown) => {
            db.writes.push({ op: 'update', table, patch, eq: [col, val] });
            return Promise.resolve({ data: null, error: null });
          },
        }),
        select: () => {
          const chain = { eq: () => chain, maybeSingle: () => Promise.resolve({ data: db.existing, error: null }) };
          return chain;
        },
      };
    },
  },
}));

import { persistConversation } from './discord-bot-persist.server';
import { persistYouTubeTurn } from './youtube-bot-store.server';
import { CHAT_MODEL } from './chat.server';
import { matchEventRow, answerRow } from './chat-persist.server';
import type { RouterResult } from './chat-router.server';
import type { ChatCompletionResult } from './chat-completion-result.server';

beforeEach(() => {
  vi.mocked(matchEventRow).mockClear();
  vi.mocked(answerRow).mockClear();
  db.writes = [];
  db.fail = new Set();
  db.existing = null;
  db.throws = false;
});

const NOT_RUN = {
  matched_handles: [], router_version: null, router_latency_ms: null, router_cache_hit: null, router_input_tokens: null,
  router_cache_read_tokens: null, router_output_tokens: null, router_raw: null, router_error: null,
};
const answer = { input_tokens: 11, output_tokens: 22, model: CHAT_MODEL, is_fallback: false, failure_mode: null, error_detail: null };
const asstId = () => (db.writes.find((w) => w.op === 'insert' && w.row.role === 'assistant') as { row: { id: unknown } } | undefined)?.row.id;

describe('US-15 AC70: every write a Discord turn makes', () => {
  const turn = {
    conversationId: null as string | null, authorId: 'u1', userMessage: 'What is a good ApoB?', userDiscordMessageId: 'm1',
    assistantContent: 'An answer.', silent: false, assistantDiscordMessageIds: ['m2', 'm3'],
    usage: { inputTokens: 11, outputTokens: 22, cacheCreationTokens: 0, cacheReadTokens: 0 },
    isFallback: false, routerResult: null, classifier: { classification: 'GREETING', routerSkipped: true },
    contextFirst: 'first question', contextRecent: ['earlier'],
  };
  const conv = { op: 'insert', table: 'chat_conversations', row: { user_id: 'bot-profile', title: 'What is a good ApoB?', platform: 'discord', external_id: 'u1' } };
  const user = (c: string) => ({ op: 'insert', table: 'chat_messages', row: { conversation_id: c, user_id: 'bot-profile', role: 'user', content: 'What is a good ApoB?', discord_message_id: 'm1' } });
  const asst = (c: string) => ({ op: 'insert', table: 'chat_messages', row: { id: asstId(), conversation_id: c, user_id: 'bot-profile', role: 'assistant', content: 'An answer.', ...answer, discord_message_id: 'm2' } });
  const event = (c: string | null, messageId: unknown, context: Record<string, unknown> = { first: 'first question', recent: ['earlier'] }) => ({
    op: 'insert', table: 'chat_match_events', row: {
      message_id: messageId, conversation_id: c, user_id: 'bot-profile', message: 'What is a good ApoB?',
      router_context: { platform: 'discord', ...context }, ...NOT_RUN, classification: 'GREETING', router_skipped: true, is_fallback: false, failure_mode: null,
    },
  });
  const touch = (c: string) => ({ op: 'update', table: 'chat_conversations', patch: { updated_at: expect.any(String) }, eq: ['id', c] });

  const cases: Array<[string, Partial<typeof turn>, string[], () => unknown[]]> = [
    ['a new conversation: conversation, question, answer, event, then the timestamp', {}, [],
      () => [conv, user('conv-new'), asst('conv-new'), event('conv-new', asstId()), touch('conv-new')]],
    ['a known conversation: no conversation row', { conversationId: 'conv-old' }, [],
      () => [user('conv-old'), asst('conv-old'), event('conv-old', asstId()), touch('conv-old')]],
    ['a silent (SPAM) turn: the event alone, message_id null, no timestamp (AC48)', { silent: true }, [],
      () => [event(null, null)]],
    ['a silent turn in a known conversation: the event alone, no timestamp', { silent: true, conversationId: 'conv-old' }, [],
      () => [event('conv-old', null)]],
    ['the conversation insert fails: nothing more', {}, ['chat_conversations'],
      () => [conv]],
    ['the question insert fails: the rest still written', {}, ['chat_messages:user'],
      () => [conv, user('conv-new'), asst('conv-new'), event('conv-new', asstId()), touch('conv-new')]],
    ['the answer insert fails: no event and no timestamp', {}, ['chat_messages:assistant'],
      () => [conv, user('conv-new'), asst('conv-new')]],
    ['the event insert fails: the timestamp still moves', {}, ['chat_match_events'],
      () => [conv, user('conv-new'), asst('conv-new'), event('conv-new', asstId()), touch('conv-new')]],
  ];

  it.each(cases)('%s', async (_name, over, fail, expected) => {
    db.fail = new Set(fail);
    await expect(persistConversation({ ...turn, ...over })).resolves.toBeUndefined();
    expect(db.writes).toEqual(expected());
  });

  it('AC73: the event row written is the one matchEventRow built, never a copy of its own', async () => {
    await persistConversation(turn);
    expect(matchEventRow).toHaveBeenCalledTimes(1);
    expect(eventWrite()).toBe(vi.mocked(matchEventRow).mock.results[0].value);
  });

  it('AC88: the answer row written is the one answerRow built, discord_message_id last', async () => {
    await persistConversation(turn);
    expect(answerRow).toHaveBeenCalledTimes(1);
    expect(asstWrite()).toBe(vi.mocked(answerRow).mock.results[0].value);
    expect(Object.keys(asstWrite()!)).toEqual([...ANSWER_KEYS, 'discord_message_id']);
  });

  it('AC88: a silent turn builds no answer row', async () => {
    await persistConversation({ ...turn, silent: true });
    expect(answerRow).not.toHaveBeenCalled();
  });
});

const asstWrite = () => (db.writes.find((w) => w.op === 'insert' && w.row.role === 'assistant') as { row: Record<string, unknown> } | undefined)?.row;
// The answer row's column order today, per surface (AC88 keeps the body byte for byte).
const ANSWER_KEYS = ['id', 'conversation_id', 'user_id', 'role', 'content', 'input_tokens', 'output_tokens', 'model', 'is_fallback', 'failure_mode', 'error_detail'];

const eventWrite = () => (db.writes.find((w) => w.op === 'insert' && w.table === 'chat_match_events') as { row: unknown } | undefined)?.row;

describe('US-15 AC70: every write a YouTube turn makes', () => {
  const thread = { topLevelCommentId: 'c1', videoId: 'v1', authorDisplayName: 'Viewer', authorChannelId: 'UC_v', text: 'Is ApoB better than LDL?', publishedAt: '2026-11-01T00:00:00Z' };
  const completion: ChatCompletionResult = {
    content: '  An answer.  ', isFallback: false, stopReason: 'end_turn',
    usage: { inputTokens: 11, outputTokens: 22, cacheCreationTokens: 0, cacheReadTokens: 0 },
  };
  const answered = { posted: true, replyText: 'An answer.', classification: 'GREETING', routerSkipped: true, completion };
  const skipped = { posted: false, skipReason: 'classifier=SPAM', classification: 'SPAM', routerHandles: [], routerResult: null };
  const conv = { op: 'insert', table: 'chat_conversations', row: { user_id: 'bot-profile', title: 'Is ApoB better than LDL?', platform: 'youtube', external_id: 'c1' } };
  const user = (c: string) => ({ op: 'insert', table: 'chat_messages', row: { conversation_id: c, user_id: 'bot-profile', role: 'user', content: 'Is ApoB better than LDL?' } });
  const asst = (c: string) => ({ op: 'insert', table: 'chat_messages', row: { id: expect.any(String), conversation_id: c, user_id: 'bot-profile', role: 'assistant', content: 'An answer.', ...answer } });
  const event = (c: string, messageId: unknown, o: { posted: boolean; skipReason: string | null; classification: string; followUp?: string | null; postedId?: string | null }) => ({
    op: 'insert', table: 'chat_match_events', row: {
      message_id: messageId, conversation_id: c, user_id: 'bot-profile', message: 'Is ApoB better than LDL?',
      router_context: { platform: 'youtube', videoId: 'v1', commentId: 'c1', followUpCommentId: o.followUp ?? null, postedYoutubeId: o.postedId ?? null, posted: o.posted, skipReason: o.skipReason },
      ...NOT_RUN, classification: o.classification, router_skipped: o.classification === 'GREETING', is_fallback: false, failure_mode: null,
    },
  });
  const posted = { posted: true, skipReason: null, classification: 'GREETING', postedId: 'yt-9' };

  it('a new thread answered: conversation, comment, answer (trimmed), event; no timestamp update', async () => {
    await persistYouTubeTurn({ thread, outcome: answered, postedYoutubeId: 'yt-9' });
    expect(db.writes).toEqual([conv, user('conv-new'), asst('conv-new'), event('conv-new', asstId(), posted)]);
  });

  it('a follow-up in a known thread: no conversation row, the follow-up id on the event', async () => {
    db.existing = { id: 'conv-old' };
    await persistYouTubeTurn({ thread, outcome: answered, postedYoutubeId: 'yt-9', followUpCommentId: 'c1.r2' });
    expect(db.writes).toEqual([user('conv-old'), asst('conv-old'), event('conv-old', asstId(), { ...posted, followUp: 'c1.r2' })]);
  });

  it('a silent classifier skip: comment and event, no answer row, message_id null', async () => {
    await persistYouTubeTurn({ thread, outcome: skipped, postedYoutubeId: null });
    expect(db.writes).toEqual([conv, user('conv-new'), event('conv-new', null, { posted: false, skipReason: 'classifier=SPAM', classification: 'SPAM' })]);
  });

  it('the conversation insert fails: nothing more', async () => {
    db.fail = new Set(['chat_conversations']);
    await persistYouTubeTurn({ thread, outcome: answered, postedYoutubeId: 'yt-9' });
    expect(db.writes).toEqual([conv]);
  });

  it('the comment insert fails: the rest still written', async () => {
    db.fail = new Set(['chat_messages:user']);
    await persistYouTubeTurn({ thread, outcome: answered, postedYoutubeId: 'yt-9' });
    expect(db.writes).toEqual([conv, user('conv-new'), asst('conv-new'), event('conv-new', asstId(), posted)]);
  });

  it('the answer insert fails: the event is still written, its message_id null', async () => {
    db.fail = new Set(['chat_messages:assistant']);
    await persistYouTubeTurn({ thread, outcome: answered, postedYoutubeId: 'yt-9' });
    expect(db.writes).toEqual([conv, user('conv-new'), asst('conv-new'), event('conv-new', null, posted)]);
  });

  it('a client fault is swallowed: the bot goes on', async () => {
    db.throws = true;
    await expect(persistYouTubeTurn({ thread, outcome: answered, postedYoutubeId: 'yt-9' })).resolves.toBeUndefined();
    expect(db.writes).toEqual([]);
  });

  it('AC73: the event row written is the one matchEventRow built, never a copy of its own', async () => {
    await persistYouTubeTurn({ thread, outcome: answered, postedYoutubeId: 'yt-9' });
    expect(matchEventRow).toHaveBeenCalledTimes(1);
    expect(eventWrite()).toBe(vi.mocked(matchEventRow).mock.results[0].value);
  });

  it('AC88: the answer row written is the one answerRow built, no discord_message_id', async () => {
    await persistYouTubeTurn({ thread, outcome: answered, postedYoutubeId: 'yt-9' });
    expect(answerRow).toHaveBeenCalledTimes(1);
    expect(asstWrite()).toBe(vi.mocked(answerRow).mock.results[0].value);
    expect(Object.keys(asstWrite()!)).toEqual(ANSWER_KEYS);
  });
});

describe('US-15 AC73: matchEventRow, the one chat_match_events row', () => {
  const router: RouterResult = { handles: ['apob'], rawJson: null, usage: { inputTokens: 3, outputTokens: 4, cacheCreationTokens: 0, cacheReadTokens: 5 }, latencyMs: 15, cacheHit: true, error: null };
  const base = {
    messageId: 'a1', conversationId: 'c1', userId: 'u1', question: 'Is\u0000ApoB ' + 'x'.repeat(600), platform: 'discord',
    context: { first: null, recent: [] }, routerResult: router, classification: 'ROUTE', routerSkipped: false, isFallback: false,
  };

  it('router_context: platform, then the surface fields, then replaced and reduced when non-empty, in that order', () => {
    expect(Object.keys(matchEventRow({ ...base, replaced: ['old'], reduced: ['tm'] }).router_context)).toEqual(['platform', 'first', 'recent', 'replaced', 'reduced']);
    expect(matchEventRow({ ...base, replaced: [], reduced: undefined }).router_context).toEqual({ platform: 'discord', first: null, recent: [] });
  });

  it('the question is cut as matchEventText cuts it; handles and router columns come from the router result', () => {
    const row = matchEventRow(base);
    expect(row.message).toBe('Is ApoB ' + 'x'.repeat(492));
    expect(row).toMatchObject({ matched_handles: ['apob'], router_latency_ms: 15, router_cache_hit: true, router_cache_read_tokens: 5, failure_mode: null });
    expect(matchEventRow({ ...base, routerResult: null })).toMatchObject(NOT_RUN);
  });
});

describe('US-15 AC88: answerRow, the one assistant chat_messages row', () => {
  const completion = { usage: { inputTokens: 3, outputTokens: 4 }, isFallback: true, failureMode: 'api-error', errorDetail: 'e'.repeat(600), model: 'other-model' };
  const base = { id: 'a1', conversationId: 'c1', userId: 'u1', content: 'Stored text.', completion };

  it('sets the frame and the answer columns; the error detail is cut to 500 characters', () => {
    expect(answerRow(base)).toEqual({
      id: 'a1', conversation_id: 'c1', user_id: 'u1', role: 'assistant', content: 'Stored text.',
      input_tokens: 3, output_tokens: 4, model: 'other-model', is_fallback: true, failure_mode: 'api-error', error_detail: 'e'.repeat(500),
    });
  });

  it('a result with no model is CHAT_MODEL\'s; no failure gives nulls', () => {
    expect(answerRow({ ...base, completion: { usage: completion.usage, isFallback: false } })).toMatchObject({ model: CHAT_MODEL, failure_mode: null, error_detail: null });
  });

  it('discord_message_id is a column only when the surface names one, null included', () => {
    expect(answerRow(base)).not.toHaveProperty('discord_message_id');
    expect(answerRow({ ...base, discordMessageId: null })).toHaveProperty('discord_message_id', null);
    expect(Object.keys(answerRow({ ...base, discordMessageId: 'm2' })).at(-1)).toBe('discord_message_id');
  });
});
