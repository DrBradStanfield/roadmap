import { readCode } from '../tests/source-code.mjs';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { postMessages, printBeforePaying } from './anthropic-messages';

// Use only a fake fetch for these paid API requests.
describe('postMessages (US-15 AC94)', () => {
  const capture = () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{}'); };
    return { calls, fetchImpl };
  };
  afterEach(() => { vi.restoreAllMocks(); });

  it('posts the body to the Messages endpoint with the key and API version', async () => {
    const { calls, fetchImpl } = capture();
    const res = await postMessages('test-token-good', { model: 'm', messages: [] }, { fetchImpl });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toEqual({ 'Content-Type': 'application/json', 'x-api-key': 'test-token-good', 'anthropic-version': '2023-06-01' });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ model: 'm', messages: [] });
  });

  it('sets a timeout signal only when asked', async () => {
    const { calls, fetchImpl } = capture();
    await postMessages('test-token-good', {}, { fetchImpl });
    await postMessages('test-token-good', {}, { fetchImpl, timeoutMs: 60_000 });
    expect(calls[0].init.signal).toBeUndefined();
    expect(calls[1].init.signal).toBeInstanceOf(AbortSignal);
  });

  it('lets a network failure throw for the caller to read', async () => {
    const fetchImpl = async () => { throw new TypeError('fetch failed'); };
    await expect(postMessages('test-token-good', {}, { fetchImpl })).rejects.toThrow('fetch failed');
  });

  it.each([10_000, 60_000])('with a %i ms timeout sends the request the classifier and edit tests sent by hand', async (timeoutMs) => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const { calls, fetchImpl } = capture();
    const body = { model: 'm', system: [{ type: 'text', text: 'prompt' }], messages: [{ role: 'user', content: 'q' }] };
    await postMessages('test-token-good', body, { fetchImpl, timeoutMs });
    const { signal, ...init } = calls[0].init;
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
    expect(init).toEqual({
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': 'test-token-good', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(body),
    });
    expect(timeout).toHaveBeenCalledOnce();
    expect(timeout).toHaveBeenCalledWith(timeoutMs);
    expect(signal).toBe(timeout.mock.results[0].value);
  });

  it('no tool outside this client names the Messages endpoint (tests aside)', () => {
    const own = readdirSync(__dirname).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'anthropic-messages.ts');
    const direct = own.filter((f) => readCode(join(__dirname, f)).includes('api.anthropic.com/v1/messages'));
    expect(direct).toEqual([]);
  });
});

it('US-64 AC62: printBeforePaying leaves no listener, so a reader that closes later still ends the tool', async () => {
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(((_: string, done: () => void) => { done(); return true; }) as typeof process.stdout.write);
  const before = process.stdout.listenerCount('error');
  await printBeforePaying('last line\n').finally(() => write.mockRestore());
  expect(process.stdout.listenerCount('error')).toBe(before);
});
