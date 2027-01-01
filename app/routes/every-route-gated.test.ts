/**
 * US-09 AC25b: every loader and action has its line in GATES, and a bare request stops at its gate.
 * A bare request is complete, but its proof is made up or missing. It runs through the real handler and the real Shopify library.
 * Where a line has `past`, the same request with its proof must get another answer. So the refusal is the gate's, not that of a check on the body.
 * Every call that would leave the server is noted and fails: the database, mail, the model and the providers.
 */
import { createHmac } from 'node:crypto';
import net from 'node:net';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { challengeCodec, newChallenge } from '../lib/app-attest.server';
import { proxyPairs, signedQuery } from '../lib/app-proxy.test-helpers';
import { readCode } from '../../tests/source-code.mjs';

const out = vi.hoisted(() => {
  const calls: string[] = [];
  /** What an outside service answers, when the gate has to ask it. */
  const replies: Record<string, object> = {};
  const refuse = (call: string): never => { calls.push(call); throw new Error(`stand-in: ${call}`); };
  const key = (fill: number) => Buffer.alloc(32, fill).toString('base64');
  // Everything is switched on, so no handler stops early because a setting is missing.
  Object.assign(process.env, {
    SUPABASE_URL: 'https://db.example.test', SUPABASE_SERVICE_KEY: 'test-service', SUPABASE_ANON_KEY: 'test-anon', SUPABASE_JWT_SECRET: 'test-jwt',
    SHOPIFY_API_KEY: 'test-key', SHOPIFY_API_SECRET: 'test-secret', SHOPIFY_APP_URL: 'https://app.example.test', SCOPES: 'read_customers',
    RESEND_API_KEY: 'test-resend', RESEND_WEBHOOK_SECRET: `whsec_${key(1)}`, KLAVIYO_API_KEY: 'test-klaviyo', KLAVIYO_LIST_ID: 'test-list',
    ANTHROPIC_API_KEY: 'test-model', GOOGLE_DRIVE_CLIENT_ID: 'test-google', GOOGLE_DRIVE_SECRET: 'test-google-secret',
    MCP_SEAL_KEYS: key(3), MCP_CLIENT_HMAC_KEY: key(4), APP_ATTEST_TEAM_ID: 'TESTTEAM00',
    ANDROID_APP_ENABLED: 'on', ANDROID_SIGNER_SHA256: 'ab'.repeat(32),
    CHAT_SUBSCRIPTION_ACTIONS: 'on', CS_GATEWAY_CHAT_URL: 'https://gateway.example.test', CHAT_GATEWAY_SECRET: 'test-gateway-'.repeat(3),
  });
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const call = `${init?.method ?? 'GET'} ${url.host}${url.pathname}`;
    if (!replies[call]) return refuse(call);
    calls.push(call);
    return Response.json(replies[call]);
  };
  return { calls, refuse, replies };
});
vi.mock('../lib/session-store.server', () => ({
  createSessionStore: () => Object.fromEntries(['storeSession', 'loadSession', 'deleteSession', 'deleteSessions', 'findSessionsByShop']
    .map((name) => [name, async () => out.refuse(`session store ${name}`)])),
}));
vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(() => out.refuse('a socket'));

type Ask = { send: RequestInit; query?: string };
/**
 * `answer`: the status, then where a redirect leads or the title of a page. `calls`: what may leave the server before the refusal.
 * `past`: what the same request needs to get past the gate. Behind the gate it may reach a stand-in, so only the refusal is ruled out.
 */
type Gated = Ask & { gate: string; answer: string; calls?: string[]; past?: Partial<Ask> };
/** `open`: why anybody may ask, then the story or document that says so. */
type Line = Gated | { open: string };

const get: RequestInit = {};
const post = (body: object, headers: Record<string, string> = {}, method = 'POST'): RequestInit =>
  ({ method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } });
const form = (body: Record<string, string>): RequestInit => ({ method: 'POST', body: new URLSearchParams(body) });

const SECRET = process.env.SHOPIFY_API_SECRET ?? '';
const NOW = Math.floor(Date.now() / 1000);
const hmac = (key: string | Buffer, text: string) => createHmac('sha256', key).update(text).digest('base64');

