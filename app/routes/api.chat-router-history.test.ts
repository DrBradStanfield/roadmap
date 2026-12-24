import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

// US-15 AC85: the router's view of history, pinned per surface. Which earlier
// turns each surface hands the classifier and router, in what order, with what
// roles and how many characters each. Written against the per-surface copies
// before they became one call, and passing unchanged after. Only the model
// transport is faked: the real classifier, router and answer code build every
// request. Discord's own pins are in app/lib/discord-bot.router-history.test.ts.

const mocks = vi.hoisted(() => ({ from: vi.fn(), auth: vi.fn(), stored: [] as Array<Record<string, unknown>> }));
const fake = vi.hoisted(() => ({ ref: null as null | import('../lib/chat-router-history.test-helpers').ModelFake }));
vi.mock('../lib/anthropic.server', async (original) => {
  const real = await original<typeof import('../lib/anthropic.server')>();
  const { modelFake } = await import('../lib/chat-router-history.test-helpers');
  fake.ref = modelFake();
  return { ...real, callAnthropicWithUsage: (b: Record<string, unknown>, p: string) => fake.ref!.call(b, p),
    streamAnthropicWithUsage: (b: Record<string, unknown>, e: (x: { type: 'text'; text: string }) => void, p: string) => fake.ref!.stream(b, e, p) };
});
vi.mock('../lib/route-helpers.server', async (original) => ({
  ...await original<typeof import('../lib/route-helpers.server')>(), getAuthenticatedUser: mocks.auth,
}));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
vi.mock('../lib/supabase-identity.server', async (o) => ({ ...await o<object>(), logAudit: vi.fn() }));
vi.mock('../lib/supabase-guest.server', async (o) => ({ ...await o<object>(),
  getOrCreateGuestSession: vi.fn(async () => ({ sessionId: '87654321-4321-4321-8321-cba987654321', sessionToken: 'tok' })) }));
vi.mock('../lib/supabase-client.server', async (o) => ({ ...await o<object>(), createUserClient: vi.fn(() => ({ from: mocks.from })) }));
vi.mock('@sentry/react-router', async (original) => ({ ...await original<object>(), captureMessage: vi.fn(), captureException: vi.fn() }));

import { action } from './api.chat';
import { runPipeline, buildThreadHistory, buildRouterThreadHistory } from '../lib/youtube-bot-pipeline.server';
import { alternating, classifierText, routerText } from '../lib/chat-router-history.test-helpers';

const id = '12345678-1234-4234-8234-123456789abc';
const model = () => fake.ref!;

