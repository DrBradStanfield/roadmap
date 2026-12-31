import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';

// route-helpers.server.ts imports shopify.server.ts, which boots the whole
// Shopify app (env validation + a live Postgres session-storage connection) at
// module load — impossible in unit tests. Stub it, and the Supabase user
// lookup getAuthenticatedUser reaches only after a customer is identified.
const mocks = vi.hoisted(() => ({ appProxy: vi.fn(), captureMessage: vi.fn(), captureException: vi.fn(), getOrCreateSupabaseUser: vi.fn(async () => 'user-1') }));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: mocks.appProxy } } }));
vi.mock('@sentry/react-router', () => ({ captureMessage: mocks.captureMessage, captureException: mocks.captureException }));
vi.mock('./supabase-identity.server', () => ({ getOrCreateSupabaseUser: mocks.getOrCreateSupabaseUser }));
vi.mock('./supabase-client.server', () => ({ createUserClient: vi.fn(() => ({})) }));

import { getAuthenticatedUser, getCustomerId, isValidUuid } from './route-helpers.server';
import { forgedQuery, proxyPairs, signedQuery, TEST_PROXY_SECRET } from './app-proxy.test-helpers';
import { scrubServerEvent } from '../../instrument-scrub.mjs';

let savedSecret: string | undefined;
beforeAll(() => {
  savedSecret = process.env.SHOPIFY_API_SECRET;
  process.env.SHOPIFY_API_SECRET = TEST_PROXY_SECRET;
});
beforeEach(() => { mocks.getOrCreateSupabaseUser.mockClear(); });
afterAll(() => {
  process.env.SHOPIFY_API_SECRET = savedSecret;
});

describe('getCustomerId', () => {
  function makeRequest(query: string): Request {
    return new Request(`https://example.com/api/measurements${query}`);
  }
  const signedFor = (customer: string) => makeRequest(signedQuery(proxyPairs(customer)));

  it('extracts numeric customer ID from a signed proxy query', () => {
    expect(getCustomerId(signedFor('12345'))).toBe('12345');
  });

  it('returns null when parameter is missing', () => {
    expect(getCustomerId(makeRequest(signedQuery(proxyPairs('').slice(1))))).toBeNull();
  });

  it('rejects non-numeric customer ID', () => {
    expect(getCustomerId(signedFor('abc'))).toBeNull();
  });

  it('rejects customer ID with special characters', () => {
    expect(getCustomerId(signedFor('123; DROP TABLE'))).toBeNull();
  });

  it('rejects empty customer ID', () => {
    expect(getCustomerId(signedFor(''))).toBeNull();
  });

  it('rejects customer ID with spaces', () => {
    expect(getCustomerId(signedFor('123 456'))).toBeNull();
  });

  // US-09 AC24: the id comes only from a query Shopify signed.
  it('rejects an unsigned or wrongly signed query', () => {
    expect(getCustomerId(makeRequest('?logged_in_customer_id=12345'))).toBeNull();
    expect(getCustomerId(makeRequest(signedQuery(proxyPairs('12345'), 'wrong-secret')))).toBeNull();
  });

  it('rejects a duplicated logged_in_customer_id (the victim id put first)', () => {
    expect(getCustomerId(makeRequest(forgedQuery('999', '111')))).toBeNull();
    expect(getCustomerId(makeRequest(forgedQuery('999', '')))).toBeNull();
  });
});

