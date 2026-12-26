/**
 * US-12 AC37: a request retried after a capacity error is serialised once and
 * the same bytes are sent again. `fetch` is a fake (503, then 200) and the
 * retry wait is stubbed: no network, no paid call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('./cron-helpers.server', () => ({ sleep: vi.fn().mockResolvedValue(undefined) }));

import { callAnthropicWithUsage } from './anthropic.server';

beforeEach(() => { vi.stubEnv('ANTHROPIC_API_KEY', 'test-token-good'); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('US-12 AC37: one serialisation per request, however many HTTP attempts', () => {
  it('a 503 then a 200: the body is serialised once and both attempts send the same text', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sent: unknown[] = [];
    const fetchMock = vi.fn(async (_url: string, init: { body: unknown }) => {
      sent.push(init.body);
      return sent.length === 1
        ? new Response('{}', { status: 503 })
        : Response.json({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' });
    });
    vi.stubGlobal('fetch', fetchMock);
    let serialised = 0;
    // A synthetic stand-in for a large page image; JSON.stringify calls toJSON once per serialisation.
    const body = { model: 'test', image: 'x'.repeat(1024), toJSON() { serialised++; return { model: this.model, image: this.image }; } };

    const result = await callAnthropicWithUsage(body, 'CHAT');

    expect(result.content).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(serialised).toBe(1);
    expect(sent[1]).toBe(sent[0]);
    expect(JSON.parse(sent[0] as string)).toEqual({ model: 'test', image: 'x'.repeat(1024) });
  });
});
