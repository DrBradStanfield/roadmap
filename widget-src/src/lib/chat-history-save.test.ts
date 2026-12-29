/**
 * US-15 AC89: both web transports save a turn through one helper (chat-history-save.ts), which hands the chat
 * every change the session's answer carries, under the reply's one id. Synthetic store and replies; no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveChange } from '@roadmap/health-core/chat-save';

const sentry = vi.hoisted(() => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('@sentry/react', () => sentry);
vi.mock('./sentry', () => ({ Sentry: sentry }));
const h = vi.hoisted(() => ({
  store: null as null | Record<string, ReturnType<typeof vi.fn>>,
  layer: true,
  erase: 'erase-1',
  /** Runs as the reply comes back, before the save. */
  onAnswer: () => {},
}));
vi.mock('./chat-history-access', () => ({
  getChatHistory: () => Promise.resolve(h.store),
  askChatHistory: () => Promise.resolve({ store: h.store, askedMarks: [] }),
  hasChatHistoryLayer: () => h.layer,
}));
vi.mock('./chat-erase', () => ({ chatAskedUnder: () => h.erase, recordEraseIn: (e: string) => e }));
vi.mock('./build-flags', () => ({ LOCAL_FIRST: true, SHOPIFY_SURFACE: true }));
vi.mock('./byok-anthropic', () => ({
  ByokAnthropicError: class ByokAnthropicError extends Error {},
  callAnthropicDirectRaw: async () => { h.onAnswer(); return { text: 'synthetic answer', blocks: [] }; },
}));

import { StorageError } from '@roadmap/health-core/adapter';
import { ChatSession } from '@roadmap/health-core/chat-session';
import { MemoryAdapter } from '@roadmap/health-core/memory-adapter';
import { sendMessage as sendWebsite } from './chat-api';
import { sendMessage as sendPages } from './byok-chat';

function fakeStore() {
  return {
    recordExchange: vi.fn(async (_exchange: object): Promise<SaveChange[] | 'closed'> => []),
    heldChanges: vi.fn((): SaveChange[] => []),
    eraseMarks: vi.fn(() => []),
    getMessages: vi.fn(() => []),
    listConversations: vi.fn(() => []),
  };
}
let store: ReturnType<typeof fakeStore>;

