import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FakeDbError, FakeQuery } from './supabase-query.test-helpers';
import { readFileSync } from 'node:fs';

// Schema-driven application fixture, not a PostgreSQL permission/trigger test.
// The parent integration gate executes the extracted SQL in PostgreSQL.
const schema = readFileSync('supabase/rls-policies.sql', 'utf8');
const triggerMetadata = schema.match(/NEW\.(raw_(?:user|app)_meta_data)->>'shopify_customer_id'/)?.[1];
if (!triggerMetadata) throw new Error('Profile trigger identity source not found');

// No listUsers on the mock: a full scan fails live past ~300 users (US-09 AC27),
// so any call to it throws here.
const state = vi.hoisted(() => ({ from: vi.fn(), create: vi.fn(), getById: vi.fn(), warn: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: state.from, auth: { admin: { createUser: state.create, getUserById: state.getById } } }) }));
vi.mock('@sentry/react-router', () => ({ captureMessage: state.warn, captureException: vi.fn() }));
vi.stubEnv('SUPABASE_URL', 'https://example.invalid');
vi.stubEnv('SUPABASE_SERVICE_KEY', 'synthetic');
vi.stubEnv('SUPABASE_ANON_KEY', 'synthetic');
vi.stubEnv('SUPABASE_JWT_SECRET', 'synthetic');

type AuthUser = { id: string; email: string; app_metadata?: Record<string, string>; user_metadata?: Record<string, string> };
type Profile = { id: string; email?: string; shopify_customer_id?: string | null; first_name?: string | null; last_name?: string | null };
let profiles: Profile[];
let authUsers: Map<string, AuthUser>;
let writes: Array<Partial<Profile>>;
let audits: Array<Record<string, unknown>>;
let lookupError: boolean;
let competingInsert: boolean;
let auditInsertFails: boolean;
let upsertFails: FakeDbError | null;
let auditError: FakeDbError;
// Runs before each profiles query. It may change the rows, throw, or return a database error.
type Query = { filters: Record<string, unknown>; write: boolean };
let onQuery: (q: Query) => FakeDbError | void;
let counter = 0;
let mapUser: typeof import('./supabase-identity.server').getOrCreateSupabaseUser;
const addAuth = (id: string, customer: string | null, extra: Partial<AuthUser> = {}) =>
  authUsers.set(id, { id, email, app_metadata: customer ? { provider: 'email', shopify_customer_id: customer } : { provider: 'email' }, ...extra });
