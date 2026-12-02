// US-15 AC85: Discord's view of history as the router reads it, driven through
// the bot's real message handler. Only Discord, the database and the model
// transport are faked: the history loaders, platformChatCompletion, the
// classifier, router and answer code run unchanged. Written against the code
// before the move and passing unchanged after.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const edge = vi.hoisted(() => ({
  listeners: new Map<string, (message: unknown) => void>(),
  capture: vi.fn(), tables: {} as Record<string, Row[]>, inserts: [] as Array<{ table: string; row: Row }>,
  model: null as null | import('./chat-router-history.test-helpers').ModelFake,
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
vi.mock('@sentry/react-router', () => ({ captureException: edge.capture, captureMessage: vi.fn() }));
vi.mock('./anthropic.server', async (original) => {
  const real = await original<typeof import('./anthropic.server')>();
  const { modelFake } = await import('./chat-router-history.test-helpers');
  edge.model = modelFake();
  return { ...real, callAnthropicWithUsage: (b: Record<string, unknown>, p: string) => edge.model!.call(b, p) };
});
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: {
  from: (table: string) => {
    const filters: Array<{ column: string; op: 'eq' | 'gte'; value: unknown }> = [];
    let ordering: { column: string; ascending: boolean } | undefined;
    let cap: number | undefined;
    let write = false;
    const execute = () => {
      if (write) return { data: null, error: null };
      let rows = [...(edge.tables[table] ?? [])];
      for (const { column, op, value } of filters) rows = rows.filter(r => op === 'eq' ? r[column] === value : String(r[column]) >= String(value));
      if (ordering) { const o = ordering; rows.sort((a, b) => String(a[o.column]).localeCompare(String(b[o.column])) * (o.ascending ? 1 : -1)); }
      if (cap !== undefined) rows = rows.slice(0, cap);
      return { data: rows, error: null };
    };
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters.push({ column, op: 'eq', value }); return query; },
      gte: (column: string, value: unknown) => { filters.push({ column, op: 'gte', value }); return query; },
      lt: () => query, in: () => query, neq: () => query, is: () => query,
      order: (column: string, options: { ascending: boolean }) => { ordering = { column, ...options }; return query; },
      limit: (n: number) => { cap = n; return query; },
      maybeSingle: async () => { const r = execute(); return { ...r, data: r.data?.[0] ?? null }; },
      single: async () => ({ data: { id: 'new-synthetic' }, error: null }),
      insert: (row: Row) => { write = true; edge.inserts.push({ table, row }); return query; },
      update: () => { write = true; return query; },
      delete: () => { write = true; return query; },
      then: (resolve: (result: ReturnType<typeof execute>) => unknown) => Promise.resolve(execute()).then(resolve),
    };
    return query;
  },
} }));

import { alternating, classifierText, routerText } from './chat-router-history.test-helpers';

const NOW = '2026-10-21T12:00:00.000Z';
function stored(turns: Array<{ role: string; content: string | null }>, conversationId = 'owned') {
  return turns.map((t, i) => ({
    id: `row-${i}`, conversation_id: conversationId, ...t,
    created_at: new Date(Date.parse(NOW) - (turns.length - i) * 1000).toISOString(),
    is_fallback: false, failure_mode: null, discord_message_id: i === turns.length - 1 ? 'parent' : null,
  }));
}
interface ThreadMessage { author: { id: string; bot: boolean }; content: string; createdTimestamp: number }
function message(opts: { reply?: boolean; content?: string; thread?: ThreadMessage[] } = {}) {
  const thread = opts.thread;
  return {
    id: 'incoming', author: { id: 'author', bot: false }, guild: { id: 'guild' }, system: false,
    content: opts.content ?? 'New synthetic question', channelId: thread ? 'thread-1' : 'ai',
    mentions: { everyone: false, users: new Set<string>() },
    reference: opts.reply ? { messageId: 'parent' } : null,
    channel: {
      isThread: () => !!thread, isTextBased: () => false, ...(thread ? { parentId: 'ai' } : {}),
      messages: { fetch: vi.fn(async (arg: unknown) => typeof arg === 'string' ? { author: { id: 'bot' } }
        : new Map(thread?.map((m, i) => [`m${i}`, m]) ?? [])) },
    },
    reply: vi.fn().mockResolvedValue({ id: 'sent' }),
  };
}
async function send(incoming: ReturnType<typeof message>) {
  edge.listeners.get('message')!(incoming);
  for (let i = 0; i < 200; i++) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(edge.capture).not.toHaveBeenCalled();
  expect(incoming.reply).toHaveBeenCalledTimes(1);
}
const seen = () => ({ classifier: edge.model!.sent('classifier').at(-1), router: edge.model!.sent('router').at(-1) });
const expectSeen = (current: string, first?: string, recent: string[] = []) =>
  expect(seen()).toEqual({ classifier: classifierText(current, first, recent), router: routerText(current, first, recent) });

