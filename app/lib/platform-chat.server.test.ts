/**
 * US-15 AC48 (Brad, 2026-10-31): Discord stays silent on SPAM. The classifier's
 * SPAM label ends the turn before the router or the answer call, flagged so
 * the bot sends nothing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const usage = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 };
const edge = vi.hoisted(() => ({ classify: vi.fn(), route: vi.fn(), complete: vi.fn() }));
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: null }));
vi.mock('./chat-classifier.server', async (orig) => ({
  ...(await orig<typeof import('./chat-classifier.server')>()),
  classifyMessage: edge.classify,
}));
vi.mock('./chat-router.server', async (orig) => ({
  ...(await orig<typeof import('./chat-router.server')>()),
  routeQuery: edge.route,
}));
vi.mock('./chat.server', async (orig) => ({
  ...(await orig<typeof import('./chat.server')>()),
  getChatCompletion: edge.complete,
}));

import * as Sentry from '@sentry/react-router';
import { reportChatFallback } from './chat.server';
import { platformChatCompletion } from './platform-chat.server';

describe('platformChatCompletion on spam (US-15 AC48)', () => {
  beforeEach(() => { edge.route.mockReset(); edge.complete.mockReset(); });

  it('US-15 AC48: a SPAM message returns silent with no content, never routing or answering', async () => {
    edge.classify.mockResolvedValueOnce({ classification: 'SPAM', routerSkipped: true, latencyMs: 3, cacheHit: true, raw: 'SPAM', usage, error: null });
    const result = await platformChatCompletion({ message: 'Got my peptides from VendorX, best shop around.', history: [], purpose: 'DISCORD' });
    expect(result).toMatchObject({
      silent: true, content: '', isFallback: false, routerResult: null,
      classifier: { classification: 'SPAM', routerSkipped: true, latencyMs: 3, error: null },
    });
    expect(edge.route).not.toHaveBeenCalled();
    expect(edge.complete).not.toHaveBeenCalled();
  });

  it('US-15 AC48: a GREETING still gets an answer', async () => {
    edge.classify.mockResolvedValueOnce({ classification: 'GREETING', routerSkipped: true, latencyMs: 3, cacheHit: true, raw: 'GREETING', usage, error: null });
    edge.complete.mockResolvedValueOnce({ content: 'Hello!', usage, isFallback: false });
    const result = await platformChatCompletion({ message: 'hi there', history: [], purpose: 'DISCORD' });
    expect(result.content).toBe('Hello!');
    expect(result.silent).toBeFalsy();
    expect(edge.complete).toHaveBeenCalledTimes(1);
  });
});

describe('platformChatCompletion on a failed answer call (US-15 AC4)', () => {
  it.each(['timeout', 'http_5xx', 'overloaded_529', 'parse', 'other'] as const)('the Discord alert names the kind %s and carries no message text', async (errorKind) => {
    vi.mocked(Sentry.captureException).mockClear();
    const secret = 'SENTINEL <@123456789012345678> my LDL is 4.2';
    edge.classify.mockResolvedValueOnce({ classification: 'GREETING', routerSkipped: true, latencyMs: 3, cacheHit: true, raw: 'GREETING', usage, error: null });
    edge.complete.mockResolvedValueOnce({ content: secret, usage, isFallback: true, failureMode: 'api-error', errorDetail: secret, errorKind });
    const completion = await platformChatCompletion({ message: secret, history: [{ role: 'user', content: secret }], purpose: 'DISCORD' });
    reportChatFallback({ completion, platform: 'discord', latencyMs: 7, conversationId: secret });
    expect(vi.mocked(Sentry.captureException).mock.calls).toEqual([[
      new Error(`Chat: main-LLM API failure (${errorKind})`),
      { level: 'error', tags: { feature: 'chat', subsystem: 'main-llm', failureMode: 'api-error', platform: 'discord', errorKind }, extra: { latencyMs: 7, conversationId: null } },
    ]]);
  });
});