beforeEach(async () => {
  vi.resetModules(); profiles = []; writes = []; audits = []; authUsers = new Map(); lookupError = false; competingInsert = false; auditInsertFails = false; upsertFails = null; auditError = { message: 'down' }; onQuery = () => {};
  ({ getOrCreateSupabaseUser: mapUser } = await import('./supabase-identity.server'));
  state.warn.mockReset();
  state.create.mockReset().mockResolvedValue({ data: null, error: { message: 'already registered' } });
  state.getById.mockReset().mockImplementation(async (id: string) => {
    const user = authUsers.get(id);
    return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'User not found' } };
  });
  state.from.mockImplementation((table: string) => {
    const filters: Array<[string, unknown]> = []; let payload: Partial<Profile> | undefined; let created: Profile | undefined; let ignore: boolean | undefined = false; let limit = 0;
    const matches = (row: Record<string, unknown>) => filters.every(([k,v]) => row[k] === v);
    const q: FakeQuery = {};
    q.select = q.single = q.maybeSingle = () => q;
    q.limit = (n: number) => { limit = n; return q; };
    q.eq = (k: string, v: unknown) => { filters.push([k,v]); return q; };
    q.is = (k: string, v: unknown) => { filters.push([k,v]); return q; };
    q.upsert = (row: Profile, opts?: { ignoreDuplicates?: boolean }) => {
      if (competingInsert) profiles.push({ id: row.id, shopify_customer_id: 'competing', email: 'competing@example.invalid' });
      payload = created = row; ignore = opts?.ignoreDuplicates; return q;
    };
    q.update = (row: Partial<Profile>) => { payload = row; return q; };
    q.insert = (row: Record<string, unknown>) => {
      if (table === 'audit_logs' && !auditInsertFails) audits.push(row);
      return { then: (resolve, reject) => Promise.resolve({ data: null, error: table === 'audit_logs' && auditInsertFails ? auditError : null }).then(resolve, reject) };
    };
    q.then = (resolve, reject) => Promise.resolve().then(() => {
      if (table === 'audit_logs') return { data: audits.filter(matches), error: null };
      if (table !== 'profiles') return { data: null, error: null };
      const failure = onQuery({ filters: Object.fromEntries(filters), write: !!payload });
      // A failed list read still carries rows here, so the error itself must be read.
      if (failure) return { data: limit ? profiles : null, error: failure };
      if (created && upsertFails) return { data: null, error: upsertFails };
      if (payload) {
        writes.push(payload);
        const row = profiles.find(p => created ? p.id === created.id : matches(p));
        if (row && !ignore) Object.assign(row, payload);
        else if (!row && created) profiles.push({ ...created });
        return { data: null, error: null };
      }
      if (lookupError) return { data: null, error: { code: '08006' } };
      const rows = profiles.filter(matches);
      return { data: limit ? rows.slice(0, limit) : rows[0] ?? null, error: null };
    }).then(resolve, reject);
    return q;
  });
});
const identity = () => `customer-${++counter}`;
const email = 'synthetic@example.invalid';
// US-09 AC27: a Shopify customer reaches a principal only through admin-written
// proof. Anything unproven is refused as null (the caller answers as a guest),
// never thrown into a 500, never cached.
describe('Shopify principal reuse', () => {
  it('does not reuse a signup profile poisoned through the schema-selected user metadata source', async () => {
    const customer = identity();
    const signup = {
      raw_user_meta_data: { shopify_customer_id: customer },
      raw_app_meta_data: {} as Record<string, string>,
    };
    profiles.push({ id: 'mobile', email, shopify_customer_id: signup[triggerMetadata as keyof typeof signup].shopify_customer_id ?? null });
    addAuth('mobile', null, { user_metadata: { shopify_customer_id: customer } });
    expect(await mapUser(customer, email)).toBeNull();
    expect(writes).toEqual([]);
  });
  it('accepts the new-account trigger mapping from administrator-owned metadata', async () => {
    const customer = identity();
    state.create.mockImplementationOnce(async (options: { app_metadata: { shopify_customer_id: string } }) => {
      const signup: Record<string, { shopify_customer_id?: string }> = { raw_user_meta_data: {}, raw_app_meta_data: options.app_metadata };
      profiles.push({ id: 'trusted-trigger', email, shopify_customer_id: signup[triggerMetadata].shopify_customer_id ?? null });
      return { data: { user: { id: 'trusted-trigger' } }, error: null };
    });
    expect(await mapUser(customer, email)).toBe('trusted-trigger');
    expect(profiles[0].shopify_customer_id).toBe(customer);
  });
  it.each(['other-customer', null])('refuses an email profile linked to %s, without caching it', async link => {
    const customer = identity(); profiles.push({ id: 'foreign', email, shopify_customer_id: link }); addAuth('foreign', link);
    expect(await mapUser(customer, email)).toBeNull();
    expect(await mapUser(customer, email)).toBeNull();
    expect(writes).toEqual([]); expect(state.create).toHaveBeenCalledTimes(2);
  });
  it('preserves an existing mapping only when admin-written proof matches', async () => {
    const customer = identity();
    profiles.push({ id: 'own', email, shopify_customer_id: customer }); addAuth('own', customer);
    expect(await mapUser(customer, email)).toBe('own');
    expect(await mapUser(customer, email)).toBe('own');
    expect(state.create).not.toHaveBeenCalled();
    expect(state.getById).toHaveBeenCalledTimes(1);
  });
  it('writes a changed name on the customer\'s own profile', async () => {
    const customer = identity();
    profiles.push({ id: 'other', first_name: 'Other' }, { id: 'own', email, shopify_customer_id: customer, first_name: 'Old' }); addAuth('own', customer);
    expect(await mapUser(customer, email, 'New')).toBe('own');
    expect(profiles.map(p => p.first_name)).toEqual(['Other', 'New']);
  });
  it('accepts a concurrent same-customer profile only with matching admin proof', async () => {
    const customer = identity();
    state.create.mockImplementationOnce(async () => {
      profiles.push({ id: 'raced', email, shopify_customer_id: customer }); addAuth('raced', customer);
      return { data: null, error: { message: 'duplicate' } };
    });
    expect(await mapUser(customer, email)).toBe('raced');
    expect(writes).toEqual([]);
  });
  it('does not treat user-editable auth metadata as identity proof', async () => {
    const customer = identity();
    profiles.push({ id: 'unlinked', email, shopify_customer_id: null });
    addAuth('unlinked', null, { user_metadata: { shopify_customer_id: customer } });
    expect(await mapUser(customer, email)).toBeNull(); expect(writes).toEqual([]);
  });
  it('does not overwrite a competing profile when an auth candidate has server-owned proof', async () => {
    const customer = identity(); profiles.push({ id: 'candidate', email, shopify_customer_id: 'different' });
    addAuth('candidate', customer);
    expect(await mapUser(customer, email)).toBeNull();
    expect(profiles[0].shopify_customer_id).toBe('different');
  });
  it('creates a new user with server-owned identity proof', async () => {
    const customer = identity(); state.create.mockResolvedValueOnce({ data: { user: { id: 'new' } }, error: null });
    expect(await mapUser(customer, email)).toBe('new');
    expect(state.create).toHaveBeenCalledWith(expect.objectContaining({ app_metadata: { shopify_customer_id: customer } }));
    expect(profiles[0]).toMatchObject({ id: 'new', shopify_customer_id: customer });
  });

  // US-15 AC50: the audit row outlives the profile's link,
  // so it must not carry the Shopify customer id itself.
  it('writes a USER_CREATED audit row that holds no Shopify customer id', async () => {
    const customer = identity(); state.create.mockResolvedValueOnce({ data: { user: { id: 'new' } }, error: null });
    expect(await mapUser(customer, email)).toBe('new');
    const created = audits.filter((a) => a.action === 'USER_CREATED');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ user_id: 'new', resource_type: 'user', resource_id: 'new', metadata: null });
    expect(JSON.stringify(audits)).not.toContain(customer);
  });
  it('does not overwrite a conflicting profile inserted after the precheck', async () => {
    competingInsert = true;
    state.create.mockResolvedValueOnce({ data: { user: { id: 'racing' } }, error: null });
    expect(await mapUser(identity(), email)).toBeNull();
    expect(profiles).toEqual([{ id: 'racing', shopify_customer_id: 'competing', email: 'competing@example.invalid' }]);
  });
  it('converges two concurrent creations of the same Shopify identity', async () => {
    const customer = identity(); let created = false;
    state.create.mockImplementation(async () => {
      if (created) return { data: null, error: { message: 'duplicate' } };
      created = true; profiles.push({ id: 'shared', email, shopify_customer_id: customer }); addAuth('shared', customer);
      return { data: { user: { id: 'shared' } }, error: null };
    });
    expect(await Promise.all([mapUser(customer, email), mapUser(customer, email)])).toEqual(['shared', 'shared']);
    expect(profiles).toHaveLength(1);
  });
  // Issue #309: Supabase Auth INSERTs the user, firing the trigger, before it
  // writes app_metadata, so the trigger files the profile with no customer id.
  it('claims the empty profile the trigger filed before the admin-written proof landed', async () => {
    const customer = identity();
    state.create.mockImplementationOnce(async () => {
      profiles.push({ id: 'trigger-first', email, shopify_customer_id: null });
      addAuth('trigger-first', customer);
      return { data: { user: { id: 'trigger-first' } }, error: null };
    });
    expect(await mapUser(customer, email, 'Synthetic', 'Person')).toBe('trigger-first');
    expect(profiles[0]).toMatchObject({ id: 'trigger-first', shopify_customer_id: customer, first_name: 'Synthetic' });
    expect(audits.map((a) => a.action)).toEqual(['USER_CREATED']);
    expect(state.warn).not.toHaveBeenCalled();
    // The next turn finds the link by customer id: no second createUser.
    state.create.mockClear();
    expect(await mapUser(customer, email)).toBe('trigger-first');
    expect(state.create).not.toHaveBeenCalled();
  });
  it('never claims an empty trigger profile without the admin-written proof', async () => {
    const customer = identity();
    state.create.mockImplementationOnce(async () => {
      profiles.push({ id: 'no-proof', email, shopify_customer_id: null });
      addAuth('no-proof', null, { user_metadata: { shopify_customer_id: customer } });
      return { data: { user: { id: 'no-proof' } }, error: null };
    });
    expect(await mapUser(customer, email)).toBeNull();
    expect(profiles[0].shopify_customer_id).toBeNull();
    expect(writes).toEqual([]);
  });
  it('preserves names when the auth trigger already inserted the same-customer profile', async () => {
    const customer = identity(); state.create.mockImplementationOnce(async () => {
      profiles.push({ id: 'triggered', email, shopify_customer_id: customer });
      return { data: { user: { id: 'triggered' } }, error: null };
    });
    expect(await mapUser(customer, email, 'Synthetic', 'Person')).toBe('triggered');
    expect(profiles[0]).toMatchObject({ first_name: 'Synthetic', last_name: 'Person' });
  });
  it('treats an email held by an auth user with no profile row as unproven: guest and a warning, never a 500', async () => {
    const customer = identity();
    expect(await mapUser(customer, email)).toBeNull();
    expect(writes).toEqual([]);
    expect(state.warn).toHaveBeenCalledTimes(1);
    expect(audits).toEqual([expect.objectContaining({ user_id: null, action: 'IDENTITY_LINK_UNPROVEN' })]);
  });
  it('refuses a legacy stored mapping without admin-written proof: no 500, no writes, no cache, a value-free warning', async () => {
    const customer = identity();
    profiles.push({ id: 'legacy', email, shopify_customer_id: customer });
    addAuth('legacy', null, { user_metadata: { shopify_customer_id: customer } });
    expect(await mapUser(customer, email)).toBeNull();
    expect(writes).toEqual([]);
    expect(state.create).not.toHaveBeenCalled();
    expect(state.warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(state.warn.mock.calls)).not.toContain(customer);
    expect(audits).toEqual([expect.objectContaining({ user_id: 'legacy', action: 'IDENTITY_LINK_UNPROVEN' })]);
    expect(JSON.stringify(audits)).not.toContain(customer);
    // Once the backfill writes the proof, the next request is accepted: the refusal was never cached.
    addAuth('legacy', customer);
    expect(await mapUser(customer, email)).toBe('legacy');
  });
  it('fails clearly on profile lookup errors before trying to create an account', async () => {
    lookupError = true; await expect(mapUser(identity(), email)).rejects.toThrow(/lookup/i);
    expect(state.create).not.toHaveBeenCalled();
  });
  it('fails clearly, uncached, when the auth user cannot be read', async () => {
    const customer = identity(); profiles.push({ id: 'unreadable', email, shopify_customer_id: customer });
    await expect(mapUser(customer, email)).rejects.toThrow(/auth user/i);
    addAuth('unreadable', customer);
    expect(await mapUser(customer, email)).toBe('unreadable');
  });
});

