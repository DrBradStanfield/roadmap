import { describe, expect, it } from 'vitest';
import { postMessages } from './anthropic-messages';

// US-15 AC94 (T-4): the one Messages request the local paid tools send. A fake fetch only.
describe('postMessages (US-15 AC94)', () => {
  const capture = () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{}'); };
    return { calls, fetchImpl };
  };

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
});
