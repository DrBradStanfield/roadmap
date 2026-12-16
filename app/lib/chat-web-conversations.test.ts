import { expect, it, vi } from 'vitest';
import { listConversations, type AuthResult } from './chat-web-conversations.server';

vi.mock('../shopify.server', () => ({ authenticate: {} }));
const adminFrom = vi.hoisted(() => vi.fn());
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: { from: adminFrom } }));

it.each(['customer', 'guest'])('lists conversations for a %s using only the conversation table', async role => {
  adminFrom.mockClear();
  const isGuest = role === 'guest';
  const graphql = vi.fn(async () => Response.json({ data: { customer: { tags: [] } } }));
  const row = { id: 'one', title: 'First chat', created_at: '2026-12-01', updated_at: '2026-12-02' };
  const from = vi.fn(() => ({
    select: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: async () => ({ data: [row], error: null }),
    single: async () => ({ data: {}, error: null }),
  }));
  const response = await listConversations({
    client: { from } as unknown as AuthResult['client'],
    userId: role,
    customerId: isGuest ? null : '123',
    admin: isGuest ? null : { graphql } as unknown as AuthResult['admin'],
    isGuest,
    sessionToken: 'guest-session',
  });

  expect(response.status).toBe(200);
  expect(await response.json()).toStrictEqual({
    success: true,
    conversations: [{ id: 'one', title: 'First chat', updatedAt: '2026-12-02', createdAt: '2026-12-01' }],
    ...(isGuest ? { sessionToken: 'guest-session', isGuest: true } : {}),
  });
  // Let background work from the list request finish before checking both clients.
  await new Promise<void>(resolve => setImmediate(resolve));
  expect.soft(from.mock.calls).toEqual([['chat_conversations']]);
  expect.soft(graphql).not.toHaveBeenCalled();
  expect(adminFrom).not.toHaveBeenCalled();
});