let stop: () => void;
beforeEach(async () => {
  vi.resetModules(); vi.useFakeTimers(); vi.setSystemTime(NOW); vi.clearAllMocks();
  edge.listeners.clear(); edge.inserts.length = 0;
  edge.tables = { chat_conversations: [{ id: 'owned', platform: 'discord', external_id: 'author', updated_at: NOW }], chat_messages: [] };
  for (const [key, value] of Object.entries({ DISCORD_BOT_TOKEN: 'synthetic', DISCORD_FORCE_START: 'true',
    DISCORD_SERVER_ID: 'guild', DISCORD_BOT_PROFILE_ID: 'synthetic',
    DISCORD_DEDICATED_AI_CHANNEL_ID: 'ai', DISCORD_EXCLUDED_CHANNEL_IDS: '',
    DISCORD_DrBradStanfield_USER_ID: '', SHOPIFY_API_SECRET: 'test-secret-good' })) vi.stubEnv(key, value);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  stop = (await import('./discord-bot.server')).stopDiscordBot;
  edge.model!.reset();
});
afterEach(() => { stop(); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('US-15 AC85: a new conversation sends the question alone, with the DISCORD purpose', async () => {
  edge.tables.chat_conversations = [];
  await send(message());
  expectSeen('New synthetic question');
  expect(edge.model!.calls.filter(c => c.kind !== 'answer').map(c => [c.kind, c.purpose])).toEqual([['classifier', 'DISCORD'], ['router', 'DISCORD']]);
});

it.each([false, true])('US-15 AC85: a stored conversation sends its first and last three user turns of the newest 20 rows (reply=%s)', async (reply) => {
  edge.tables.chat_messages = stored(alternating(24)).reverse();
  await send(message({ reply }));
  expectSeen('New synthetic question', 'Turn 4', ['Turn 18', 'Turn 20', 'Turn 22']);
});

it('US-15 AC85: the newest 20 rows may open on an answer; the router reads only the user turns', async () => {
  edge.tables.chat_messages = stored([{ role: 'user', content: 'Oldest' }, ...Array.from({ length: 20 }, (_, i) => ({ role: i % 2 === 0 ? 'assistant' : 'user', content: `Row ${i}` }))]);
  await send(message({ reply: true }));
  expectSeen('New synthetic question', 'Row 1', ['Row 15', 'Row 17', 'Row 19']);
});

it('US-15 AC85: a purged row is left out, and each turn reaches the router at 2,000 characters', async () => {
  edge.tables.chat_messages = stored([{ role: 'user', content: null }, { role: 'assistant', content: null },
    { role: 'user', content: 'q'.repeat(2500) }, { role: 'assistant', content: 'ok' }]);
  await send(message({ reply: true, content: `${'z'.repeat(2100)}` }));
  expectSeen('z'.repeat(2000), 'q'.repeat(2000), ['q'.repeat(2000)]);
});

// US-15 AC91 (flips AC85's thread row on purpose; Brad 2 Dec): in a thread the router reads the
// thread opener, then the asker's own messages; another member's later message is left out.
const at = (n: number) => Date.parse(NOW) - (10 - n) * 1000;
const twoMemberThread = (): ThreadMessage[] => [
  { author: { id: 'someone-else', bot: false }, content: 'Thread opener from another member', createdTimestamp: at(1) },
  { author: { id: 'bot', bot: true }, content: 'An answer', createdTimestamp: at(2) },
  { author: { id: 'other-bot', bot: true }, content: 'A different bot', createdTimestamp: at(3) },
  { author: { id: 'author', bot: false }, content: 'My first question', createdTimestamp: at(5) },
  { author: { id: 'author', bot: false }, content: '', createdTimestamp: at(6) },
  { author: { id: 'someone-else', bot: false }, content: 'A side remark', createdTimestamp: at(4) },
  { author: { id: 'author', bot: false }, content: 'My second question', createdTimestamp: at(7) },
];

it('US-15 AC91: in a thread another member opened, the router reads the opener, then the asker\'s own messages; that member\'s mid-thread message is left out', async () => {
  await send(message({ thread: twoMemberThread() }));
  expectSeen('New synthetic question', 'Thread opener from another member',
    ['Thread opener from another member', 'My first question', 'My second question']);
});

it('US-15 AC91: in a thread the asker opened, the opener reaches the router once', async () => {
  await send(message({ thread: [
    { author: { id: 'author', bot: false }, content: 'My opener', createdTimestamp: at(1) },
    { author: { id: 'bot', bot: true }, content: 'An answer', createdTimestamp: at(2) },
    { author: { id: 'someone-else', bot: false }, content: 'A side remark', createdTimestamp: at(3) },
    { author: { id: 'author', bot: false }, content: 'My follow-up', createdTimestamp: at(4) },
  ] }));
  expectSeen('New synthetic question', 'My opener', ['My opener', 'My follow-up']);
});

it('US-15 AC91: a thread whose only earlier person message is another member\'s opener gives the router that opener', async () => {
  await send(message({ thread: [
    { author: { id: 'someone-else', bot: false }, content: 'Thread opener from another member', createdTimestamp: at(1) },
    { author: { id: 'bot', bot: true }, content: 'An answer', createdTimestamp: at(2) },
  ] }));
  expectSeen('New synthetic question', 'Thread opener from another member', ['Thread opener from another member']);
});

it('US-15 AC91: when the earliest fetched message is the bot\'s own, nothing stands in for the opener; the router reads the asker\'s turns only', async () => {
  await send(message({ thread: [
    { author: { id: 'bot', bot: true }, content: 'Earlier bot answer', createdTimestamp: at(1) },
    { author: { id: 'someone-else', bot: false }, content: 'Other member message', createdTimestamp: at(2) },
    { author: { id: 'author', bot: false }, content: 'My question', createdTimestamp: at(3) },
  ] }));
  expectSeen('New synthetic question', 'My question', ['My question']);
});

it('US-15 AC91: the answer still reads the whole thread, every member a user turn, other bots left out, as on main', async () => {
  await send(message({ thread: twoMemberThread() }));
  const answers = edge.model!.calls.filter(c => c.kind === 'answer');
  expect(answers).toHaveLength(1);
  expect(answers[0].body.messages).toMatchInlineSnapshot(`
    [
      {
        "content": "Thread opener from another member",
        "role": "user",
      },
      {
        "content": "An answer",
        "role": "assistant",
      },
      {
        "content": "A side remark",
        "role": "user",
      },
      {
        "content": "My first question",
        "role": "user",
      },
      {
        "content": "My second question",
        "role": "user",
      },
      {
        "content": "New synthetic question",
        "role": "user",
      },
    ]
  `);
});

// US-15 AC87: the stored match row carries the router's view the turn was routed
// on (first and recent, each cut at 500 characters) and the question as sent.
// Pinned against main before the view was computed once.
const matchRow = () => {
  const rows = edge.inserts.filter(i => i.table === 'chat_match_events').map(i => i.row as { message: string; router_context: { first: string | null; recent: string[] } });
  expect(rows).toHaveLength(1);
  return { message: rows[0].message, first: rows[0].router_context.first, recent: rows[0].router_context.recent };
};

it('US-15 AC87: a new conversation stores no context', async () => {
  edge.tables.chat_conversations = [];
  await send(message());
  expect(matchRow()).toEqual({ message: 'New synthetic question', first: null, recent: [] });
});

it('US-15 AC87: a stored conversation stores the first and last three user turns of the newest 20 rows', async () => {
  edge.tables.chat_messages = stored(alternating(24)).reverse();
  await send(message({ reply: true }));
  expect(matchRow()).toEqual({ message: 'New synthetic question', first: 'Turn 4', recent: ['Turn 18', 'Turn 20', 'Turn 22'] });
});

it('US-15 AC87: each stored context turn is cut at 500 characters, control characters as spaces; the match row\'s question is cut the same way, the question row keeps the message as the bot read it', async () => {
  edge.tables.chat_messages = stored([{ role: 'user', content: `a\tb${'q'.repeat(2500)}` }, { role: 'assistant', content: 'ok' }]);
  await send(message({ reply: true, content: `line one\nline two\u0007bell ${'z'.repeat(2100)}` }));
  const cut = `a b${'q'.repeat(497)}`;
  const row = matchRow();
  expect({ first: row.first, recent: row.recent }).toEqual({ first: cut, recent: [cut] });
  expect(row.message).toBe(`line one line two bell ${'z'.repeat(2100)}`.slice(0, 500));
  // The stored question row keeps the message as the bot read it, not the router's copy: whitespace
  // collapsed by the mention strip, a control character kept, cut at Discord's 2,000.
  const userRows = edge.inserts.filter(i => i.table === 'chat_messages' && i.row.role === 'user').map(i => i.row.content);
  expect(userRows).toEqual([`line one line two\u0007bell ${'z'.repeat(2100)}`.slice(0, 2000)]);
});

it('US-15 AC91 (flips AC87\'s thread row on purpose): a thread stores the opener, then the asker\'s own messages, as the router read it', async () => {
  await send(message({ thread: [
    { author: { id: 'someone-else', bot: false }, content: 'Opener', createdTimestamp: at(1) },
    { author: { id: 'bot', bot: true }, content: 'An answer', createdTimestamp: at(2) },
    { author: { id: 'someone-else', bot: false }, content: 'Theirs', createdTimestamp: at(3) },
    { author: { id: 'author', bot: false }, content: 'Mine', createdTimestamp: at(4) },
  ] }));
  expect(matchRow()).toEqual({ message: 'New synthetic question', first: 'Opener', recent: ['Opener', 'Mine'] });
});

it('US-15 AC87: a spam turn sends nothing and still stores its context', async () => {
  edge.tables.chat_messages = stored(alternating(4)).reverse();
  edge.model!.classifierSays = 'SPAM';
  const incoming = message({ reply: true });
  edge.listeners.get('message')!(incoming);
  for (let i = 0; i < 200; i++) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(incoming.reply).not.toHaveBeenCalled();
  expect(edge.capture).not.toHaveBeenCalled();
  expect(matchRow()).toEqual({ message: 'New synthetic question', first: 'Turn 0', recent: ['Turn 0', 'Turn 2'] });
});
