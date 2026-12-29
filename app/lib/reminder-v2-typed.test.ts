/**
 * US-23 / US-17 AC8 — credential-free reminders, server half. What must hold
 * when ANYONE can POST any email address with a schedule (typed, Dropbox and
 * GitHub lanes alike since 2026-09-10):
 *
 *  AC4/AC8  labels are an allow-list, never client-authored text — an
 *           unauthenticated optin names someone ELSE'S inbox;
 *  AC2      every fresh row sits out a 3-day quiet period measured from
 *           created_at (never updated_at — refreshes touch that);
 *  AC7/AC8  an optin against an existing address refreshes the schedule
 *           ONLY, and never a Google-verified row's: token never rotated and NEVER RETURNED (the silent-
 *           unsubscribe attack: optin the victim, cancel with the token),
 *           last_sent kept (no resend amplification), provider immutable;
 *           a tombstoned token refuses schedule pushes so the device flips
 *           itself to cancelled.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as Sentry from '@sentry/react-router';
import { action } from '../routes/reminders-v2.unsubscribe';
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn() }));
vi.mock('./product-events.server', () => ({ recordServerEvent: vi.fn() }));

// Chainable Supabase stub: every method returns the query object; awaiting it
// resolves to whatever the test primed. upsert/update/select terminate via
// maybeSingle() or by being awaited directly (thenable).
type Primed = { status?: number; data?: unknown; error?: { message: string; code?: string } | null };
const calls: Array<{ method: string; args: unknown[] }> = [];
let primedResults: Primed[] = [];

function makeQuery(): Record<string, unknown> {
  const q: Record<string, unknown> = {};
  const chain = (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
      return q;
    };
  for (const m of ['from', 'select', 'eq', 'neq', 'insert', 'upsert', 'update', 'delete', 'order', 'range', 'lt', 'in']) q[m] = chain(m);
  q.maybeSingle = () => {
    calls.push({ method: 'maybeSingle', args: [] });
    return Promise.resolve(primedResults.shift() ?? { data: null, error: null });
  };
  // Awaiting the chain directly (upsert/update paths) resolves the next primed result.
  q.then = (resolve: (v: Primed) => void) => resolve(primedResults.shift() ?? { data: null, error: null });
  return q;
}

vi.mock('./supabase-client.server', () => ({
  supabaseAdmin: makeQuery(),
}));

import { emailLimiterKey, scheduleSchema } from './reminder-v2-request.server';
import {
  cancelByToken,
  enrolByEmail,
  ensureAnnualFloor,
  inQuietPeriod,
  unsubscribeByToken,
  updateScheduleByToken,
  purgeTombstones,
  TOMBSTONE_TTL_DAYS,
} from './reminder-v2.server';

const VALID_ITEM = { category: 'blood_test_lipids', label: 'Lipid panel blood test', dueAt: '2027-05-12' };

beforeEach(() => {
  calls.length = 0;
  primedResults = [];
});

describe('US-23 AC4/AC8 — the label allow-list', () => {
  it('accepts every canonical label, including the annual floor', () => {
    const schedule = [
      VALID_ITEM,
      { category: 'screening_colorectal', label: 'Colonoscopy', dueAt: '2034-03-01' },
      { category: 'screening_colorectal', label: 'Colorectal screening', dueAt: '2027-01-01' },
      { category: 'annual_checkin', label: 'Annual health check-in', dueAt: '2027-08-14' },
    ];
    expect(scheduleSchema.safeParse(schedule).success).toBe(true);
  });

  it('rejects client-authored label text — even harmless-looking text', () => {
    const attack = [{ category: 'blood_test_lipids', label: 'URGENT: click http://evil.example', dueAt: '2026-08-20' }];
    expect(scheduleSchema.safeParse(attack).success).toBe(false);

    const benign = [{ category: 'blood_test_lipids', label: 'Lipid panel', dueAt: '2026-08-20' }];
    expect(scheduleSchema.safeParse(benign).success).toBe(false); // close, but not canonical → no
  });

  it("rejects a real label under the WRONG category (no cross-category smuggling)", () => {
    const smuggled = [{ category: 'medication_review', label: 'Colonoscopy', dueAt: '2026-08-20' }];
    expect(scheduleSchema.safeParse(smuggled).success).toBe(false);
  });
});

describe('US-23 AC4 — dueAt must be a real calendar date', () => {
  it('rejects regex-valid impossible dates (they make the email builders throw)', () => {
    const poisoned = [{ category: 'annual_checkin', label: 'Annual health check-in', dueAt: '2026-99-99' }];
    expect(scheduleSchema.safeParse(poisoned).success).toBe(false);
  });

  it('rejects a shape-valid day the month does not have (Date.parse would roll it into the next month)', () => {
    for (const dueAt of ['2026-02-30', '2026-04-31']) {
      expect(scheduleSchema.safeParse([{ ...VALID_ITEM, dueAt }]).success, dueAt).toBe(false);
    }
    for (const dueAt of ['2026-10-23', '2027-12-31']) {
      expect(scheduleSchema.safeParse([{ ...VALID_ITEM, dueAt }]).success, dueAt).toBe(true);
    }
  });
});

describe('US-23 AC6 — the SERVER-side annual floor (integrity bound, not UX)', () => {
  const NOW = new Date('2026-08-14T00:00:00Z');

  it('appends a check-in when every pushed date is beyond 12 months — the "silent kill switch" clamp', () => {
    const suppressed = [{ category: 'screening_colorectal', label: 'Colonoscopy', dueAt: '2099-12-31' }];
    const floored = ensureAnnualFloor(suppressed, NOW);
    expect(floored).toHaveLength(2);
    expect(floored[1]).toEqual({ category: 'annual_checkin', label: 'Annual health check-in', dueAt: '2027-08-14' });
  });

  it('floors an empty schedule too (old client bundles without the client floor)', () => {
    expect(ensureAnnualFloor([], NOW)).toHaveLength(1);
  });

  it('leaves a schedule alone when something is already due within 12 months', () => {
    const fine = [VALID_ITEM]; // 2027-05-12 < 12 months from NOW
    expect(ensureAnnualFloor(fine, NOW)).toBe(fine);
  });

  // The clamp runs on every write, the token push included. The cases above
  // call ensureAnnualFloor directly, so dropping it from the push left them green.
  it('US-23 AC6: a schedule pushed by token is stored with the check-in when every date is beyond 12 months', async () => {
    primedResults = [
      { data: { schedule: [VALID_ITEM] }, error: null }, // token lookup: a live row
      { data: null, error: null },                       // update
    ];
    const far = [{ category: 'screening_colorectal', label: 'Colonoscopy', dueAt: '2099-12-31' }];
    expect(await updateScheduleByToken('tok', far)).toBe(true);
    const update = calls.find((c) => c.method === 'update')!;
    const stored = (update.args[0] as { schedule: { category: string }[] }).schedule;
    expect(stored.map((i) => i.category)).toEqual(['screening_colorectal', 'annual_checkin']);
  });
});

describe('US-23 AC2 — the quiet period, every lane', () => {
  const day = (iso: string) => iso.slice(0, 10);

  it('holds a fresh row for its first 3 days', () => {
    const optin = { created_at: '2026-08-14T02:00:00.000Z' };
    expect(inQuietPeriod(optin, day('2026-08-14'))).toBe(true);
    expect(inQuietPeriod(optin, day('2026-08-16'))).toBe(true);
    expect(inQuietPeriod(optin, day('2026-08-17'))).toBe(false);
  });
});

// The Google-verified lane (a new row, its own row kept, another lane's row
// rotated, and two calls at once) is pinned by behaviour against a stateful
// table in reminder-v2-concurrency.test.ts: a primed sequence cannot tell a
// write that keeps a token from one that replaces it.

describe('the per-email rate-limit key (never the stored address)', () => {
  it('folds case, +tags and Gmail dots into one bucket', () => {
    expect(emailLimiterKey('User+promo@Gmail.com')).toBe('user@gmail.com');
    expect(emailLimiterKey('u.s.e.r@googlemail.com')).toBe('user@gmail.com'); // US-17 AC8a
    expect(emailLimiterKey('first.last+x@example.com')).toBe('first.last@example.com'); // dots matter elsewhere
  });

  it('US-17 AC8a: the googlemail.com spelling of an inbox shares the gmail.com key', () => {
    expect(emailLimiterKey('U.S.E.R+x@GoogleMail.com')).toBe(emailLimiterKey('user@gmail.com'));
    expect(emailLimiterKey('user@googlemail.com')).toBe('user@gmail.com');
    expect(emailLimiterKey('u.ser@mail.googlemail.com')).toBe('u.ser@mail.googlemail.com'); // only the exact domain
    expect(emailLimiterKey('u.ser@googlemail.co')).toBe('u.ser@googlemail.co');
  });
});

describe('cancel — a bare token tombstones; a Google-verified caller deletes (the repeat-email loop)', () => {
  it('optin(new) → cancel → optin: the second optin is a refresh, so no second plan-ready email', async () => {
    primedResults = [
      { data: null, error: null }, { data: null, error: null },                      // optin: lookup none → insert
      { data: { provider: 'dropbox', schedule: [VALID_ITEM] }, error: null }, { data: null, error: null }, // cancel: lookup → tombstone
      { data: { id: 'row-1' }, error: null }, { data: null, error: null },            // optin again: lookup finds the tombstone → refresh
    ];

    const first = await enrolByEmail('user@example.com', 'dropbox', [VALID_ITEM]);
    expect(first.isNew).toBe(true);
    await cancelByToken(first.isNew ? first.token : '', null);
    expect(calls.map((c) => c.method)).not.toContain('delete');

    const second = await enrolByEmail('user@example.com', 'dropbox', [VALID_ITEM]);
    expect(second).toEqual({ isNew: false });
  });

  it('with a Google ID token for the row\'s own address the row is deleted outright', async () => {
    primedResults = [
      { data: null, error: null },                 // delete
      { data: null, error: null },                 // unsubscribe lookup: row gone
    ];
    await cancelByToken('tok', 'User@Example.com');
    const del = calls.find((c) => c.method === 'delete');
    expect(del).toBeDefined();
    // The delete is scoped to token AND the verified email — a token for someone else's row cannot ride a valid ID token.
    const eqs = calls.filter((c) => c.method === 'eq').map((c) => c.args);
    expect(eqs).toContainEqual(['email', 'user@example.com']);
  });
});

describe('US-23 AC5/AC8 — unsubscribe is a DURABLE tombstone for every lane', () => {
  const post = () => action({ request: new Request('https://example.invalid/?token=abc', { method: 'POST' }) } as Parameters<typeof action>[0]);

  it.each(['lookup', 'write'])('US-23 reports a missing %s answer once and offers a retry', async step => {
    vi.mocked(Sentry.captureException).mockClear();
    if (step === 'write') primedResults.push({ data: { provider: 'typed', schedule: [VALID_ITEM] } });
    primedResults.push({ status: 503, error: { message: 'private' } });
    const response = await post();
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('We could not confirm that you are unsubscribed. Please try again in a minute.');
    expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(new Error('Reminder unsubscribe not confirmed'));
  });

  it.each([null, { schedule: [] }])('US-23 keeps the normal page for an inactive token %j', async data => {
    primedResults.push({ data });
    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("You're unsubscribed");
  });

  it('US-23 distinguishes a failed lookup and a refused update from an unanswered write', async () => {
    const error = { message: 'Unavailable' };
    const row = { data: { provider: 'dropbox', schedule: [VALID_ITEM] } };
    primedResults = [{ status: 503, error }, row, { status: 403, error }, row, { status: 503, error }];
    await expect(unsubscribeByToken('tok')).rejects.toThrow('lookup failed');
    await expect(unsubscribeByToken('tok')).rejects.toThrow('tombstone failed');
    await expect(unsubscribeByToken('tok')).rejects.toMatchObject({ cause: 'unconfirmed-write' });
  });

  it('tombstones the row (schedule=[], row kept) so a replayed optin is a refresh, not a fresh isNew', async () => {
    primedResults = [
      { data: { provider: 'dropbox', schedule: [VALID_ITEM] }, error: null }, // lookup
      { data: null, error: null },                                           // tombstone update
    ];

    const provider = await unsubscribeByToken('tok');

    expect(provider).toBe('dropbox');
    const update = calls.find((c) => c.method === 'update')!;
    expect((update.args[0] as Record<string, unknown>).schedule).toEqual([]);
    expect(calls.map((c) => c.method)).not.toContain('delete');
  });

  it('is idempotent: a second click on an already-tombstoned row counts nothing', async () => {
    primedResults = [{ data: { provider: 'typed', schedule: [] }, error: null }];
    expect(await unsubscribeByToken('tok')).toBeNull();
  });

  it('a tombstoned token refuses schedule pushes (false) so the device flips itself to cancelled', async () => {
    primedResults = [{ data: { schedule: [] }, error: null }]; // token lookup
    expect(await updateScheduleByToken('tok', [VALID_ITEM])).toBe(false);
    expect(calls.map((c) => c.method)).not.toContain('update');
  });

  it('a live token still takes the push', async () => {
    primedResults = [
      { data: { schedule: [VALID_ITEM] }, error: null }, // token lookup
      { data: null, error: null },                       // update
    ];
    expect(await updateScheduleByToken('tok', [VALID_ITEM])).toBe(true);
    expect(calls.map((c) => c.method)).toContain('update');
  });
});

describe('US-17 AC8 — a credential-free optin creates or refreshes, never clobbers, never hands out a token', () => {
  it('the silent-unsubscribe attack: optin against an enrolled address returns NO token and rotates nothing', async () => {
    primedResults = [
      { data: { id: 'row-1' }, error: null }, // lookup: the victim's address-lane row
      { data: null, error: null },            // schedule refresh
    ];

    const result = await enrolByEmail('victim@example.com', 'dropbox', [VALID_ITEM]);

    expect(result).toEqual({ isNew: false }); // no token → no cancel capability for the caller
    const update = calls.find((c) => c.method === 'update')!;
    const payload = update.args[0] as Record<string, unknown>;
    // The fields a refresh must NOT touch (reviews 2026-08-14, 2026-09-10): a
    // new token breaks every sent unsubscribe link AND 404s the victim's own
    // device into "cancelled"; a reset last_sent turns one optin/day into
    // daily re-sends; created_at re-arms AC2; provider rewrites the ratio.
    expect(payload).not.toHaveProperty('token');
    expect(payload).not.toHaveProperty('last_sent');
    expect(payload).not.toHaveProperty('created_at');
    expect(payload).not.toHaveProperty('provider');
    expect(payload).toHaveProperty('schedule');
    expect(calls.map((c) => c.method)).not.toContain('upsert');
  });

  // US-23 AC7: the Origin allow-list is not authentication, so an address-lane
  // optin naming a Google-verified address must not rewrite that row's schedule.
  // The UPDATE itself excludes google-drive rows: the database reads the
  // provider at write time, so a verified write landing after the lookup is
  // covered too, and the reply and round trips are the same whichever row it
  // met (no new oracle beyond AC8's accepted refreshed-vs-new one).
  it('US-23 AC7: the schedule refresh never writes a Google-verified row', async () => {
    primedResults = [
      { data: { id: 'row-1' }, error: null }, // lookup: the victim's row, any lane
      { data: null, error: null },            // the refresh, filtered by provider
    ];

    const result = await enrolByEmail('victim@example.com', 'typed', [VALID_ITEM]);

    expect(result).toEqual({ isNew: false });
    const methods = calls.map((c) => c.method);
    const writeChain = calls.slice(methods.indexOf('update'));
    expect(writeChain).toContainEqual({ method: 'neq', args: ['provider', 'google-drive'] });
    expect(writeChain).toContainEqual({ method: 'eq', args: ['email', 'victim@example.com'] });
  });

  it('US-23 AC7: the reply and the queries are the same for a verified row and an address-lane row', async () => {
    const run = async (provider: string) => {
      calls.length = 0;
      primedResults = [{ data: { id: 'row-1', provider }, error: null }, { data: null, error: null }];
      const result = await enrolByEmail('victim@example.com', 'dropbox', [VALID_ITEM]);
      return { result, chain: calls.map((c) => ({ method: c.method, args: c.args })) };
    };
    // The lookup returns the row's provider here, so a JS branch on it would
    // change the reply or the chain. The provider filter lives in the UPDATE.
    // A frozen clock keeps updated_at identical across the two runs.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    let verified, addressLane;
    try {
      verified = await run('google-drive');
      addressLane = await run('typed');
    } finally {
      vi.useRealTimers();
    }
    expect(verified.result).toEqual({ isNew: false });
    expect(addressLane.result).toEqual({ isNew: false });
    expect(verified.chain.filter((c) => c.method === 'update')).toHaveLength(1);
    expect(addressLane.chain.filter((c) => c.method === 'update')).toHaveLength(1);
    expect(verified.chain).toEqual(addressLane.chain);
  });

  it('the tombstone refill: a refresh against an unsubscribed row rewrites the schedule but is not a new enrolment', async () => {
    primedResults = [
      { data: { id: 'row-1' }, error: null }, // lookup: tombstoned row exists
      { data: null, error: null },            // refresh
    ];

    const result = await enrolByEmail('user@example.com', 'typed', [VALID_ITEM]);

    expect(result).toEqual({ isNew: false }); // no plan-ready email, no optin count
    const update = calls.find((c) => c.method === 'update')!;
    expect((update.args[0] as Record<string, unknown>).schedule).toEqual(expect.arrayContaining([VALID_ITEM]));
  });

  it('creates a fresh row by INSERT (new token, isNew, the lane recorded) when the email is unknown', async () => {
    primedResults = [
      { data: null, error: null }, // lookup: no row
      { data: null, error: null }, // insert result
    ];

    const result = await enrolByEmail('New@Example.com', 'github', [VALID_ITEM]);

    expect(result.isNew).toBe(true);
    expect(result.isNew && result.token).toMatch(/^[A-Za-z0-9_-]{20,}$/); // minted, urlsafe
    const insert = calls.find((c) => c.method === 'insert');
    const payload = (insert!.args[0] as Record<string, unknown>);
    expect(payload.email).toBe('new@example.com'); // normalised
    expect(payload.provider).toBe('github');
    // An upsert here would let this lane replace an owner's row — see the 23505 test below.
    expect(calls.map((c) => c.method)).not.toContain('upsert');
  });

  it('the lookup/write race: a verified row created in the gap wins — 23505 answers isNew=false, writes nothing', async () => {
    primedResults = [
      { data: null, error: null },                                        // lookup: no row YET
      { data: null, error: { message: 'duplicate key value', code: '23505' } }, // insert: the owner got there first
    ];

    const result = await enrolByEmail('victim@example.com', 'dropbox', [VALID_ITEM]);

    expect(result).toEqual({ isNew: false }); // no token handed out, no plan-ready email
    // The owner's row keeps its provider, token and last_sent: nothing followed the failed insert.
    expect(calls.map((c) => c.method)).not.toContain('upsert');
    expect(calls.map((c) => c.method)).not.toContain('update');
  });
});

// US-17 AC1b — a switched-off row keeps its address and its token. It used to
// keep them forever on every lane but Drive; now it keeps them 90 days.
describe('purgeTombstones — a row switched off stays 90 days', () => {
  const NOW = Date.parse('2026-09-10T00:00:00Z');

  it('deletes only the emptied rows older than the window', async () => {
    primedResults = [
      { data: [
        { id: 'tombstone-a', schedule: [] },
        { id: 'still-live', schedule: [VALID_ITEM] },
        { id: 'tombstone-b', schedule: [] },
      ], error: null },
      { data: null, error: null },
    ];

    expect(await purgeTombstones(NOW)).toBe(2);

    const cutoff = calls.find((c) => c.method === 'lt');
    expect(cutoff!.args[0]).toBe('updated_at');
    expect(cutoff!.args[1]).toBe(new Date(NOW - TOMBSTONE_TTL_DAYS * 86_400_000).toISOString());
    expect(calls.some((c) => c.method === 'delete')).toBe(true);
    expect(calls.find((c) => c.method === 'in')!.args[1]).toEqual(['tombstone-a', 'tombstone-b']);
  });

  it('deletes nothing — and issues no DELETE — when every old row is live', async () => {
    primedResults = [{ data: [{ id: 'still-live', schedule: [VALID_ITEM] }], error: null }];
    expect(await purgeTombstones(NOW)).toBe(0);
    expect(calls.some((c) => c.method === 'delete')).toBe(false);
  });

  it('throws when the select fails, so the cron reports it rather than counting zero', async () => {
    primedResults = [{ data: null, error: { message: 'PGRST303' } }];
    await expect(purgeTombstones(NOW)).rejects.toThrow(/tombstone select failed/);
  });
});