// US-09 AC27c: the account exists and its profile names no customer, because an
// earlier answer or link write was lost. The email only finds it.
describe('an account left without its link', () => {
  const leave = (proof: string | null, row: Partial<Profile> = {}) => {
    profiles.push({ id: 'left', email, shopify_customer_id: null, ...row });
    addAuth('left', proof, { user_metadata: { shopify_customer_id: 'forged' } });
  };
  const fillAfterRead = (read: number, link: string) => {
    const read0 = state.getById.getMockImplementation()!; let reads = 0;
    state.getById.mockImplementation(async (id: string) => {
      const answer = await read0(id);
      if (++reads === read) profiles[0].shopify_customer_id = link;
      return answer;
    });
  };

  it.each([
    ['the same email', email], ['the email in other letter case', 'Synthetic@EXAMPLE.invalid'],
  ])('is linked on a later visit with %s, then found by customer id', async (_name, visitEmail) => {
    const customer = identity(); leave(customer);
    expect(await mapUser(customer, visitEmail, 'Synthetic')).toBe('left');
    expect(profiles).toEqual([{ id: 'left', email, shopify_customer_id: customer, first_name: 'Synthetic' }]);
    expect(audits).toEqual([expect.objectContaining({ action: 'IDENTITY_LINK_REPAIRED', user_id: 'left', metadata: null })]);
    expect(state.warn).not.toHaveBeenCalled();
    expect(await mapUser(customer, visitEmail)).toBe('left');
    expect(state.create).toHaveBeenCalledTimes(1);
  });
  it('is linked on the same visit when only the answer was lost', async () => {
    const customer = identity();
    state.create.mockImplementationOnce(async () => { leave(customer); return { data: { user: null }, error: { name: 'AuthRetryableFetchError' } }; });
    expect(await mapUser(customer, email)).toBe('left');
  });
  it('gives two visits at once the same account', async () => {
    const customer = identity(); leave(customer);
    expect(await Promise.all([mapUser(customer, email), mapUser(customer, email)])).toEqual(['left', 'left']);
    expect(profiles).toHaveLength(1);
  });
  // Read 1 is the proof for the candidate, read 2 the proof for the claim.
  it.each([1, 2])('is found when the repair tool or another visit links it after proof read %i', async read => {
    const customer = identity(); leave(customer); fillAfterRead(read, customer);
    expect(await mapUser(customer, email)).toBe('left');
  });
  it.each([1, 2])('stays with another customer who was linked after proof read %i', async read => {
    const customer = identity(); leave(customer); fillAfterRead(read, 'other');
    expect(await mapUser(customer, email)).toBeNull();
    expect(profiles[0].shopify_customer_id).toBe('other');
    if (read === 1) expect(writes).toEqual([]);
  });

  const down = { code: '08006', message: `synthetic detail ${email}` };
  const timeOut = () => { throw new DOMException(`synthetic detail ${email}`, 'TimeoutError'); };
  const refused: Array<[string, (customer: string) => void]> = [
    ["another person's account with this email", () => leave(null)],
    ['proof for another customer id', () => leave('other')],
    ['a slot that names another customer', c => leave(c, { shopify_customer_id: 'other' })],
    ['two profiles with this email', c => { leave(c); profiles.push({ id: 'second', email, shopify_customer_id: null }); }],
    ['a changed email that another person holds', c => { leave(c, { email: 'old@example.invalid' }); profiles.push({ id: 'second', email, shopify_customer_id: null }); addAuth('second', null); }],
    ['an email lookup that fails', c => { leave(c); onQuery = q => 'email' in q.filters ? down : undefined; }],
    ['an email lookup that throws', c => { leave(c); onQuery = q => { if ('email' in q.filters) timeOut(); }; }],
    ['a proof read that times out', c => { leave(c); state.getById.mockImplementation(async () => timeOut()); }],
    ['a proof read that fails', c => { leave(c); state.getById.mockResolvedValue({ data: { user: null }, error: down }); }],
    ['a deleted account', c => { leave(c); authUsers.clear(); }],
    ['an account deleted before the claim', c => { leave(c); upsertFails = { ...down, code: '23503' }; onQuery = q => { if ('id' in q.filters) profiles = []; }; }],
    ['a profile deleted before the claim, its auth user still there', c => { leave(c); let gone = false; onQuery = q => { if (!gone && 'id' in q.filters) { gone = true; profiles = []; } }; }],
    ['a profile deleted during the claim, its auth user still there', c => { leave(c); onQuery = q => { if (q.write) profiles = []; }; }],
    ['an unproven profile deleted before the claim', () => { leave(null); onQuery = q => { if ('id' in q.filters) profiles = []; }; }],
    ['a claim that fails', c => { leave(c); onQuery = q => q.write ? down : undefined; }],
    ['a claim whose answer is lost', c => { leave(c); onQuery = q => { if (q.write && 'id' in q.filters) { profiles[0].shopify_customer_id = c; return down; } return undefined; }; }],
    ['a claim that is not there when read back', c => { leave(c); onQuery = q => { if ('id' in q.filters && 'shopify_customer_id' in q.filters && !q.write) profiles[0].shopify_customer_id = null; }; }],
    ['a read-back that fails', c => { leave(c); onQuery = q => 'id' in q.filters && 'shopify_customer_id' in q.filters && !q.write ? down : undefined; }],
  ];
  it.each(refused)('answers as a guest, uncached and without personal text, for %s', async (name, arrange) => {
    const logs = [vi.spyOn(console, 'warn').mockImplementation(() => {}), vi.spyOn(console, 'error').mockImplementation(() => {})];
    const customer = identity(); arrange(customer);
    const before = profiles.map(p => p.shopify_customer_id);
    expect(await mapUser(customer, email)).toBeNull();
    expect(state.warn).toHaveBeenCalledTimes(1);
    expect(audits).toEqual([expect.objectContaining({ action: 'IDENTITY_LINK_UNPROVEN' })]);
    const said = JSON.stringify([...logs.map(l => l.mock.calls), state.warn.mock.calls, audits]);
    expect(said).not.toContain(customer); expect(said).not.toContain(email);
    if (!/read-back|answer is lost/.test(name)) expect(profiles.map(p => p.shopify_customer_id)).toEqual(profiles.length ? before : []);
    // Nothing was cached: the next visit asks the database again.
    const asked = vi.fn(); onQuery = asked;
    await mapUser(customer, email).catch(() => null);
    expect(asked).toHaveBeenCalled();
    logs.forEach(l => l.mockRestore());
  });
  it.each(['left', 'new'])('keeps the link of the %s account when only the name update fails', async id => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const customer = identity();
    if (id === 'left') leave(customer);
    else state.create.mockImplementationOnce(async () => { addAuth(id, customer); return { data: { user: { id } }, error: null }; });
    onQuery = q => q.write && q.filters.shopify_customer_id === customer ? down : undefined;
    expect(await mapUser(customer, email, 'Synthetic')).toBe(id);
    expect(profiles[0].shopify_customer_id).toBe(customer);
    expect(state.warn).not.toHaveBeenCalled();
    expect(log.mock.calls).toEqual([['Profile name update failed:', expect.objectContaining({ code: '08006' })]]);
    expect(JSON.stringify(log.mock.calls)).not.toContain(email);
    log.mockRestore();
  });
  it('makes a new account for a changed email that nobody holds, and leaves the old one', async () => {
    const customer = identity(); leave(customer, { email: 'old@example.invalid' });
    state.create.mockResolvedValueOnce({ data: { user: { id: 'new' } }, error: null });
    expect(await mapUser(customer, email)).toBe('new');
    expect(profiles[0].shopify_customer_id).toBeNull();
  });
});

