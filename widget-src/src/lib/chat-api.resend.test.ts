/**
 * US-15 AC6a, US-11 AC2h: a guest's thread is gone, so the question is sent once more in a new
 * conversation. The second send is the first one with three differences: no conversation, no earlier
 * turns, and the session the server handed back. Everything else is the question as it was asked.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@sentry/react', () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));
vi.mock('./sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./build-flags', () => ({ LOCAL_FIRST: true, SHOPIFY_SURFACE: true }));
const recordExchange = vi.hoisted(() => vi.fn(async (_exchange: unknown) => []));
// Each read of the history file finds one more erase mark than the read before it in the same test.
const history = vi.hoisted(() => ({ reads: 0 }));
const askChatHistory = vi.hoisted(() => vi.fn(async () => ({ store: { recordExchange, heldChanges: () => [] }, askedMarks: [`mark-${++history.reads}`] })));
vi.mock('./chat-history-access', () => ({ hasChatHistoryLayer: () => true, getChatHistory: vi.fn(), askChatHistory }));

import { sendMessage, type ChatMessage } from './chat-api';
import { eraseBegan } from './chat-erase';

const fetchMock = vi.fn();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const body = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);

beforeEach(() => {
  fetchMock.mockReset();
  recordExchange.mockClear();
  history.reads = 0;
  vi.stubGlobal('fetch', fetchMock);
  // The browser refuses to store the new session, so only the send itself can carry it.
  vi.stubGlobal('localStorage', { getItem: (key: string) => (key.includes('guest_session') ? 'old-session' : null), setItem: () => { throw new Error('synthetic quota'); }, removeItem: () => {} });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('the resend keeps every value of the question but the conversation, its turns and the session', async () => {
  fetchMock
    .mockResolvedValueOnce(json(404, { success: false, error: 'Conversation not found', isGuest: true, sessionToken: 'new-session' }))
    .mockResolvedValueOnce(new Response(
      '{"type":"text","text":"synthetic "}\n{"type":"done","success":true,"conversationId":"c2","messageId":null,"content":"synthetic answer"}\n',
      { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } },
    ));
  const turns: ChatMessage[] = [{ id: 'm1', role: 'user', content: 'earlier', createdAt: '2026-01-01T00:00:00Z' }];
  const onDelta = vi.fn();
  const { result, saved } = await sendMessage('my question', 'c1', { unitSystem: 'si' }, turns, onDelta, true, 'reply-id', () => 'left', 'some-post');
  await saved;

  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(body(0)).toMatchObject({ conversationId: 'c1', history: [{ role: 'user', content: 'earlier' }], sessionToken: 'old-session', articleHandle: 'some-post', canApplyEdits: true });
  const { conversationId: _gone, ...rest } = body(0);
  expect(body(1)).toEqual({ ...rest, history: [], sessionToken: 'new-session' });
  expect(onDelta).toHaveBeenCalledWith({ type: 'text', text: 'synthetic ' });
  expect(result).toMatchObject({ conversationId: 'c2', messageId: 'reply-id' });
  // Saved once, under the marks read when the question was asked.
  expect(recordExchange.mock.calls).toEqual([[expect.objectContaining({
    conversationId: 'c2', isNew: true, userText: 'my question', assistantMessageId: 'reply-id', notSaved: 'left', askedMarks: ['mark-1'],
  })]]);
});

it('US-11 AC2h: an erase that begins between the question and its resend keeps the reply out of the history', async () => {
  fetchMock
    .mockImplementationOnce(async () => { eraseBegan(); return json(404, { success: false, error: 'Conversation not found', isGuest: true, sessionToken: 'new-session' }); })
    .mockResolvedValueOnce(json(200, { success: true, conversationId: 'c2', messageId: null, content: 'synthetic answer' }));
  const { result, saved } = await sendMessage('my question', 'c1');
  await saved;
  expect(result?.content).toBe('synthetic answer');
  expect(recordExchange).not.toHaveBeenCalled();
});
