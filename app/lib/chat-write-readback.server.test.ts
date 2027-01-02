// US-15 AC6d and AC70a: a chat write whose answer is lost is read back once before it is called failed.
// Real supabase-js against a small table server on 127.0.0.1 that applies the row rules of supabase/rls-policies.sql.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthResult } from './chat-web-conversations.server';
const audit = vi.hoisted(() => vi.fn());
vi.mock('./supabase-identity.server', () => ({ logAudit: audit }));
vi.mock('../shopify.server', () => ({ authenticate: {} }));

const [ME, OTHER, CHAT, THEIRS] = ['1', '2', '3', '4'].map((n) => `${n.repeat(8)}-${n.repeat(4)}-4${n.repeat(3)}-8${n.repeat(3)}-${n.repeat(12)}`);
type Row = Record<string, unknown>;
type Answer = 'normal' | 'lost' | 'refused' | 'empty 404' | 'no count' | 'unavailable';
let server: http.Server;
let tables: Record<string, Row[]>;
let asked: string[];
/** How the write and the read-back end, and whether the write reaches the table. */
let plan: { write: Answer; lands: boolean; readBack: Answer };

function answer(how: Answer, res: http.ServerResponse, normal: () => void) {
  if (how === 'normal') return normal();
  if (how === 'lost') return res.destroy();
  if (how === 'empty 404') return res.writeHead(404).end();
  if (how === 'no count') return res.writeHead(200).end();
  return res.writeHead(how === 'refused' ? 401 : 503, { 'content-type': 'application/json' }).end('{"message":"synthetic"}');
}

beforeEach(async () => {
  vi.resetModules(); audit.mockClear(); asked = [];
  plan = { write: 'lost', lands: true, readBack: 'normal' };
  tables = {
    chat_conversations: [{ id: CHAT, user_id: ME }, { id: THEIRS, user_id: OTHER }], chat_messages: [],
    chat_match_events: [{ id: 'e1', conversation_id: CHAT, user_id: ME, message: 'Synthetic question', router_context: { platform: 'shopify', first: 'Synthetic question' } }],
  };
  let written = false;
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://x'), table = url.pathname.split('/').pop()!;
    const body = JSON.parse(Buffer.concat(await req.toArray()).toString() || 'null') as Row | null;
    const filters = [...url.searchParams].filter(([, v]) => v.startsWith('eq.')).map(([k, v]) => [k, v.slice(3)]);
    const claims = jwt.decode(req.headers.authorization!.slice(7)) as { sub?: string } | null;
    const mine = (r: Row) => !claims?.sub || r.user_id === claims.sub;
    const found = tables[table].filter((r) => mine(r) && filters.every(([k, v]) => r[k] === v) && (!url.searchParams.has('or') || r.message !== null));
    asked.push(`${req.method} ${table} ${filters.map(([k, v]) => `${k}=${v}`).join(' ')}`.trim());
    if (table === 'chat_match_events' && req.method === 'PATCH') { found.forEach((r) => Object.assign(r, body)); return res.writeHead(204).end(); }
    if (req.method === 'GET' || req.method === 'HEAD') {
      return answer(written && table !== 'chat_match_events' ? plan.readBack : 'normal', res, () => {
        res.writeHead(200, { 'content-type': 'application/json', 'content-range': `${found.length ? `0-${found.length - 1}` : '*'}/${found.length}` }).end(JSON.stringify(found));
      });
    }
    written = true;
    if (plan.lands) tables[table] = req.method === 'DELETE' ? tables[table].filter((r) => !found.includes(r)) : [...tables[table], { id: crypto.randomUUID(), ...body }];
    const columns = url.searchParams.get('select')?.split(',');
    return answer(plan.write, res, () => {
      if (!columns) { res.writeHead(req.method === 'DELETE' ? 204 : 201).end(); return; }
      const made = tables[table].slice(-1).map((r) => Object.fromEntries(columns.map((c) => [c, r[c]])));
      res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify(req.headers.accept?.includes('pgrst.object') ? made[0] : made));
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  for (const [name, value] of Object.entries({
    SUPABASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, SUPABASE_SERVICE_KEY: 'test-service-key',
    SUPABASE_ANON_KEY: 'test-anon-key', SUPABASE_JWT_SECRET: 'test-jwt-secret-for-signing',
  })) vi.stubEnv(name, value);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); server.closeAllConnections(); server.close(); });

async function person(isGuest: boolean): Promise<AuthResult> {
  const { createUserClient } = await import('./supabase-client.server');
  return { client: createUserClient(ME), userId: ME, customerId: isGuest ? null : '123', admin: null, isGuest };
}
const FAILED_READS: Answer[] = ['lost', 'refused', 'empty 404', 'no count', 'unavailable'];