describe('getAuthenticatedUser (US-09 AC24)', () => {
  it('never identifies a duplicated-id query, even when the proxy check passes', async () => {
    const graphql = vi.fn();
    mocks.appProxy.mockResolvedValue({ admin: { graphql } });
    const req = new Request(`https://health-tool-app.fly.dev/api/chat${forgedQuery('999', '111')}`);
    expect(await getAuthenticatedUser(req)).toBeNull();
    expect(graphql).not.toHaveBeenCalled();
    expect(mocks.getOrCreateSupabaseUser).not.toHaveBeenCalled();
  });

  it('identifies a single-value signed query', async () => {
    const graphql = vi.fn(async () => ({ json: async () => ({ data: { customer: { email: 'a@example.com', firstName: null, lastName: null } } }) }));
    mocks.appProxy.mockResolvedValue({ admin: { graphql } });
    const req = new Request(`https://health-tool-app.fly.dev/api/chat${signedQuery(proxyPairs('111'))}`);
    expect(await getAuthenticatedUser(req)).toMatchObject({ customerId: '111', userId: 'user-1' });
  });

  // US-09 AC27: a stored link without admin-written proof is a guest, never a 500.
  it('identifies nobody when the Shopify link has no admin-written proof', async () => {
    const graphql = vi.fn(async () => ({ json: async () => ({ data: { customer: { email: 'a@example.com', firstName: null, lastName: null } } }) }));
    mocks.appProxy.mockResolvedValue({ admin: { graphql } });
    mocks.getOrCreateSupabaseUser.mockResolvedValueOnce(null as unknown as string);
    const req = new Request(`https://health-tool-app.fly.dev/api/chat${signedQuery(proxyPairs('111'))}`);
    expect(await getAuthenticatedUser(req)).toBeNull();
  });
});

describe('US-09 AC27b: a signed-in customer whose Shopify lookup fails is reported', () => {
  const ID = '7770001112223';
  const EMAIL = 'invented@example.com';
  const answers = (data: unknown) => ({ graphql: async () => ({ json: async () => ({ data }) }) });
  const ask = async (admin: unknown, customer = ID) => {
    mocks.captureMessage.mockClear();
    mocks.captureException.mockClear();
    mocks.appProxy.mockResolvedValue({ admin });
    const query = signedQuery([...proxyPairs(customer), ['sessionToken', 'test-token-good']]);
    const url = `https://health-tool-app.fly.dev/api/chat${query}`;
    const user = await getAuthenticatedUser(new Request(url));
    expect(mocks.captureException).not.toHaveBeenCalled();
    return { user, url, query };
  };

  it.each([
    ['the lookup throws', { graphql: async () => { throw new Error(`synthetic failure for ${ID} ${EMAIL}`); } }, 'lookup_failed'],
    ['the answer cannot be read', { graphql: async () => ({ json: async () => { throw new SyntaxError(EMAIL); } }) }, 'lookup_failed'],
    ['there is no shop session', undefined, 'no_shop_session'],
  ])('%s: no customer, one fixed warning, and no id, email or token in the event', async (_case, admin, reason) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, url, query } = await ask(admin);
    log.mockRestore();
    expect(user).toBeNull();
    expect(mocks.captureMessage.mock.calls).toEqual([
      ['Signed-in customer lookup failed', { level: 'warning', tags: { feature: 'customer_lookup', reason } }],
    ]);
    // The SDK adds the request to the event; the server's own scrub runs over it before it is sent.
    const [message, hint] = mocks.captureMessage.mock.calls[0];
    const sent = JSON.stringify(scrubServerEvent({ message, ...hint, request: { url, query_string: query.slice(1) } }));
    expect(sent).toContain('/api/chat');
    for (const text of [ID, EMAIL, 'test-token-good']) expect(sent).not.toContain(text);
  });

  it.each([
    ['no such customer', answers({ customer: null }), ID, null],
    ['a customer with no email', answers({ customer: { email: null } }), ID, null],
    ['a guest with no shop session', undefined, '', null],
    ['a good lookup', answers({ customer: { email: EMAIL } }), ID, { customerId: ID }],
  ])('%s reports nothing', async (_case, admin, customer, expected) => {
    const { user } = await ask(admin, customer);
    if (expected) expect(user).toMatchObject(expected); else expect(user).toBeNull();
    expect(mocks.captureMessage).not.toHaveBeenCalled();
  });
});

describe('isValidUuid', () => {
  it('accepts valid UUID v4', () => {
    expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
  });

  it('rejects empty string', () => {
    expect(isValidUuid('')).toBe(false);
  });

  it('rejects non-UUID string', () => {
    expect(isValidUuid('not-a-uuid')).toBe(false);
  });

  it('rejects UUID with uppercase (tokens are lowercase hex)', () => {
    expect(isValidUuid('550E8400-E29B-41D4-A716-446655440000')).toBe(false);
  });

  it('rejects very long string', () => {
    expect(isValidUuid('a'.repeat(1000))).toBe(false);
  });

  it('rejects SQL injection attempt', () => {
    expect(isValidUuid("'; DROP TABLE profiles; --")).toBe(false);
  });
});

