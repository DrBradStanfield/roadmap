/**
 * US-15 AC52b: the owner dashboard's "Active Chatters (30d)" counts every
 * person with a chat turn in the window, past the server's row cap. It read
 * one select with `.limit(10000)`, and PostgREST answers at most its max rows
 * (1000 on Supabase) whatever limit is asked, so a person whose turns all sat
 * behind the first 1000 rows was not counted.
 *
 * Real `getDashboardStats` through the real supabase-js client, whose fetch is
 * a small PostgREST: `gte`/`gt` filters, `order=id.asc`, `limit`, a row cap
 * per answer, `Prefer: count=exact` (Content-Range) and HEAD. Without an
 * `order` it answers rows in stored order, which is not id order here.
 * Synthetic rows only. The fake shows which requests the client sends, not
 * how PostgREST reads them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Turn = { id: string; user_id: string; created_at: string; is_fallback: boolean };
const db = vi.hoisted(() => ({ turns: [] as Turn[], cap: 1000, refusePage: 0, pages: 0 }));

vi.mock('@supabase/supabase-js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@supabase/supabase-js')>();
  async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(String(input));
    const exact = (new Headers(init?.headers).get('prefer') ?? '').includes('count=exact');
    const reply = (body: unknown[], count?: number) => {
      const h = new Headers({ 'content-type': 'application/json' });
      if (count !== undefined) h.set('content-range', body.length ? `0-${body.length - 1}/${count}` : `*/${count}`);
      return new Response(init?.method === 'HEAD' ? null : JSON.stringify(body), { status: 200, headers: h });
    };
    if (!url.pathname.endsWith('/chat_match_events')) return reply([], exact ? 0 : undefined);
    let rows = db.turns.slice();
    let limit = Infinity;
    let cols: string[] | null = null;
    for (const [key, raw] of url.searchParams) {
      const value = raw.slice(raw.indexOf('.') + 1);
      if ((key === 'id' || key === 'user_id') && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) {
        return new Response(JSON.stringify({ message: `fake: invalid uuid ${value}` }), { status: 400 });
      }
      if (key === 'select') cols = raw === '*' ? null : raw.split(',');
      else if (key === 'limit') limit = Number(raw);
      else if (key === 'order') {
        if (raw !== 'id.asc') return new Response(JSON.stringify({ message: `fake: order ${raw}` }), { status: 400 });
        rows.sort((a, b) => (a.id < b.id ? -1 : 1));
      } else if (raw.startsWith('gte.')) rows = rows.filter((r) => String(r[key as keyof Turn]) >= value);
      else if (raw.startsWith('gt.')) rows = rows.filter((r) => String(r[key as keyof Turn]) > value);
      else if (raw.startsWith('eq.')) rows = rows.filter((r) => String(r[key as keyof Turn]) === value);
      else return new Response(JSON.stringify({ message: `fake: ${key}=${raw}` }), { status: 400 });
    }
    if (init?.method !== 'HEAD') {
      db.pages += 1;
      if (db.pages === db.refusePage) return new Response(JSON.stringify({ message: 'refused' }), { status: 500 });
    }
    const page = rows.slice(0, Math.min(limit, db.cap)).map((r) =>
      cols ? Object.fromEntries(cols.map((c) => [c, r[c as keyof Turn]])) : r);
    return reply(page, exact ? rows.length : undefined);
  }
  return {
    ...actual,
    createClient: (u: string, k: string, o?: Record<string, unknown>) =>
      actual.createClient(u, k, { ...o, global: { fetch: fakeFetch }, auth: { persistSession: false, autoRefreshToken: false } }),
  };
});
vi.mock('./klaviyo.server', () => ({ getCachedKlaviyoCaptureStats: async () => null }));
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

async function stats() {
  vi.stubEnv('SUPABASE_URL', 'https://abcdefghijklmnopqrst.supabase.co');
  vi.stubEnv('SUPABASE_SERVICE_KEY', 'service-role-key');
  vi.resetModules();
  const { getDashboardStats } = await import('./supabase.server');
  const s = await getDashboardStats();
  return { chatters: s.activeChatters30d, turns: s.chatMessages30d };
}

const hex = (n: number) => n.toString(16).padStart(12, '0');
const RECENT = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const OLD = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
/** `n` turns, the i-th by person `who(i)`. Stored order is not id order: ids
 *  run backwards, so a read with no `order` meets the highest id first. */
function turns(n: number, who: (i: number) => number, createdAt = RECENT, from = 0): Turn[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `00000000-0000-4000-8000-${hex(1_000_000 - from - i)}`,
    user_id: `00000000-0000-4000-9000-${hex(who(i))}`,
    created_at: createdAt,
    is_fallback: false,
  }));
}

beforeEach(() => {
  db.turns = [];
  db.cap = 1000;
  db.refusePage = 0;
  db.pages = 0;
});

describe('US-15 AC52b: "Active Chatters (30d)" counts past the row cap', () => {
  it('1001 people with one turn each read 1001 chatters, not 1000', async () => {
    db.turns = turns(1001, (i) => i);
    expect(await stats()).toEqual({ chatters: 1001, turns: 1001 });
  });

  it('a person whose one turn is behind 1000 turns of another person is counted', async () => {
    db.turns = [...turns(1000, () => 1), ...turns(1, () => 2, RECENT, 1000)];
    expect(await stats()).toEqual({ chatters: 2, turns: 1001 });
  });

  it('1500 people with two turns each read 1500 chatters and 3000 turns', async () => {
    db.turns = turns(3000, (i) => i % 1500);
    expect(await stats()).toEqual({ chatters: 1500, turns: 3000 });
  });

  it.each([301, 657])('a server cap of 300 rows still counts all %i people', async (people) => {
    db.cap = 300;
    db.turns = turns(people, (i) => i);
    expect(await stats()).toEqual({ chatters: people, turns: people });
  });

  it('1001 turns are read in 3 page requests: 1000 rows, 1 row, then an empty page', async () => {
    db.turns = turns(1001, (i) => i);
    await stats();
    expect(db.pages).toBe(3);
  });

  it('control: turns older than the window are not counted, 1200 of them ahead of 3 recent ones', async () => {
    db.turns = [...turns(1200, (i) => i, OLD), ...turns(3, (i) => 5000 + i, RECENT, 1200)];
    expect(await stats()).toEqual({ chatters: 3, turns: 3 });
  });

  it('a second page the database refuses reads 0 chatters, as a refused first page does, and Chat Messages still reads 1001', async () => {
    db.turns = turns(1001, (i) => i);
    db.refusePage = 2;
    expect(await stats()).toEqual({ chatters: 0, turns: 1001 });
  });

  it('control: a refused first page reads 0 chatters', async () => {
    db.turns = turns(5, (i) => i);
    db.refusePage = 1;
    expect((await stats()).chatters).toBe(0);
  });

  it('control: 1000 people with one turn each read 1000 chatters', async () => {
    db.turns = turns(1000, (i) => i);
    expect(await stats()).toEqual({ chatters: 1000, turns: 1000 });
  });

  it('control: no turns read 0 chatters and 0 turns', async () => {
    expect(await stats()).toEqual({ chatters: 0, turns: 0 });
  });
});
