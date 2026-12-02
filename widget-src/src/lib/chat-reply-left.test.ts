/**
 * US-15 AC92: both web transports ask the chat, as the reply lands and before it is saved, whether its edits apply
 * nowhere ('left'), and save the reply with that mark. Synthetic store and replies; no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveChange } from '@roadmap/health-core/chat-save';

const sentry = vi.hoisted(() => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('@sentry/react', () => sentry);
vi.mock('./sentry', () => ({ Sentry: sentry }));
const h = vi.hoisted(() => ({ store: null as null | Record<string, ReturnType<typeof vi.fn>> }));
vi.mock('./chat-history-access', () => ({
  getChatHistory: () => Promise.resolve(h.store),
  askChatHistory: () => Promise.resolve({ store: h.store, askedMarks: [] }),
  hasChatHistoryLayer: () => true,
}));
vi.mock('./chat-erase', () => ({ chatAskedUnder: () => 'erase-1', recordEraseIn: (e: string) => e }));
vi.mock('./build-flags', () => ({ LOCAL_FIRST: true, SHOPIFY_SURFACE: true }));
vi.mock('./byok-anthropic', () => ({
  ByokAnthropicError: class ByokAnthropicError extends Error {},
  // The model proposes one field edit, as the website chat's reply does below.
  callAnthropicDirectRaw: async () => ({ text: 'synthetic answer', blocks: [
    { type: 'text', text: 'synthetic answer' },
    { type: 'tool_use', id: 'toolu_synthetic', name: 'propose_field_edit', input: { field: 'weightKg', value: 80, unit: 'kg' } },
  ] }),
}));

import { sendMessage as sendWebsite } from './chat-api';
import { sendMessage as sendPages } from './byok-chat';

const EDIT = { kind: 'field', field: 'weightKg', displayValue: 80, unitSystem: 'si', date: null };
let store: { recordExchange: ReturnType<typeof vi.fn>; heldChanges: ReturnType<typeof vi.fn>; eraseMarks: ReturnType<typeof vi.fn>; getMessages: ReturnType<typeof vi.fn> };

beforeEach(() => {
  store = {
    recordExchange: vi.fn(async (): Promise<SaveChange[]> => []),
    heldChanges: vi.fn(() => []), eraseMarks: vi.fn(() => []), getMessages: vi.fn(() => []),
  };
  h.store = store;
  const keys = new Map([['hr_anthropic_key', 'sk-ant-synthetic']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => keys.get(k) ?? null, setItem: (k: string, v: string) => void keys.set(k, v), removeItem: (k: string) => void keys.delete(k) });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(
    JSON.stringify({ success: true, conversationId: 'c1', messageId: null, content: 'synthetic answer', proposedEdits: [EDIT] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )));
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe.each([
  ['website chat (chat-api)', sendWebsite],
  ['Pages chat (byok-chat)', sendPages],
])('US-15 AC92: %s', (_name, send) => {
  it("saves the reply marked 'left' when the chat says its edits apply nowhere, asked with the reply's edits", async () => {
    const markReply = vi.fn(() => 'left' as const);
    const { saved } = await send('SYNTHETIC_Q', 'c1', null, [], () => {}, true, 'assistant-n1', markReply);
    await saved;
    expect(markReply).toHaveBeenCalledOnce();
    expect(markReply.mock.calls[0]).toEqual([expect.objectContaining({ messageId: 'assistant-n1', proposedEdits: [EDIT] })]);
    expect(store.recordExchange.mock.calls[0][0]).toMatchObject({ assistantMessageId: 'assistant-n1', notSaved: 'left' });
  });

  it('control: no mark, and no caller to ask, save the reply without the field', async () => {
    await (await send('SYNTHETIC_Q', 'c1', null, [], () => {}, true, 'assistant-n1', () => undefined)).saved;
    await (await send('SYNTHETIC_Q2', 'c1', null, [], () => {}, true, 'assistant-n2')).saved;
    expect(store.recordExchange).toHaveBeenCalledTimes(2);
    for (const [exchange] of store.recordExchange.mock.calls) expect(exchange).not.toHaveProperty('notSaved');
  });

  it('a mark that throws: the reply still shows and is saved unmarked, reported under its own words', async () => {
    const { result, error, saved } = await send('SYNTHETIC_Q', 'c1', null, [], () => {}, true, 'assistant-n1', () => { throw new Error('synthetic mark failure'); });
    await saved;
    expect(error).toBeNull();
    expect(result).toMatchObject({ messageId: 'assistant-n1', proposedEdits: [EDIT] });
    expect(store.recordExchange).toHaveBeenCalledOnce();
    expect(store.recordExchange.mock.calls[0][0]).not.toHaveProperty('notSaved');
    expect(sentry.captureException).toHaveBeenCalledOnce();
    const [reported, context] = sentry.captureException.mock.calls[0] as unknown as [Error, { tags: Record<string, string> }];
    expect(reported.message).toBe('Chat reply mark failed');
    expect(context.tags).toEqual({ area: 'chat-history', op: 'mark' });
  });
});
