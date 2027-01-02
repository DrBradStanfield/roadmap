import { expect, it, vi } from 'vitest';
import { buildConversationMessages } from './chat.server';
import { findDuplicateReply } from './chat-dedup.server';
import { PURGED_TEXT } from './chat-purge-cron.server';
import { loadMessages, readStoredHistory, type AuthResult } from './chat-web-conversations.server';

vi.mock('../shopify.server', () => ({}));
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: null }));
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

type Row = { id: string; conversation_id: string; role: 'user' | 'assistant'; content: string | null; created_at: string; is_fallback: boolean; failure_mode: null };
const MAX_ROWS = 1000;

/** Alternating turns a second apart, the last one `now`. */
function chat(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `m${String(i).padStart(5, '0')}`, conversation_id: 'c1', role: i % 2 ? 'assistant' : 'user',
    content: `Turn ${i} ${'word '.repeat(i % 2 ? 100 : 10)}`, created_at: new Date(Date.now() - (count - 1 - i) * 1000).toISOString(), is_fallback: false, failure_mode: null,
  }));
}
/** No order of its own: sorts by the id's digits read backwards. */
const mixed = (r: Row) => [...r.id].reverse().join('');
/** A table that filters, sorts and pages as asked, and answers at most MAX_ROWS rows, as PostgREST does. */
function database(rows: Row[], failOn?: number) {
  const reads: number[] = [];
  const from = (table: string) => {
    let found = [...rows].sort((a, b) => (mixed(a) < mixed(b) ? 1 : -1));
    const orders: Array<[keyof Row, boolean]> = [];
    let window: [number, number] = [0, Infinity], counted = false;
    const query = {
      select: (_: string, o?: { count?: string }) => { counted = o?.count === 'exact'; return query; },
      eq: (key: keyof Row, value: unknown) => { if (table === 'chat_messages') found = found.filter((r) => r[key] === value); return query; },
      not: (key: keyof Row, _: string, value: unknown) => { found = found.filter((r) => r[key] !== value); return query; },
      order: (key: keyof Row, o: { ascending: boolean }) => { orders.push([key, o.ascending]); return query; },
      limit: (n: number) => { window = [0, n]; return query; },
      range: (a: number, b: number) => { window = [a, b + 1]; return query; },
      maybeSingle: async () => ({ data: { id: 'c1' } }),
      then: (resolve: (v: unknown) => unknown) => {
        const sorted = found.sort((a, b) => orders.reduce((d, [key, up]) => d || (String(a[key]) < String(b[key]) ? -1 : String(a[key]) > String(b[key]) ? 1 : 0) * (up ? 1 : -1), 0));
        const data = sorted.slice(window[0], Math.min(window[1], window[0] + MAX_ROWS)); reads.push(data.length);
        return Promise.resolve(reads.length === failOn ? { data: null, error: {}, count: null } : { data, error: null, count: counted ? found.length : null }).then(resolve);
      },
    };
    return query;
  };
  return { auth: { client: { from }, userId: 'u1', isGuest: false } as unknown as AuthResult, reads };
}

/** The whole conversation without purged turns, from its first question. */
const whole = (rows: Row[]) => { const live = rows.filter((r) => r.content !== null); return live.slice(Math.max(0, live.findIndex((r) => r.role === 'user'))) as Array<Row & { content: string }>; };
const userTurns = (rows: Array<{ role: string; content: string }>) => { const user = rows.filter((r) => r.role === 'user').map((r) => r.content); return [user[0], ...user.slice(-3)]; };

it.each([[1, [1]], [5, [5]], [50, [50]], [199, [199]], [200, [200, 1]], [1000, [200, 1]], [1500, [200, 1]]])('US-15 AC85a: a chat of %i rows gives the model, the router and the re-serve check what the whole chat gives', async (count, reads) => {
  const rows = chat(count);
  const { auth, reads: seen } = database(rows);
  const history = (await readStoredHistory(auth, 'c1'))!;
  expect(seen).toEqual(reads);
  expect(buildConversationMessages(history, 'Next?')).toEqual(buildConversationMessages(whole(rows), 'Next?'));
  expect(userTurns(history)).toEqual(userTurns(whole(rows)));
  expect(findDuplicateReply(history, rows.at(-2)?.content ?? '')?.content).toBe(count % 2 ? undefined : rows.at(-1)!.content);
});

it('US-15 AC85a: purged turns stay out, and the first question is the first one that still has its words', async () => {
  const rows = chat(1500).map((r, i) => (i < 601 ? { ...r, content: null } : r));
  const history = (await readStoredHistory(database(rows).auth, 'c1'))!;
  expect(history[0].content).toBe(rows[602].content);
  expect(buildConversationMessages(history, 'Next?')).toEqual(buildConversationMessages(whole(rows), 'Next?'));
  const mostly = chat(1500).map((r, i) => (i < 1450 ? { ...r, content: null } : r));
  expect((await readStoredHistory(database(mostly).auth, 'c1'))!.map((m) => m.content)).toEqual(whole(mostly).map((m) => m.content));
  expect(await readStoredHistory(database(rows.map((r) => ({ ...r, content: null }))).auth, 'c1')).toEqual([]);
});

it('US-15 AC85a: rows with one timestamp keep one order in the history and the transcript', async () => {
  const rows = chat(1201).map((r) => ({ ...r, created_at: '2026-12-01T00:00:00Z' }));
  const history = (await readStoredHistory(database(rows).auth, 'c1'))!;
  expect(history.map((m) => m.content)).toEqual([rows[0], ...rows.slice(-200)].map((r) => r.content));
  const { messages } = await (await loadMessages(database(rows).auth, 'c1')).json();
  expect(messages.map((m: { id: string }) => m.id)).toEqual(rows.map((r) => r.id));
});

it.each([[0, [0]], [50, [50]], [1000, [1000]], [1500, [1000, 500]], [2000, [1000, 1000]]])('US-15 AC85a: the transcript of %i rows loads whole, in order', async (count, reads) => {
  const rows = chat(count).map((r, i) => (i === 3 ? { ...r, content: null } : r));
  const { auth, reads: seen } = database(rows);
  const { messages } = await (await loadMessages(auth, 'c1')).json();
  expect(messages.map((m: { content: string }) => m.content)).toEqual(rows.map((r) => r.content ?? PURGED_TEXT));
  expect(seen).toEqual(reads);
});

it('US-15 AC85a: a page that fails fails the transcript; a failed read of the first question keeps the newest turns', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await loadMessages(database(chat(1500), 2).auth, 'c1')).status).toBe(500);
  expect(await readStoredHistory(database(chat(1500), 2).auth, 'c1')).toHaveLength(200);
  expect(await readStoredHistory(database(chat(5), 1).auth, 'c1')).toBeNull();
});