// US-15 AC7e: a Postgres error's message, details and hint can echo an id, an
// email or a Shopify customer id, so these logs carry only its code and status.
describe('identity failure logs', () => {
  it('a failed profile write logs its code, never its message, details or hint', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const customer = identity(); state.create.mockResolvedValueOnce({ data: { user: { id: 'new' } }, error: null });
    upsertFails = { code: '23505', message: 'duplicate key value violates unique constraint', details: `Key (shopify_customer_id)=(${customer}) already exists.`, hint: `synthetic hint ${email}` };
    await expect(mapUser(customer, email)).rejects.toThrow('Failed to create profile');
    expect(error.mock.calls).toEqual([['Failed to create profile:', { code: '23505' }]]);
    error.mockRestore();
  });
  it('US-15 AC7e (issue #926): a failed profile write throws a fixed message, never the database one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const customer = identity(); state.create.mockResolvedValueOnce({ data: { user: { id: 'new' } }, error: null });
    upsertFails = { code: '22P02', message: `invalid input syntax for type uuid: "${customer}"` };
    const failure = await mapUser(customer, email).catch((error: unknown) => error);
    expect((failure as Error).message).toBe('Failed to create profile');
    vi.mocked(console.error).mockRestore();
  });
  it('a failed audit write logs its code, never its message', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    auditInsertFails = true; auditError = { code: '22P02', message: 'invalid input syntax for type uuid: "synthetic-id-7"' };
    state.create.mockResolvedValueOnce({ data: { user: { id: 'new' } }, error: null });
    expect(await mapUser(identity(), email)).toBe('new'); // its USER_CREATED audit row fails
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    expect(error.mock.calls).toEqual([['Audit log failed:', { code: '22P02' }]]);
    error.mockRestore();
  });
});
