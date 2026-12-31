// US-15 AC70: a Discord turn from the message to the database. The bot, the classifier, the router, the answer
// call and the row builders are the real ones; the Discord client, the model and the database are fakes. Each
// kind of turn pins every column of every row, and every alert, so an answer field that starts or stops
// travelling to the database fails here.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const edge = vi.hoisted(() => ({
  listeners: new Map<string, (message: unknown) => void>(),
  model: vi.fn(), capture: vi.fn(), captureMessage: vi.fn(),
  recent: null as { id: string } | null,
  history: [] as Array<Record<string, unknown>>,
  writes: [] as Array<{ op: string; table: string; row: Record<string, unknown> }>,
}));
vi.mock('discord.js', () => ({
  Client: class {
    user = { id: 'bot' };
    once() {}
    on(event: string, callback: (message: unknown) => void) { edge.listeners.set(event, callback); }
    login() { return Promise.resolve(); }
    destroy() {}
  },
  Events: { MessageCreate: 'message', ClientReady: 'ready', Error: 'error' },
  GatewayIntentBits: {}, Partials: {},
}));
vi.mock('@sentry/react-router', () => ({ captureException: edge.capture, captureMessage: edge.captureMessage }));
vi.mock('./anthropic.server', async (original) => ({ ...await original<typeof import('./anthropic.server')>(), callAnthropicWithUsage: edge.model }));
// The masters and the article loader are fakes, so the pins do not follow the library's content.
vi.mock('./router-view', async (original) => ({ ...await original<typeof import('./router-view')>(),
  preferMasters: (handles: string[]) => (handles.length ? { handles: ['a-master'], replaced: handles } : { handles: [], replaced: [] }) }));
vi.mock('./chat.server', async (original) => ({ ...await original<typeof import('./chat.server')>(),
  loadMatchedArticlesFromHandles: (handles: string[]) => (handles.length ? { content: 'article', titles: [], skipped: [], reduced: handles } : null) }));
vi.mock('./chat-dedup.server', () => ({ claimChatTurn: async () => ({ kind: 'run', release: () => undefined }) }));
vi.mock('./cron-helpers.server', () => ({ sleep: async () => undefined }));
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: {
  from: (table: string) => {
    let data: unknown = table === 'chat_messages' ? edge.history : [];
    const query: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'gte', 'order', 'limit']) query[m] = () => query;
    for (const op of ['insert', 'update']) query[op] = (row: Record<string, unknown>) => { edge.writes.push({ op, table, row }); data = null; return query; };
    query.maybeSingle = async () => ({ data: edge.recent, error: null });
    query.single = async () => ({ data: { id: 'conv-new' }, error: null });
    query.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(ok);
    return query;
  },
} }));

import { loadBlogIndex } from './blog-index.server';
import { ROUTER_VERSION } from './chat-router.server';
import { FALLBACK_RESPONSE } from './chat.server';
import { CHAT_MODEL, refusalLine } from '../../packages/health-core/src/models';

const PICK = loadBlogIndex()[0].handle;
const QUESTION = 'Is a synthetic question fine?';
const LONG = `${'alphaword '.repeat(150).trimEnd()}\n\n${'bravoword '.repeat(150).trimEnd()}`;
const usage = (n: number) => ({ inputTokens: n, outputTokens: n + 1, cacheCreationTokens: n + 2, cacheReadTokens: n + 3 });
const says = (content: string, n: number, more = {}) => ({ content, usage: usage(n), contentBlocks: [], stopReason: 'end_turn', ...more });

/** What the fake model answers to each of the three calls. An Error is thrown. */
type Turn = { label: string; router?: unknown; answer?: unknown };
function modelAnswers({ label, router = says(JSON.stringify({ handles: [PICK] }), 100), answer = says('An answer.', 10) }: Turn) {
  edge.model.mockImplementation(async (body: { messages: Array<{ content: string }> }) => {
    const text = body.messages.at(-1)!.content;
    const out = text.endsWith('Classification:') ? says(label, 1) : text.includes('Current query: ') ? router : answer;
    if (out instanceof Error) throw out;
    return out;
  });
}

