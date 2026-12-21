/**
 * US-15 AC54a: the chat audit pulls each stored message's `user_id`, so the
 * Shopify, Discord and YouTube conversations show the stored owner id and get
 * a colour per id, as the widget turns already do. chat_messages.user_id is
 * UUID NOT NULL (supabase/rls-policies.sql).
 *
 * A fake PostgREST honours `select` the way the real one does: a column the
 * select does not name is not in the answer. Synthetic rows only.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

/** Top-level column names of a PostgREST select (an embedded resource kept by its name). */
function selectedColumns(select: string): Set<string> {
  const out = new Set<string>();
  let depth = 0;
  let cur = '';
  for (const ch of select) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.add(cur.split('!')[0].split('(')[0]); cur = ''; continue; }
    cur += ch;
  }
  if (cur) out.add(cur.split('!')[0].split('(')[0]);
  return out;
}

const row = (id: string, conv: string, platform: string, userId: string) => ({
  id, created_at: '2026-12-18T10:00:00Z', role: 'user', content: 'Synthetic question?',
  model: null, input_tokens: null, output_tokens: null, discord_message_id: null,
  is_fallback: false, failure_mode: null, error_detail: null, user_id: userId,
  chat_conversations: { id: conv, platform, external_id: null },
});

const ROWS = [
  row('m-1', 'c-1', 'shopify', 'u-synthetic-1'),
  row('m-2', 'c-2', 'shopify', 'u-synthetic-2'),
  row('m-3', 'c-3', 'discord', 'u-synthetic-bot'),
];
const selects: string[] = [];
const savedEnv = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_KEY };

beforeAll(() => {
  process.env.SUPABASE_URL = 'http://fake-postgrest.invalid';
  process.env.SUPABASE_SERVICE_KEY = 'test-token-good';
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = new URL(String(url));
    const offset = Number(u.searchParams.get('offset') ?? 0);
    const select = u.searchParams.get('select') ?? '';
    selects.push(select);
    const cols = selectedColumns(select);
    const rows = offset > 0 ? [] : ROWS.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => cols.has(k))));
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
});
afterAll(() => {
  vi.unstubAllGlobals();
  for (const [k, v] of [['SUPABASE_URL', savedEnv.url], ['SUPABASE_SERVICE_KEY', savedEnv.key]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

describe('chat audit: stored messages carry their stored user id', () => {
  it('pullMessages returns chat_messages.user_id for each row, and selects no other new column', async () => {
    const { pullMessages, renderConversations } = await import('./chat-audit-pull-rows');
    const messages = await pullMessages();
    const md = renderConversations(messages, new Map());
    expect(md.match(/^\*\*User ID:\*\* .*$/gm)).toEqual([
      '**User ID:** u-synthetic-1', '**User ID:** u-synthetic-2', '**User ID:** u-synthetic-bot',
    ]);
    expect(messages.map((m) => [m.conversation_id, m.user_id])).toEqual([
      ['c-1', 'u-synthetic-1'],
      ['c-2', 'u-synthetic-2'],
      ['c-3', 'u-synthetic-bot'],
    ]);
    // The privacy line: the only column added to the pull is user_id.
    expect([...selectedColumns(selects[0])]).toEqual([
      'id', 'created_at', 'role', 'content', 'model', 'input_tokens', 'output_tokens', 'discord_message_id',
      'is_fallback', 'failure_mode', 'error_detail', 'user_id', 'chat_conversations',
    ]);
  });
});