describe('US-15 AC6d: a chat delete whose answer is lost', () => {
  async function remove(isGuest = true, id = CHAT) {
    const { deleteConversation } = await import('./chat-web-conversations.server');
    const res = await deleteConversation(await person(isGuest), id);
    return [res.status, await res.json()];
  }
  const question = () => tables.chat_match_events[0];
  const chatRequests = () => asked.filter((a) => a.includes('chat_conversations'));

  it.each([['guest', true], ['customer', false]])('%s: the chat is gone, so the delete is done and the stored question text is cleared', async (_who, isGuest) => {
    expect(await remove(isGuest)).toEqual([200, { success: true }]);
    expect(question()).toMatchObject({ message: null, router_context: { platform: 'shopify' } });
    expect(question().router_context).not.toHaveProperty('first');
    expect(audit).toHaveBeenCalledWith(ME, 'CHAT_CONVERSATION_DELETED', 'chat', CHAT);
    expect(console.error).not.toHaveBeenCalled();
    const own = `chat_conversations id=${CHAT} user_id=${ME}`;
    expect(chatRequests()).toEqual([`GET ${own}`, `DELETE ${own}`, `HEAD ${own}`]);
  });

  it.each<[string, Answer, boolean, Answer]>([
    ['the chat is still there, no answer', 'lost', false, 'normal'],
    ['the chat is still there, an error', 'refused', false, 'normal'],
    ...FAILED_READS.flatMap((how) => [true, false].map((lands): [string, Answer, boolean, Answer] => [`the read-back ends "${how}", chat ${lands ? 'gone' : 'there'}`, 'lost', lands, how])),
  ])('%s: the answer is the failure, and nothing is cleared', async (_name, write, lands, readBack) => {
    plan = { write, lands, readBack };
    expect(await remove()).toEqual([500, { success: false, error: 'Failed to delete' }]);
    expect(question().message).toBe('Synthetic question');
    expect(audit).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledExactlyOnceWith('Chat: Failed to delete conversation');
    expect(chatRequests()).toHaveLength(3);
  });

  it("someone else's chat and a chat that never was get one answer, with no delete and no read-back", async () => {
    const theirs = await remove(true, THEIRS);
    expect(theirs).toEqual(await remove(true, OTHER));
    expect(theirs[0]).toBe(404);
    expect(asked.map((a) => a.split(' ')[0])).toEqual(['GET', 'GET']);
  });

  it('a delete that is answered is not read back', async () => {
    plan.write = 'normal';
    expect((await remove())[0]).toBe(200);
    expect(chatRequests()).toHaveLength(2);
  });
});

describe('US-15 AC70a: a chat question whose save gets no answer', () => {
  async function ask(isGuest = true, text = 'Synthetic question') {
    const { openTurnRows } = await import('./chat-web-turn-rows.server');
    return openTurnRows(await person(isGuest), 'transcript', CHAT, text);
  }
  const failed = { failure: { status: 500, reply: { success: false, error: 'Failed to save message' } } };

  it.each([['guest', true], ['customer', false]])('%s: the question is stored, so the turn goes on with one copy', async (_who, isGuest) => {
    expect(await ask(isGuest)).toEqual({ conversationId: CHAT });
    expect(tables.chat_messages).toEqual([{ id: expect.any(String), conversation_id: CHAT, user_id: ME, role: 'user', content: 'Synthetic question' }]);
    expect(asked).toEqual(['POST chat_messages', `HEAD chat_messages id=${tables.chat_messages[0].id} user_id=${ME}`]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('an equal question already in the chat does not stand in for one that was not stored', async () => {
    plan.write = 'normal';
    await ask();
    plan = { write: 'lost', lands: false, readBack: 'normal' };
    expect(await ask()).toEqual(failed);
    expect(tables.chat_messages).toHaveLength(1);
  });

  it.each<Answer>(['normal', 'lost'])('two equal questions asked on purpose are both kept (answer: %s)', async (write) => {
    plan.write = write;
    for (let i = 0; i < 2; i++) expect(await ask()).toEqual({ conversationId: CHAT });
    expect(new Set(tables.chat_messages.map((m) => m.id)).size).toBe(2);
    expect(asked).toHaveLength(write === 'lost' ? 4 : 2);
  });

  it.each(FAILED_READS)('the read-back ends "%s": the answer is the failure', async (readBack) => {
    plan.readBack = readBack;
    expect(await ask()).toEqual(failed);
    expect(asked).toHaveLength(2);
    expect(console.error).toHaveBeenCalledExactlyOnceWith('Chat: Failed to save user message');
  });
});

it('US-15 AC70: a new chat and its first question are saved under the id the database gives the chat', async () => {
  plan.write = 'normal';
  const { openTurnRows } = await import('./chat-web-turn-rows.server');
  const opened = await openTurnRows(await person(true), 'transcript', null, 'Synthetic question');
  const { id } = tables.chat_conversations[2];
  expect(opened).toEqual({ conversationId: id });
  expect(tables.chat_messages).toMatchObject([{ conversation_id: id, content: 'Synthetic question' }]);
});

it.each<[Answer, number | null]>([['normal', 1], ['refused', null], ['empty 404', null], ['no count', null]])('US-15 AC85b: a read of the saved turns that ends "%s" gives %s turns', async (readBack, turns) => {
  plan = { write: 'normal', lands: true, readBack };
  const { openTurnRows } = await import('./chat-web-turn-rows.server');
  const { readStoredHistory } = await import('./chat-web-conversations.server');
  const me = await person(true);
  await openTurnRows(me, 'transcript', CHAT, 'Synthetic question');
  expect((await readStoredHistory(me, CHAT))?.length ?? null).toBe(turns);
});