let stop: () => void;
beforeAll(async () => {
  for (const [key, value] of Object.entries({ DISCORD_BOT_TOKEN: 'synthetic', DISCORD_FORCE_START: 'true', DISCORD_SERVER_ID: 'guild',
    DISCORD_BOT_PROFILE_ID: 'bot-profile', DISCORD_DEDICATED_AI_CHANNEL_ID: 'ai', DISCORD_EXCLUDED_CHANNEL_IDS: 'blocked' })) vi.stubEnv(key, value);
  stop = (await import('./discord-bot.server')).stopDiscordBot;
});
afterAll(() => { stop(); vi.unstubAllEnvs(); });
beforeEach(() => {
  vi.clearAllMocks(); edge.writes = []; edge.recent = null; edge.history = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

let author = 0;
async function deliver(turn: Turn, secondPartFails = false) {
  modelAnswers(turn);
  const sent = { reply: 0 };
  edge.listeners.get('message')!({ id: 'm1', author: { id: `u${++author}`, bot: false }, guild: { id: 'guild' }, system: false, content: QUESTION, channelId: 'ai',
    mentions: { everyone: false, users: new Set<string>() }, reference: null,
    channel: { isThread: () => false, isTextBased: () => true, send: async () => { if (secondPartFails) throw new Error('synthetic'); return { id: 'm3' }; } },
    reply: async () => ({ id: `reply-${++sent.reply}` }) });
  await vi.waitFor(() => expect(edge.writes.map((w) => w.table)).toContain('chat_match_events'), { timeout: 20_000 });
  await new Promise((r) => setTimeout(r, 0));
  return edge.writes;
}
/** The first argument and the tags of every alert, in order. */
const alerts = () => [...edge.capture.mock.calls, ...edge.captureMessage.mock.calls]
  .map(([what, how]) => [what instanceof Error ? what.message : what, (how as { tags: Record<string, unknown> }).tags]);

const NOT_RUN = {
  matched_handles: [], router_version: null, router_latency_ms: null, router_cache_hit: null, router_input_tokens: null,
  router_cache_read_tokens: null, router_output_tokens: null, router_raw: null, router_error: null,
};
const RAN = { ...NOT_RUN, matched_handles: [PICK], router_version: ROUTER_VERSION, router_latency_ms: expect.any(Number), router_cache_hit: true,
  router_input_tokens: 100, router_cache_read_tokens: 103, router_output_tokens: 101 };
const MASTERS = { replaced: [PICK], reduced: ['a-master'] };

/** Every write of a turn: `answer` and `event` name what differs from an ordinary answer to a greeting. */
function rows(answer: Record<string, unknown> | null, event: Record<string, unknown>, context: Record<string, unknown> = {}, known?: string) {
  const conversation_id = known ?? (answer ? 'conv-new' : null);
  const id = edge.writes.find((w) => w.row.role === 'assistant')?.row.id ?? null;
  const base = { conversation_id, user_id: 'bot-profile' };
  return [
    ...(answer && !known ? [{ op: 'insert', table: 'chat_conversations', row: { user_id: 'bot-profile', title: QUESTION, platform: 'discord', external_id: `u${author}` } }] : []),
    ...(answer ? [
      { op: 'insert', table: 'chat_messages', row: { ...base, role: 'user', content: QUESTION, discord_message_id: 'm1' } },
      { op: 'insert', table: 'chat_messages', row: { ...base, id, role: 'assistant', content: 'An answer.', input_tokens: 10, output_tokens: 11, model: CHAT_MODEL,
        is_fallback: false, failure_mode: null, error_detail: null, discord_message_id: 'reply-1', ...answer } },
    ] : []),
    { op: 'insert', table: 'chat_match_events', row: { ...base, message_id: id, message: QUESTION, router_context: { platform: 'discord', first: null, recent: [], ...context },
      ...NOT_RUN, classification: 'GREETING', router_skipped: true, is_fallback: false, failure_mode: null, ...event } },
    ...(answer ? [{ op: 'update', table: 'chat_conversations', row: { updated_at: expect.any(String) } }] : []),
  ];
}

describe('US-15 AC70: every column a Discord turn stores, by kind of turn', () => {
  const discord = { feature: 'chat', platform: 'discord' };
  const failed = { is_fallback: true, failure_mode: 'api-error' };
  const cases: Array<[string, Turn, () => unknown[], unknown[]]> = [
    ['answered, with the router', { label: 'ROUTE' },
      () => rows({}, { ...RAN, classification: 'ROUTE', router_skipped: false }, MASTERS), []],
    ['answered, the router failed', { label: 'ROUTE', router: new Error('synthetic router error') },
      () => rows({}, { ...RAN, matched_handles: [], router_cache_hit: false, router_input_tokens: 0, router_cache_read_tokens: 0, router_output_tokens: 0,
        router_error: 'synthetic router error', classification: 'ROUTE', router_skipped: false }),
      [['Router: request or output failure', { ...discord, subsystem: 'router' }]]],
    ['a greeting: no router', { label: 'GREETING' }, () => rows({}, {}), []],
    ['spam: the event alone', { label: 'SPAM' }, () => rows(null, { classification: 'SPAM' }), []],
    ['a word that is no label: the router runs', { label: 'PROMOTION' },
      () => rows({}, { ...RAN, classification: 'ERROR', router_skipped: false }, MASTERS),
      [['Chat classifier: unparseable output', { feature: 'chat', subsystem: 'classifier' }]]],
    ['refused', { label: 'GREETING', answer: says('', 10, { stopReason: 'refusal', refusalCategory: 'cyber' }) },
      () => rows({ content: refusalLine('cyber'), failure_mode: 'refusal' }, { failure_mode: 'refusal' }),
      [['Chat: main-LLM refusal', { ...discord, subsystem: 'main-llm', stopReason: 'refusal', refusalCategory: 'cyber' }]]],
    ['an empty answer', { label: 'GREETING', answer: says('', 10) },
      () => rows({ content: FALLBACK_RESPONSE, is_fallback: true, failure_mode: 'empty-response' }, { is_fallback: true, failure_mode: 'empty-response' }),
      [['Chat: main-LLM fallback (empty-response)', { ...discord, subsystem: 'main-llm', failureMode: 'empty-response' }]]],
    ['the answer call failed', { label: 'GREETING', answer: new Error('synthetic API error') },
      () => rows({ content: FALLBACK_RESPONSE, input_tokens: 0, output_tokens: 0, ...failed, error_detail: 'synthetic API error' }, failed),
      [['Chat: main-LLM API failure (other)', { ...discord, subsystem: 'main-llm', failureMode: 'api-error', errorKind: 'other' }]]],
  ];
  it.each(cases)('%s', async (_name, turn, expected, alerted) => {
    expect(await deliver(turn)).toEqual(expected());
    expect(alerts()).toEqual(alerted);
  });

  it('part sent: the part that went out, marked partial', async () => {
    const writes = await deliver({ label: 'GREETING', answer: says(LONG, 10) }, true);
    expect(writes).toEqual(rows({ content: LONG.split('\n\n')[0], failure_mode: 'partial' }, { failure_mode: 'partial' }));
    expect(alerts()).toEqual([['Discord: chunk send failed', { platform: 'discord', subsystem: 'send', chunk: 'later', code: 'Error' }]]);
  });

  it('a later turn: the earlier questions are on the event, and the known conversation is used', async () => {
    edge.recent = { id: 'conv-old' };
    edge.history = ['Second question', 'First answer', 'First question'].map((content, i) => ({ role: i === 1 ? 'assistant' : 'user', content, created_at: '2026-01-01T00:00:00Z', is_fallback: false, failure_mode: null }));
    expect(await deliver({ label: 'GREETING' })).toEqual(rows({}, {}, { first: 'First question', recent: ['First question', 'Second question'] }, 'conv-old'));
    expect(alerts()).toEqual([]);
  });
});