const POST_ONLY: Line = { gate: 'POST only', answer: '405', send: get };
const proxy = (send: RequestInit, answer = '400', query = ''): Line => {
  const signed = signedQuery([...proxyPairs('1'), ...new URLSearchParams(query)], SECRET);
  return { gate: 'app-proxy signature', answer, send, query: signed.replace(/\w+$/, 'a'.repeat(64)), past: { query: signed } };
};
const phone = (gate: string, send: RequestInit): Line => ({ gate, answer: '401', send });
// A launch from the Shopify admin without a valid session token is sent to fetch one.
const LAUNCH = `?embedded=1&shop=x.myshopify.com&host=${Buffer.from('x.myshopify.com/admin').toString('base64url')}&id_token=none`;
const admin = (send: RequestInit): Line => ({ gate: 'Shopify admin sign-in', answer: '302 /auth/session-token', send, query: LAUNCH });
const SCOPES = { current: ['read_customers'] };
const hook = (signature: string) => post(SCOPES, { 'X-Shopify-Hmac-Sha256': signature, 'X-Shopify-Topic': 'app/uninstalled', 'X-Shopify-Shop-Domain': 'x.myshopify.com', 'X-Shopify-API-Version': '2026-04', 'X-Shopify-Webhook-Id': 'none' });
const webhook: Line = { gate: 'Shopify webhook signature', answer: '401', send: hook('none'), past: { send: hook(hmac(SECRET, JSON.stringify(SCOPES))) } };
const COMPLAINT = { type: 'email.complained', data: { to: ['person@example.test'] } };
const svix = (signature: string) => post(COMPLAINT, { 'svix-id': 'none', 'svix-timestamp': String(NOW), 'svix-signature': `v1,${signature}` });
// US-32 AC34: the connector sign-in counts its refusals.
const COUNTED = ['POST db.example.test/rest/v1/product_events'];
// Google checks its own token, so the question comes before the refusal. The answer here is a token made for another app.
const GOOGLE = 'GET oauth2.googleapis.com/tokeninfo';
out.replies[GOOGLE] = { aud: 'another-app', email: 'person@example.test', email_verified: 'true' };
// Google's list of withdrawn keys is read before the attestation, so this call shows that the challenge was taken.
const WITHDRAWN = 'GET android.googleapis.com/attestation/status';
out.replies[WITHDRAWN] = { entries: { ab: { status: 'REVOKED' } } };

const SITE = { Origin: 'https://drstanfield.com' };
// A missing token is refused here. Behind it the database looks up the token, and the stand-in finds no row.
const reminder = (body: object): Line => ({ gate: 'reminder token', answer: '400', send: post(body, SITE), past: { send: post({ ...body, token: 'none' }, SITE) } });
out.replies['GET db.example.test/rest/v1/reminder_optin_v2'] = [];
const LAB = post({ pages: [{ type: 'text', content: 'Invented report' }] });
const CHAT = { message: 'Hello', history: [] };