beforeEach(() => {
  model().reset();
  mocks.stored = [];
  mocks.auth.mockResolvedValue({ client: { from: mocks.from }, userId: id, customerId: null, admin: null });
  mocks.from.mockReset().mockImplementation((table: string) => {
    const query: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order', 'limit', 'update', 'delete', 'insert']) query[m] = () => query;
    let newestFirst = false; query.order = (key: string, o: { ascending: boolean }) => { newestFirst ||= key === 'created_at' && !o.ascending; return query; };
    query.single = async () => ({ data: { id }, error: null });
    query.maybeSingle = async () => ({ data: { id }, error: null });
    query.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: table === 'chat_messages' ? (newestFirst ? [...mocks.stored].reverse() : mocks.stored) : [], error: null }).then(resolve);
    return query;
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

type Turn = { role: string; content: unknown; is_fallback?: boolean; failure_mode?: string };
type WebPath = 'widget' | 'app' | 'stream' | 'saved';
const APP = { [Symbol.for('roadmap.us52.app-attested')]: true };

/** One web turn on the named path; the saved-chat path reads `history` as its stored rows. */
async function web(path: WebPath, message: string, history: Turn[] = [], extra: Record<string, unknown> = {}): Promise<void> {
  if (path === 'saved') mocks.stored = history.map((t, i) => ({ created_at: `2026-12-01T00:00:${String(i).padStart(2, '0')}Z`, is_fallback: false, failure_mode: null, ...t }));
  const body = path === 'saved' ? { message, conversationId: id, ...extra }
    : { message, history, ...(path === 'app' ? {} : { localFirst: true }), ...(path === 'stream' ? { stream: true } : {}), ...extra };
  const request = new Request('https://drstanfield.com/api/chat?logged_in_customer_id=123', {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
  });
  const res = await action({ request, params: {}, ...(path === 'app' ? { context: APP } : {}) } as Parameters<typeof action>[0]);
  expect(res.status).toBe(200);
  await res.text();
  await new Promise((resolve) => setImmediate(resolve));
}

/** What the classifier and router were sent on the last turn. */
const seen = () => ({ classifier: model().sent('classifier').at(-1), router: model().sent('router').at(-1) });
const expectSeen = (current: string, first?: string, recent: string[] = []) =>
  expect(seen()).toEqual({ classifier: classifierText(current, first, recent), router: routerText(current, first, recent) });

const ALL: WebPath[] = ['widget', 'app', 'stream', 'saved'];

describe('US-15 AC85: the web chat hands the router the first and last three user turns, oldest first', () => {
  it.each(ALL)('%s: an empty history sends the question alone', async (path) => {
    await web(path, 'Is creatine safe?');
    expectSeen('Is creatine safe?');
  });

  it.each(ALL)('%s: assistant turns are left out; first user turn, then the last three, oldest first', async (path) => {
    await web(path, 'And for women?', alternating(10));
    expectSeen('And for women?', 'Turn 0', ['Turn 4', 'Turn 6', 'Turn 8']);
  });

  it.each(ALL)('%s: one earlier user turn is both the first and the only recent turn', async (path) => {
    await web(path, 'Why?', [{ role: 'user', content: 'Is fish oil worth it?' }, { role: 'assistant', content: 'It may help some people.' }]);
    expectSeen('Why?', 'Is fish oil worth it?', ['Is fish oil worth it?']);
  });

  it('widget, app and stream read the last 20 messages; the saved chat reads its newest 200 rows and its first question', async () => {
    const long = alternating(24);
    for (const path of ['widget', 'app', 'stream'] as const) {
      await web(path, 'Next?', long);
      expectSeen('Next?', 'Turn 4', ['Turn 18', 'Turn 20', 'Turn 22']);
    }
    await web('saved', 'Next?', long);
    expectSeen('Next?', 'Turn 0', ['Turn 18', 'Turn 20', 'Turn 22']);
  });

  it.each(ALL)('%s: a history that opens on an assistant turn starts at the first user turn', async (path) => {
    await web(path, 'Go on', [{ role: 'assistant', content: 'Hello there' }, ...alternating(4, 'Later')]);
    expectSeen('Go on', 'Later 0', ['Later 0', 'Later 2']);
  });

  it('each earlier turn reaches the router at 2,000 characters at most; the widget first cuts it at 8,000', async () => {
    const big = `${'a'.repeat(1999)}\u0007${'b'.repeat(9000)}`;
    const cut = `${'a'.repeat(1999)} `;
    for (const path of ALL) {
      await web(path, 'Summarise', [{ role: 'user', content: big }, { role: 'assistant', content: 'ok' }]);
      expectSeen('Summarise', cut, [cut]);
    }
  });

  it('the question itself is cut at 2,000 characters for the router, control characters as spaces', async () => {
    const question = `Line one\nline two ${'x'.repeat(3000)}`;
    await web('widget', question);
    const cut = `Line one line two ${'x'.repeat(3000)}`.slice(0, 2000);
    expectSeen(cut);
  });

  it('widget: a turn with an edit proposal keeps its user side; a non-text turn (a tool result) is dropped', async () => {
    const history: Turn[] = [
      { role: 'user', content: 'My LDL is 3.2' },
      { role: 'assistant', content: 'I can add that to your form. Press Confirm to apply it.' },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'applied' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'propose_edits', input: {} }] },
      { role: 'user', content: '' },
      { role: 'user', content: 'What does that mean?' },
      { role: 'assistant', content: 'It is in range.' },
    ];
    for (const path of ['widget', 'app', 'stream'] as const) {
      await web(path, 'Should I worry?', history);
      expectSeen('Should I worry?', 'My LDL is 3.2', ['My LDL is 3.2', 'What does that mean?']);
    }
  });

  it('saved chat: a purged row is left out; a question whose answer failed still counts', async () => {
    const history: Turn[] = [
      { role: 'user', content: null }, { role: 'assistant', content: null },
      { role: 'user', content: 'Is magnesium safe?' }, { role: 'assistant', content: 'Something went wrong.', is_fallback: true, failure_mode: 'api-error' },
      { role: 'user', content: 'Try again' },
    ];
    await web('saved', 'Thanks', history);
    expectSeen('Thanks', 'Is magnesium safe?', ['Is magnesium safe?', 'Try again']);
  });

  it.each(['widget', 'stream'] as const)('%s: the open article is not part of the router\'s history', async (path) => {
    const history = alternating(4);
    await web(path, 'What dose?', history);
    const without = seen();
    await web(path, 'What dose?', history, { articleHandle: 'vitamin-d-supplements-benefits-forms-dosing-and-side-effects' });
    expect(seen()).toEqual(without);
    expectSeen('What dose?', 'Turn 0', ['Turn 0', 'Turn 2']);
  });

  it('every web path asks the classifier and router once each, with the CHAT purpose', async () => {
    for (const path of ALL) {
      model().reset();
      await web(path, 'Is creatine safe?', alternating(2));
      expect(model().calls.filter(c => c.kind !== 'answer').map(c => [c.kind, c.purpose])).toEqual([['classifier', 'CHAT'], ['router', 'CHAT']]);
    }
  });
});

