/**
 * US-15 AC6b: the guest session a chat reply hands back is kept only when it
 * is a non-empty string. Anything else leaves the stored session as it was,
 * is not sent back on the next request, and is not returned to the UI.
 * Synthetic replies; no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/react', () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));
vi.mock('./sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./chat-history-access', () => ({ hasChatHistoryLayer: () => false, getChatHistory: () => Promise.resolve(null), askChatHistory: () => Promise.resolve({ store: null }) }));
const flags = vi.hoisted(() => ({ LOCAL_FIRST: false }));
vi.mock('./build-flags', () => flags);

import { listConversations, loadConversation, sendMessage } from './chat-api';

const KEY = 'health_roadmap_guest_session';
let stored: Map<string, string>;
let fetchMock: ReturnType<typeof vi.fn>;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const sentToken = (call: number): unknown => {
  const [url, init] = fetchMock.mock.calls[call] as [string, RequestInit | undefined];
  if (init?.body) return JSON.parse(String(init.body)).sessionToken;
  return new URL(url, 'https://shop.example').searchParams.get('sessionToken') ?? undefined;
};

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  stored = new Map([[KEY, 'old-tok']]);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, String(v)),
    removeItem: (k: string) => void stored.delete(k),
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

const MALFORMED: Array<[string, unknown]> = [['a number', 42], ['an object', { id: 'x' }], ['an empty string', '']];

describe('US-15 AC6b: a guest session token that is not a string is not kept', () => {
  it.each(MALFORMED)('sendMessage: %s', async (_name, token) => {
    fetchMock
      .mockResolvedValueOnce(json(200, { success: true, conversationId: 'c1', messageId: 'm1', content: 'hi', sessionToken: token, isGuest: true }))
      .mockResolvedValueOnce(json(200, { success: true, conversationId: 'c1', messageId: 'm2', content: 'hi again' }));
    const { result } = await sendMessage('hello', null, null);
    expect(stored.get(KEY)).toBe('old-tok');
    expect(result?.sessionToken).toBeUndefined();
    await sendMessage('next', 'c1', null);
    expect(sentToken(1)).toBe('old-tok');
  });

  it.each(MALFORMED)('listConversations: %s', async (_name, token) => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, conversations: [], sessionToken: token, isGuest: true }));
    const result = await listConversations();
    expect(stored.get(KEY)).toBe('old-tok');
    expect(result?.sessionToken).toBeUndefined();
  });

  it.each(MALFORMED)('a guest 404: %s', async (_name, token) => {
    fetchMock.mockResolvedValueOnce(json(404, { success: false, error: 'Conversation not found', sessionToken: token, isGuest: true }));
    expect(await loadConversation('c1')).toBe('gone');
    expect(stored.get(KEY)).toBe('old-tok');
  });

  it.each(MALFORMED)('sendMessage, a guest 404 and its resend (AC6a): %s', async (_name, token) => {
    fetchMock
      .mockResolvedValueOnce(json(404, { success: false, error: 'Conversation not found', sessionToken: token, isGuest: true }))
      .mockResolvedValueOnce(json(200, { success: true, conversationId: 'c2', messageId: 'm1', content: 'hi' }));
    const { result } = await sendMessage('hello', 'c1', null);
    expect(result?.conversationId).toBe('c2');
    expect(stored.get(KEY)).toBe('old-tok');
    expect(sentToken(1)).toBe('old-tok');
  });

  it('US-15 AC6c: a 500 from the list, a thread or a send leaves the stored session as it was', async () => {
    fetchMock.mockImplementation(async () => json(500, { success: false, error: 'Internal error' }));
    await listConversations();
    await loadConversation('c1');
    await sendMessage('hello', 'c1', null);
    expect(stored.get(KEY)).toBe('old-tok');
  });

  it('a string token is still kept and sent back (control)', async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { success: true, conversations: [], sessionToken: 'new-tok', isGuest: true }))
      .mockResolvedValueOnce(json(200, { success: true, conversations: [] }));
    expect((await listConversations())?.sessionToken).toBe('new-tok');
    expect(stored.get(KEY)).toBe('new-tok');
    await listConversations();
    expect(sentToken(1)).toBe('new-tok');
  });
});

/** US-09 AC68: a reply to a request sent before a log-off (in this tab or
 *  another, which rotates the log-off id) stores no session; with no log-off
 *  it does. */