const GATES: Record<string, Line> = {
  '[.]well-known.$.tsx loader': { open: 'an assistant reads it before it has a token (US-32 AC42)' },
  '_index/route.tsx loader': { open: 'the landing page (docs/reference.md)' },
  'api.android.v1.attest.challenge.ts loader': POST_ONLY,
  'api.android.v1.attest.challenge.ts action': { open: 'a phone asks for a challenge before it has a key (US-84 AC2)' },
  'api.android.v1.attest.register.ts loader': POST_ONLY,
  'api.android.v1.attest.register.ts action': { gate: 'Android key attestation', answer: '401',
    send: post({ challenge: challengeCodec('android-attest-challenge/v1').newChallenge(), x5c: ['a', 'b'] }), calls: [WITHDRAWN] },
  'api.android.v1.chat.ts loader': POST_ONLY,
  'api.android.v1.chat.ts action': phone('Android key signature', post(CHAT)),
  'api.android.v1.lab-read.ts loader': POST_ONLY,
  'api.android.v1.lab-read.ts action': phone('Android key signature', LAB),
  'api.app.v1.attest.challenge.ts loader': POST_ONLY,
  'api.app.v1.attest.challenge.ts action': { open: 'a phone asks for a challenge before it has a key (US-52 AC1)' },
  'api.app.v1.attest.register.ts loader': POST_ONLY,
  'api.app.v1.attest.register.ts action': phone('App Attest attestation', post({ challenge: newChallenge(), keyId: Buffer.alloc(32).toString('base64'), attestation: 'none' })),
  'api.app.v1.chat.ts loader': POST_ONLY,
  'api.app.v1.chat.ts action': phone('App Attest signature', post(CHAT)),
  'api.app.v1.lab-import.ts loader': POST_ONLY,
  'api.app.v1.lab-import.ts action': phone('App Attest signature', LAB),
  'api.app.v1.lab-read.ts loader': POST_ONLY,
  'api.app.v1.lab-read.ts action': phone('App Attest signature', LAB),
  'api.app.v1.reminders-cancel.ts loader': POST_ONLY,
  'api.app.v1.reminders-cancel.ts action': phone('App Attest signature', post({ tokens: ['none'] })),
  'api.chat.ts loader': proxy(get, '400', '&sessionToken=none'),
  'api.chat.ts loader (tool page)': proxy(get, '400', '&localFirst=1&sessionToken=none'),
  'api.chat.ts loader (no session)': { open: 'the answer is a fixed empty list (US-15 AC9)' },
  'api.chat.ts action': proxy(post(CHAT)),
  'api.chat.ts action (tool page)': proxy(post({ ...CHAT, localFirst: true })),
  'api.chat.ts action (read)': proxy(post({ read: true, sessionToken: 'none' })),
  'api.chat.ts action (delete)': proxy(post({ conversationId: '00000000-0000-4000-8000-000000000000' }, {}, 'DELETE')),
  'api.events.ts action': proxy(post({ eventName: 'results_viewed', visitorId: '00000000-0000-4000-8000-000000000000' })),
  'api.feedback.ts action': proxy(post({ email: 'person@example.test', message: 'Hello' })),
  'api.google-token.ts loader': POST_ONLY,
  'api.google-token.ts action': { open: 'a browser trades its own Google code here; an origin list and a limit stand in front (docs/reference.md)' },
  'api.lab-import-v2.ts loader': proxy(get, '403'),
  'api.lab-import-v2.ts action': proxy(LAB, '403'),
  'api.measurements.ts action': proxy(post({ klaviyoCapture: { email: 'person@example.test' } })),
  'api.reminders-v2.ts loader': POST_ONLY,
  'api.reminders-v2.ts action (typed address)': { open: 'an address alone may ask for reminders (US-23 AC7)' },
  'api.reminders-v2.ts action (Google address)': { gate: 'Google ID token', answer: '401',
    send: post({ op: 'optin', provider: 'google-drive', idToken: 'none', schedule: [] }, SITE), calls: [GOOGLE] },
  'api.reminders-v2.ts action (update)': reminder({ op: 'update', schedule: [] }),
  'api.reminders-v2.ts action (cancel)': reminder({ op: 'cancel' }),
  'api.resend-webhook.ts loader': POST_ONLY,
  'api.resend-webhook.ts action': { gate: 'Svix signature', answer: '401', send: svix('none'),
    past: { send: svix(hmac(Buffer.alloc(32, 1), `none.${NOW}.${JSON.stringify(COMPLAINT)}`)) } },
  'api.subscription-action.ts action': proxy(post({ token: 'none'.repeat(5) })),
  'app._index.tsx loader': admin(get),
  'app.ab-testing.tsx loader': admin(get),
  'app.ab-testing.tsx action': admin(form({ intent: 'pause', testId: 'none' })),
  'app.trending-test.tsx loader': admin(get),
  'app.trending-test.tsx action': admin(form({})),
  'app.tsx loader': admin(get),
  'auth.$.tsx loader': admin(get),
  'auth.login/route.tsx loader': { open: 'the sign-in starts here (docs/reference.md)' },
  'auth.login/route.tsx action': { open: 'the sign-in starts here (docs/reference.md)' },
  'healthz.ts loader': { open: 'the host asks if the server is up (docs/reference.md)' },
  'mcp.$.tsx loader /mcp': POST_ONLY,
  'mcp.$.tsx loader /mcp/authorize': { open: 'a connector sign-in starts here (US-32 AC14)' },
  'mcp.$.tsx loader /mcp/callback': { gate: 'sealed cookie of this sign-in', answer: '400 Something went wrong', send: { headers: { Cookie: '__Host-mcp-state=none' } }, query: '?code=none&state=none', calls: COUNTED },
  'mcp.$.tsx action /mcp': { gate: 'sealed access token', answer: '401', send: post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { Authorization: 'Bearer none' }) },
  'mcp.$.tsx action /mcp/authorize': { gate: 'sealed state of this sign-in', answer: '400 Something went wrong', send: form({ state: 'none' }), calls: COUNTED },
  'mcp.$.tsx action /mcp/token': { gate: 'sealed refresh token', answer: '400', send: form({ grant_type: 'refresh_token', refresh_token: 'none' }), calls: COUNTED },
  'mcp.$.tsx action /mcp/register': { open: 'an assistant registers before it has a token (docs/reference.md)' },
  'reminders-v2.unsubscribe.tsx loader': { open: 'the page only asks to confirm (US-09 AC25b)' },
  // A page for a person, so the status is 200. The title is the refusal.
  'reminders-v2.unsubscribe.tsx action': { gate: 'reminder token', answer: '200 Link invalid', send: form({}), past: { query: '?token=none' } },
  'roadmap.open.tsx loader': { open: 'an email button; it leads to one fixed page (US-22 AC13)' },
  'webhooks.app.scopes_update.tsx action': webhook,
  'webhooks.app.uninstalled.tsx action': webhook,
};

