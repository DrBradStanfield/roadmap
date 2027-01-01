import { expect, it, vi } from 'vitest';

vi.mock('../shopify.server', () => ({}));

import { readChatBody } from './chat-web-request.server';

const post = (text: string) => new Request('https://example.test/api/chat', { method: 'POST', body: text });

it('US-15 AC113: a chat request with more parts than a record can have is refused unread', async () => {
  const parse = vi.spyOn(JSON, 'parse');
  const got = await readChatBody(post(`{"message":"hi","guestInputs":[${Array(60_000).fill('{}').join(',')}]}`), false);
  expect((got as Response).status).toBe(413);
  expect(parse.mock.calls.filter(([text]) => String(text).startsWith('{"message"'))).toEqual([]);
  parse.mockRestore();
});

it('US-15 AC113: a large record and its question are read whole', async () => {
  const rows = Array.from({ length: 10_000 }, (_, i) => ({ metric: 'weight', value: i, recordedAt: '2026-01-01' }));
  const sent = { message: 'Why, [and] {how}?', guestInputs: { previousMeasurements: rows } };
  expect(await readChatBody(post(JSON.stringify(sent)), false)).toEqual({ body: { ...sent, sessionToken: null } });
});