describe('US-09 AC68: a reply that lands after a log-off keeps no guest session', () => {
  const LOG_OFF_ID_KEY = 'health_roadmap_log_off_id';
  /** The log-off empties the key and rotates the id while the request is out. */
  const logOffDuringRequest = (reply: Response) => async () => {
    stored.delete(KEY);
    stored.set(LOG_OFF_ID_KEY, 'id-after');
    return reply;
  };
  const late = { sessionToken: 'late-tok', isGuest: true };
  const CALLS: Array<[string, () => Promise<unknown>, () => Response]> = [
    ['sendMessage', () => sendMessage('hello', null, null), () => json(200, { success: true, conversationId: 'c1', messageId: 'm1', content: 'hi', ...late })],
    ['listConversations', () => listConversations(), () => json(200, { success: true, conversations: [], ...late })],
    ['a guest 404', () => loadConversation('c1'), () => json(404, { success: false, error: 'Conversation not found', ...late })],
  ];

  beforeEach(() => void stored.set(LOG_OFF_ID_KEY, 'id-before'));

  it.each(CALLS)('%s: the key stays absent', async (_name, call, reply) => {
    fetchMock.mockImplementationOnce(logOffDuringRequest(reply()));
    await call();
    expect(stored.has(KEY)).toBe(false);
  });

  it.each(CALLS)('%s: with no log-off the session is stored (control)', async (_name, call, reply) => {
    fetchMock.mockResolvedValueOnce(reply());
    await call();
    expect(stored.get(KEY)).toBe('late-tok');
  });

  // The id is read before the token: a log-off that completes between the two
  // reads still finds the reply sent under the old id.
  it.each(CALLS)('%s: a log-off between the id read and the token read', async (_name, call, reply) => {
    let loggedOff = false;
    vi.stubGlobal('localStorage', {
      ...localStorage,
      getItem: (k: string) => {
        if (k === KEY && !loggedOff) {
          loggedOff = true;
          stored.delete(KEY);
          stored.set(LOG_OFF_ID_KEY, 'id-after');
        }
        return stored.get(k) ?? null;
      },
    });
    fetchMock.mockResolvedValueOnce(reply());
    await call();
    expect(loggedOff).toBe(true);
    expect(stored.has(KEY)).toBe(false);
  });

  // This page's own log-off, whose new id the browser refused to store: the
  // id is unchanged, so only the page's own claim keeps the reply out.
  it("this page's own log-off with its id write refused: the reply stores nothing", async () => {
    vi.resetModules(); // a fresh page: the claim is never cleared within one
    const storage = await import('./storage');
    const api = await import('./chat-api');
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (k === LOG_OFF_ID_KEY) throw new Error('synthetic quota');
        stored.set(k, String(v));
      },
      removeItem: (k: string) => void stored.delete(k),
    });
    fetchMock.mockImplementationOnce(async () => {
      storage.newLogOffId();
      stored.delete(KEY);
      return json(200, { success: true, conversationId: 'c1', messageId: 'm1', content: 'hi', ...late });
    });
    await api.sendMessage('hello', null, null);
    expect(stored.get(LOG_OFF_ID_KEY)).toBe('id-before');
    expect(stored.has(KEY)).toBe(false);
  });
});

describe('US-15 AC7f: a history read carries the session token in its body', () => {
  const asked = (call: number) => {
    const [url, init] = fetchMock.mock.calls[call] as [string, RequestInit | undefined];
    return { url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined };
  };
  beforeEach(() => { fetchMock.mockImplementation(async () => json(200, { success: true, conversations: [], messages: [] })); });

  it('a guest with a session: POST, and the address names nothing', async () => {
    await listConversations();
    await loadConversation('c1');
    expect(asked(0)).toEqual({ url: '/apps/health-tool-1/api/chat', method: 'POST', body: { read: true, sessionToken: 'old-tok' } });
    expect(asked(1)).toEqual({ url: '/apps/health-tool-1/api/chat', method: 'POST', body: { read: true, conversationId: 'c1', sessionToken: 'old-tok' } });
  });

  it('a visitor with no session: the plain GET', async () => {
    stored.clear();
    await listConversations();
    await loadConversation('c 1');
    expect(asked(0)).toEqual({ url: '/apps/health-tool-1/api/chat', method: 'GET', body: undefined });
    expect(asked(1)).toEqual({ url: '/apps/health-tool-1/api/chat?conversationId=c+1', method: 'GET', body: undefined });
  });

  it('a read the page retries carries it in the body again', async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockResolvedValueOnce(new Response('upstream', { status: 502, headers: { 'Content-Type': 'text/html' } }));
      const list = listConversations();
      await vi.runAllTimersAsync();
      expect(await list).toMatchObject({ conversations: [] });
      expect(asked(1)).toEqual({ url: '/apps/health-tool-1/api/chat', method: 'POST', body: { read: true, sessionToken: 'old-tok' } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('a local-first page with no history layer names localFirst, with a session and without', async () => {
    flags.LOCAL_FIRST = true;
    try {
      await listConversations();
      stored.clear();
      await listConversations();
      expect(asked(0)).toEqual({ url: '/apps/health-tool-1/api/chat', method: 'POST', body: { read: true, sessionToken: 'old-tok', localFirst: true } });
      expect(asked(1)).toEqual({ url: '/apps/health-tool-1/api/chat?localFirst=1', method: 'GET', body: undefined });
    } finally {
      flags.LOCAL_FIRST = false;
    }
  });
});