describe('US-15 AC85: YouTube hands the router the parent comment and the asker\'s own earlier replies', () => {
  const entry = { title: 'Video post', handle: 'creatine-supplements-benefits-forms-dosing-and-side-effects', url: 'u', tags: [], publishedAt: '2025-03-12T00:00:00Z' };
  const reply = (id: string, author: string, text: string) => ({ id, authorChannelId: author, authorDisplayName: author.toUpperCase(), text, publishedAt: '2026-11-26T00:00:00Z' });
  const BOT = 'bot-channel';

  /** The tick's own composition for a follow-up (youtube-bot.server.ts processFollowUps). */
  async function followUp(parent: string, replies: ReturnType<typeof reply>[], candidate: ReturnType<typeof reply>) {
    const thread = { topLevelCommentId: 'c1', videoId: 'vid1', authorDisplayName: candidate.authorDisplayName, authorChannelId: candidate.authorChannelId, text: candidate.text, publishedAt: candidate.publishedAt };
    const all = [...replies, candidate];
    await runPipeline(thread, entry, 'The video body.', buildThreadHistory({ author: 'Parent', text: parent }, all, BOT, candidate.id), buildRouterThreadHistory(parent, all, candidate));
  }

  it('the comment reaches the classifier and router as written: no trim, an inner newline as a space', async () => {
    const thread = { topLevelCommentId: 'c1', videoId: 'vid1', authorDisplayName: 'V', authorChannelId: 'v', text: '  Does creatine help?\nReally?  ', publishedAt: '2026-11-26T00:00:00Z' };
    await runPipeline(thread, entry, 'The video body.');
    expectSeen('  Does creatine help? Really?  ');
  });

  it('a top-level comment sends the comment alone; the video post is not part of the history', async () => {
    const thread = { topLevelCommentId: 'c1', videoId: 'vid1', authorDisplayName: 'V', authorChannelId: 'v', text: 'Does creatine help older adults?', publishedAt: '2026-11-26T00:00:00Z' };
    await runPipeline(thread, entry, 'The video body.');
    expectSeen('Does creatine help older adults?');
    expect(model().calls.filter(c => c.kind !== 'answer').map(c => c.purpose)).toEqual(['YOUTUBE', 'YOUTUBE']);
  });

  it('a follow-up: the parent comment first, then only the asker\'s own replies, no name prefix', async () => {
    const replies = [
      reply('r1', BOT, 'Thanks for asking.'),
      reply('r2', 'asker', 'What dose did the study use?'),
      reply('r3', 'other', 'I take 5 g a day.'),
      reply('r4', BOT, 'Most studies used 3 to 5 g.'),
      reply('r5', 'asker', 'Is that for women too?'),
    ];
    await followUp('Does creatine help older adults?', replies, reply('r6', 'asker', 'And with kidney disease?'));
    expectSeen('And with kidney disease?', 'Does creatine help older adults?',
      ['Does creatine help older adults?', 'What dose did the study use?', 'Is that for women too?']);
    // The answer still reads the whole thread, others' and the bot's replies included, name-prefixed.
    const answer = model().calls.find(c => c.kind === 'answer')!.body.messages as Array<{ role: string; content: string }>;
    expect(answer.map(m => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'user']);
    expect(answer[2].content).toBe('ASKER: What dose did the study use?\n\nOTHER: I take 5 g a day.');
  });

  it('a follow-up by the parent\'s own author: the parent counts once as the first turn and once as recent', async () => {
    const replies = [reply('r1', BOT, 'Thanks.'), reply('r2', 'asker', 'One'), reply('r3', 'asker', 'Two'), reply('r4', 'asker', 'Three'), reply('r5', 'asker', 'Four')];
    await followUp('Parent text', replies, reply('r6', 'asker', 'Five?'));
    expectSeen('Five?', 'Parent text', ['Two', 'Three', 'Four']);
  });

  it('a long parent comment reaches the router at 2,000 characters', async () => {
    const parent = 'p'.repeat(5000);
    await followUp(parent, [reply('r1', BOT, 'Thanks.')], reply('r2', 'asker', 'Why?'));
    expectSeen('Why?', 'p'.repeat(2000), ['p'.repeat(2000)]);
  });
});