beforeEach(() => {
  store = fakeStore();
  h.store = store;
  h.layer = true;
  h.erase = 'erase-1';
  h.onAnswer = () => {};
  const keys = new Map([['hr_anthropic_key', 'sk-ant-synthetic']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => keys.get(k) ?? null, setItem: (k: string, v: string) => void keys.set(k, v), removeItem: (k: string) => void keys.delete(k) });
  vi.stubGlobal('fetch', vi.fn(async () => {
    h.onAnswer();
    return new Response(JSON.stringify({ success: true, conversationId: 'c1', messageId: null, content: 'synthetic answer' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

const ID = 'assistant-n1';

describe.each([
  ['website chat (chat-api)', sendWebsite],
  ['Pages chat (byok-chat)', sendPages],
])('US-15 AC89: %s', (_name, send) => {
  const ask = () => send('SYNTHETIC_Q', null, null, [], () => {}, false, ID);

  it('saves the reply under the id the screen gives it, and the result names it so', async () => {
    const { result, saved } = await ask();
    await saved;
    expect(store.recordExchange).toHaveBeenCalledOnce();
    expect(store.recordExchange.mock.calls[0][0]).toMatchObject({ assistantMessageId: ID });
    expect(result?.messageId).toBe(ID);
  });

  it('hands over every change the answer carries, another reply\'s included', async () => {
    const changes: SaveChange[] = [{ id: 'earlier', state: 'saved' }, { id: ID, state: 'saved' }];
    store.recordExchange.mockResolvedValueOnce(changes);
    expect(await (await ask()).saved).toEqual(changes);
  });

  it('US-15 marks only the unanswered reply uncertain', async () => {
    store.recordExchange.mockRejectedValueOnce(Object.assign(new Error(), { outcome: 'may-have-landed' }));
    store.heldChanges.mockReturnValueOnce([{ id: 'before', state: 'saved' }, { id: ID, state: 'held' }, { id: 'later', state: 'held' }]);
    expect(await (await ask()).saved).toEqual([{ id: 'before', state: 'saved' }, { id: ID, state: 'unknown' }, { id: 'later', state: 'held' }]);
    store.recordExchange.mockRejectedValueOnce(Object.assign(new Error(), { outcome: 'may-have-landed' }));
    store.heldChanges.mockReturnValueOnce([{ id: 'gone', state: 'lost' }, { id: 'earlier', state: 'held' }]);
    expect(await (await ask()).saved, 'its own reply is not among them').toEqual([{ id: 'gone', state: 'lost' }, { id: 'earlier', state: 'held' }]);
  });

  it('a failed save: the same error report as before, and the held changes', async () => {
    store.recordExchange.mockRejectedValueOnce(new Error('synthetic refusal'));
    store.heldChanges.mockReturnValueOnce([{ id: ID, state: 'held' }]);
    expect(await (await ask()).saved).toEqual([{ id: ID, state: 'held' }]);
    expect(sentry.captureException).toHaveBeenCalledOnce();
    const [reported, context] = sentry.captureException.mock.calls[0] as unknown as [Error, { tags: Record<string, string> }];
    expect(reported.message).toBe('Chat-history save failed');
    expect(context.tags).toEqual({ area: 'chat-history', op: 'save' });
  });

  it('a save that fails, then a later one that gets through, hands over the first reply\'s saved', async () => {
    store.recordExchange.mockRejectedValueOnce(new Error('synthetic refusal'));
    store.heldChanges.mockReturnValueOnce([{ id: ID, state: 'held' }]);
    expect(await (await ask()).saved).toEqual([{ id: ID, state: 'held' }]);
    store.recordExchange.mockResolvedValueOnce([{ id: ID, state: 'saved' }, { id: 'assistant-n2', state: 'saved' }]);
    const second = await send('SYNTHETIC_Q2', 'c1', null, [], () => {}, false, 'assistant-n2');
    expect(await second.saved).toEqual([{ id: ID, state: 'saved' }, { id: 'assistant-n2', state: 'saved' }]);
  });

  it("'closed': nothing of its own, and what the swap of the copy left to say", async () => {
    store.recordExchange.mockResolvedValueOnce('closed');
    store.heldChanges.mockReturnValueOnce([{ id: 'earlier', state: 'lost' }]);
    expect(await (await ask()).saved).toEqual([{ id: 'earlier', state: 'lost' }]);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it('no history file could be opened: its own reply is lost', async () => {
    h.store = null;
    expect(await (await ask()).saved).toEqual([{ id: ID, state: 'lost' }]);
  });

  it('no history layer: nothing is said', async () => {
    h.store = null;
    h.layer = false;
    expect(await (await ask()).saved).toEqual([]);
  });

  it('an erase began since the question: nothing saved, nothing said', async () => {
    h.onAnswer = () => { h.erase = 'erase-2'; };
    expect(await (await ask()).saved).toEqual([]);
    expect(store.recordExchange).not.toHaveBeenCalled();
  });
});

describe('US-15 AC89: the website chat with a server id', () => {
  it('saves and names the reply by the server id', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, conversationId: 'c1', messageId: 'srv-1', content: 'a' }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    const { result, saved } = await sendWebsite('SYNTHETIC_Q', null, null, [], () => {}, false, ID);
    await saved;
    expect(store.recordExchange.mock.calls[0][0]).toMatchObject({ assistantMessageId: 'srv-1' });
    expect(result?.messageId).toBe('srv-1');
  });
});

describe('US-15 AC89: an earlier reply the file refused, carried again by the next save', () => {
  const lost = () => new StorageError('Synthetic: no answer', undefined, new TypeError('Failed to fetch'), undefined, undefined, 'may-have-landed');
  const refused = () => new StorageError('Synthetic: full', undefined, undefined, undefined, 'storage-full', 'refused');
  const ask = async (id: string) => (await sendWebsite('SYNTHETIC_Q', 'c1', null, [], () => {}, false, id)).saved;

  it.each([
    ['the file took it and the answer was lost', true, lost, 'unknown'],
    ['no answer, and the file never got it', false, lost, 'unknown'],
    ['refused again', false, refused, 'held'],
  ] as const)('%s', async (_name, lands, error, state) => {
    const adapter = new MemoryAdapter();
    h.store = await ChatSession.open({
      store: adapter, deviceId: () => 'laptop', clock: { now: () => Date.now() }, timers: { set: () => 0, clear: () => {} },
      remoteChanged: () => {}, failureCause: () => 'other', report: () => {}, clearOffFileData: () => {}, tier: 'cloud',
    } as never) as never;
    const write = adapter.write.bind(adapter);
    const spy = vi.spyOn(adapter, 'write').mockRejectedValueOnce(refused());
    expect(await ask('r1')).toEqual([{ id: 'r1', state: 'held' }]);
    spy.mockImplementationOnce(async (...args) => { if (lands) await write(...args); throw error(); });
    expect(await ask('r2')).toEqual([{ id: 'r1', state }, { id: 'r2', state }]);
    expect(adapter.cloud.files.get('chat-history.json')?.json.includes('"r1"') ?? false).toBe(lands);
    expect(await ask('r3')).toEqual(['r1', 'r2', 'r3'].map((id) => ({ id, state: 'saved' })));
  });
});
