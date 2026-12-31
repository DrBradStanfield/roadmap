import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { allPages, verdict } from './repair-trigger-first-links';

// US-09 AC27a (issue #309): the repair links only an empty profile whose auth
// user carries admin-written proof, and never a customer another profile holds.
describe('US-09 AC27a repair verdict', () => {
  it('links an empty profile with proof that no other profile holds', () => {
    expect(verdict({ profileCustomerId: null, proof: 'c1', proofTaken: false })).toBe('link');
  });
  it('never links without admin-written proof', () => {
    expect(verdict({ profileCustomerId: null, proof: null, proofTaken: false })).toBe('no_proof');
  });
  it('never takes a customer id another profile already holds', () => {
    expect(verdict({ profileCustomerId: null, proof: 'c1', proofTaken: true })).toBe('customer_taken');
  });
  it('leaves a linked profile, and a missing one, alone', () => {
    expect(verdict({ profileCustomerId: 'c1', proof: 'c1', proofTaken: true })).toBe('already_linked');
    expect(verdict({ profileCustomerId: undefined, proof: 'c1', proofTaken: false })).toBe('no_profile');
  });
});

describe('US-09 AC27a repair scan', () => {
  it('reads past a full page, so an orphan on the second page is found', async () => {
    const rows = Array.from({ length: 501 }, (_, i) => `p${i}`);
    const calls: Array<[number, number]> = [];
    const ids = await allPages(async (from, to) => { calls.push([from, to]); return rows.slice(from, to + 1); });
    expect(ids).toEqual(rows);
    expect(calls).toEqual([[0, 499], [500, 999]]);
  });
  it('stops after a short first page', async () => {
    expect(await allPages(async () => ['only'])).toEqual(['only']);
  });
});

it('US-09 AC27a: a run links the profile with admin-written proof and a free customer id, and leaves the rest', async () => {
  type Row = Record<string, unknown>;
  const users = [['proven', 'c1', null], ['unproven', null, 'c2'], ['taken', 'c3', null]].map(([id, app, own]) =>
    ({ id, app_metadata: { shopify_customer_id: app }, user_metadata: { shopify_customer_id: own } }));
  const profiles: Row[] = [...users.map(({ id }) => ({ id, shopify_customer_id: null })), { id: 'holder', shopify_customer_id: 'c3' }];
  const from = (table: string) => {
    let rows = table === 'profiles' ? profiles : [];
    let patch: Row = {};
    const eq = (key: string, value: unknown) => { rows = rows.filter((r) => r[key] === value); return query; };
    const same = () => query;
    const query: Row = {
      eq, is: eq, select: same, gte: same, order: same, insert: same,
      update: (row: Row) => { patch = row; return query; },
      range: async () => ({ data: rows, error: null }),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (done: (v: unknown) => void) => { rows.forEach((r) => Object.assign(r, patch)); done({ error: null }); },
    };
    return query;
  };
  vi.resetModules();
  vi.doMock('@supabase/supabase-js', () => ({ createClient: () => ({ from, auth: { admin: { getUserById: async (id: string) => ({ data: { user: users.find((u) => u.id === id) }, error: null }) } } }) }));
  vi.doMock('./write-gate.mjs', () => ({ requireMergedCode: () => {} }));
  vi.stubEnv('SUPABASE_URL', 'https://example.invalid');
  vi.stubEnv('SUPABASE_SERVICE_KEY', 'synthetic');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  process.argv = ['node', fileURLToPath(new URL('./repair-trigger-first-links.ts', import.meta.url)), '--execute'];
  await import('./repair-trigger-first-links');
  await vi.waitFor(() => expect(log).toHaveBeenCalled());
  expect(profiles.map((p) => p.shopify_customer_id)).toEqual(['c1', null, null, 'c3']);
});