type Handler = (args: object) => unknown;
const files = import.meta.glob<Record<string, unknown>>(['./**/*.{ts,tsx,js,jsx}', '../root.tsx', '!./**/*.test.{ts,tsx}'], { eager: true });
const handlers = new Map(Object.entries(files).flatMap(([file, exported]) => ['loader', 'action']
  .filter((name) => exported[name]).map((name) => [`${file.slice(2)} ${name}`, exported[name] as Handler])));
/** 'file handler', without the door behind it. */
const handlerOf = (line: string) => line.split(' ').slice(0, 2).join(' ');

async function answerOf(name: string, { send, query = '' }: Ask): Promise<string> {
  const handler = handlers.get(handlerOf(name));
  if (!handler) return 'no handler';
  vi.stubEnv('CHAT_SURFACE', name.startsWith('api.subscription-action') ? 'brand' : '');
  const request = new Request(`https://app.example.test/${query}`, send);
  const door = name.split(' /mcp/')[1] ?? '';
  const given = await Promise.resolve(handler({ request, params: { '*': door }, context: {} })).catch((thrown: unknown) => thrown);
  await new Promise(setImmediate); // A call the handler did not wait for.
  if (!(given instanceof Response)) return given instanceof Error ? `an error (${given.message})` : 'its data';
  const to = given.headers.get('Location');
  const about = to ? new URL(to, 'https://app.example.test').pathname : /<title>(.*?)<\/title>/.exec(await given.text())?.[1];
  return about ? `${given.status} ${about}` : String(given.status);
}

describe('every route has its gate in one table (US-09 AC25b)', () => {
  beforeEach(() => { out.calls.length = 0; });

  it('each handler has a line, and each line a handler', () => {
    const lines = new Set(Object.keys(GATES).map(handlerOf));
    const missing = [...handlers.keys()].filter((name) => !lines.has(name))
      .map((name) => `app/routes/${name} has no line. Add to GATES in app/routes/every-route-gated.test.ts: '${name}': { gate: '<what it checks>', answer: '401', send: ${name.endsWith('action') ? 'post({ <a complete body> }, { <a made-up proof> })' : 'get'} }, or for a public one { open: '<why> (US-NN ACn)' },`);
    const stale = Object.keys(GATES).filter((line) => !handlers.has(handlerOf(line))).map((line) => `GATES: '${line}' has no handler. Delete the line.`);
    expect([...missing, ...stale]).toEqual([]);
  });

  it('each door of the connector has a line', () => {
    const doors = [...readCode(new URL('./mcp.$.tsx', import.meta.url)).matchAll(/\bpath\b[^'"\n]*['"]([\w-]*)['"]/g)].map(([, door]) => door && `/${door}`);
    const lines = Object.keys(GATES).flatMap((line) => line.split(' /mcp')[1] ?? []);
    expect(lines, "app/routes/mcp.$.tsx: give each door its line in GATES, in the order of the file: 'mcp.$.tsx action /mcp/<door>'").toEqual(doors);
  });

  it.each(Object.entries(GATES).flatMap(([name, line]) => ('open' in line ? [[name, line.open]] : [])))('%s is open: %s', (name, why) => {
    expect(why, `GATES: '${name}' is open. Say why, then the story or document in brackets: 'the landing page (docs/reference.md)'`)
      .toMatch(/^\w.{9,} \((US-\d+ AC\d+\w*|docs\/[\w/-]+\.md)\)$/);
  });

  const gated = Object.entries(GATES).flatMap(([name, line]) => ('open' in line ? [] : [[name, line] as const]));
  it.each(gated)('%s refuses a bare request', async (name, line) => {
    const answer = await answerOf(name, line);
    expect({ answer, calls: out.calls }, `app/routes/${name}: a bare request went past its gate (${line.gate}). Ask the gate first in this handler, and return its refusal.`)
      .toEqual({ answer: line.answer, calls: line.calls ?? [] });
  });

  it.each(gated.filter(([, line]) => line.past))('%s lets the same request past with its proof', async (name, line) => {
    expect(await answerOf(name, { ...line, ...line.past }), `app/routes/${name}: '${line.answer}' also comes with the proof, so it is not the refusal of the gate (${line.gate}). Complete the request on its line in GATES.`)
      .not.toBe(line.answer);
  });
});
