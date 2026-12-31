/**
 * US-17 AC7–AC10 — the reminders route, at the HTTP boundary:
 *  - every limiter fires BEFORE any write and before the plan-ready send;
 *  - the Drive branch needs a VALID Google ID token — an address alone is not
 *    a Drive optin at all, it is 400 at the schema (a squatter who could enrol
 *    as 'google-drive' would keep the cancel capability across the inbox
 *    owner's own verification);
 *  - the oracle reply leaks nothing on the ADDRESS lane: exactly {token,email}
 *    for a new row, exactly {refreshed:true,email} for an existing one. The
 *    verified lane always gets its token back — new device or rotated, the
 *    owner proved the inbox;
 *  - cancel tombstones on a bare token and passes a verified email through
 *    only when the ID token checks out.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const enrolByEmail = vi.fn<(email: string, provider: string, s: unknown) => Promise<{ token: string; isNew: true } | { isNew: false }>>();
const upsertVerifiedOptin = vi.fn<(email: string, s: unknown) => Promise<{ token: string; isNew: boolean }>>();
const verifyGoogleIdToken = vi.fn<(t: string) => Promise<string | null>>();
const cancelByToken = vi.fn(async () => {});
const sendPlanReadyEmail = vi.fn(async () => true);
const recordServerEvent = vi.fn(async () => {});

vi.mock('../lib/supabase-guest.server', () => ({ hashClientIp: (ip: string) => `h:${ip}` }));
vi.mock('../lib/supabase-client.server', () => ({ supabaseAdmin: null }));
const subscribeUnlessRefused = vi.fn(async (_email: string) => {});
vi.mock('../lib/klaviyo.server', () => ({ subscribeToKlaviyo: vi.fn(async () => {}), subscribeUnlessRefused: (email: string) => subscribeUnlessRefused(email) }));
vi.mock('../lib/email.server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendPlanReadyEmail: (...a: unknown[]) => sendPlanReadyEmail(...(a as [])),
}));
vi.mock('../lib/reminder-v2-request.server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  verifyGoogleIdToken: (t: string) => verifyGoogleIdToken(t),
}));
vi.mock('../lib/reminder-v2.server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  enrolByEmail: (e: string, p: string, s: unknown) => enrolByEmail(e, p, s),
  upsertVerifiedOptin: (e: string, s: unknown) => upsertVerifiedOptin(e, s),
  cancelByToken: (...a: unknown[]) => cancelByToken(...(a as [])),
}));
vi.mock('../lib/product-events.server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  recordServerEvent: (...a: unknown[]) => recordServerEvent(...(a as [])),
}));

import { action } from './api.reminders-v2';
import { SMALL_BODY_CAP } from '../lib/capped-body.server';
import { streamingPost } from '../lib/capped-body.test-helpers';
import { ipKeyedLimitCases } from '../lib/ip-key.test-helpers';

const SCHEDULE = [{ category: 'blood_test_lipids', label: 'Lipid panel blood test', dueAt: '2027-05-12' }];
let ipCounter = 0;
/** Unique IP per call unless given — the per-IP limiters are module-global. */
function post(body: unknown, ip = `10.0.0.${++ipCounter}`): Request {
  return new Request('https://health-tool-app.fly.dev/api/reminders-v2', {
    method: 'POST',
    headers: { Origin: 'https://drstanfield.com', 'fly-client-ip': ip },
    body: JSON.stringify(body),
  });
}
let emailCounter = 0;
const freshEmail = () => `person${++emailCounter}@example.com`;

beforeEach(() => {
  vi.clearAllMocks();
  enrolByEmail.mockResolvedValue({ token: 'tok-new', isNew: true });
  upsertVerifiedOptin.mockResolvedValue({ token: 'tok-drive', isNew: true });
  verifyGoogleIdToken.mockResolvedValue('drive@example.com');
});

describe('the oracle reply shape', () => {
  it('new address: exactly {token, email}, one plan-ready send, one server-side optin count', async () => {
    const email = freshEmail();
    const res = await action({ request: post({ op: 'optin', provider: 'dropbox', email, schedule: SCHEDULE }) } as never);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: 'tok-new', email });
    expect(sendPlanReadyEmail).toHaveBeenCalledExactlyOnceWith(email, 'cloud', {
      schedule: SCHEDULE, unsubscribeUrl: expect.stringMatching(/\/reminders-v2\/unsubscribe\?token=tok-new$/),
    });
    expect(recordServerEvent).toHaveBeenCalledWith('reminder_optin', { provider: 'dropbox' });
  });

  // US-22 AC12: this route's opt-in needs a connected cloud (the widget refuses
  // it without one), so its plan-ready email says the plan is in their cloud.
  it.each([
    { provider: 'dropbox', email: 'cloud-lane-dbx@example.com' },
    { provider: 'typed', email: 'cloud-lane-typed@example.com' },
    { provider: 'google-drive', idToken: 'good' },
  ])('a new $provider enrolment sends the plan-ready email in the cloud lane', async (identity) => {
    await action({ request: post({ op: 'optin', ...identity, schedule: SCHEDULE }) } as never);

    expect(sendPlanReadyEmail).toHaveBeenCalledTimes(1);
    expect((sendPlanReadyEmail.mock.calls[0] as unknown[])[1]).toBe('cloud');
  });

  it('existing address-lane row: exactly {refreshed: true, email} — no token, no send, no count', async () => {
    enrolByEmail.mockResolvedValue({ isNew: false });
    const email = freshEmail();
    const res = await action({ request: post({ op: 'optin', provider: 'github', email, schedule: SCHEDULE }) } as never);

    expect(await res.json()).toEqual({ refreshed: true, email });
    expect(sendPlanReadyEmail).not.toHaveBeenCalled();
    expect(recordServerEvent).not.toHaveBeenCalled();
  });
});

// The Origin allow-list is this route's only gate. Every other case sends an
// allowed Origin, so these hold that a foreign, lookalike or missing one writes
// nothing. The lookalike starts with an allowed Origin, so a prefix match would
// let it through.
describe('US-17: the Origin check comes before any write', () => {
  it.each([['https://evil.example'], ['https://drstanfield.com.evil.example'], [null]])('refuses Origin %s with 403 and no write', async (origin) => {
    const headers: Record<string, string> = { 'fly-client-ip': `10.0.0.${++ipCounter}` };
    if (origin) headers.Origin = origin;
    const res = await action({ request: new Request('https://health-tool-app.fly.dev/api/reminders-v2', {
      method: 'POST', headers, body: JSON.stringify({ op: 'optin', provider: 'dropbox', email: freshEmail(), schedule: SCHEDULE }),
    }) } as never);

    expect(res.status).toBe(403);
    expect(enrolByEmail).not.toHaveBeenCalled();
    expect(sendPlanReadyEmail).not.toHaveBeenCalled();
  });
});

// The schema's own rule: a typed marketing address transits to Klaviyo and is
// never stored in the reminder row (US-17).
describe('the reminder row holds the typed address, never the marketing one', () => {
  it('enrols the typed address when a different marketingEmail is sent', async () => {
    const email = freshEmail();
    await action({ request: post({ op: 'optin', provider: 'typed', email, schedule: SCHEDULE, marketingEmail: 'other@example.com' }) } as never);

    expect(enrolByEmail).toHaveBeenCalledTimes(1);
    expect(enrolByEmail.mock.calls[0][0]).toBe(email);
  });
});

describe('US-18 AC10: signing in joins the newsletter once', () => {
  beforeEach(() => subscribeUnlessRefused.mockClear());

  it('joins the address Google vouched for, and a new Dropbox address', async () => {
    upsertVerifiedOptin.mockResolvedValue({ token: 'tok-drive', isNew: true });
    await action({ request: post({ op: 'optin', provider: 'google-drive', idToken: 'good', schedule: SCHEDULE, newsletterShown: true }) } as never);
    const email = freshEmail();
    await action({ request: post({ op: 'optin', provider: 'dropbox', email, schedule: SCHEDULE, newsletterShown: true }) } as never);
    expect(subscribeUnlessRefused.mock.calls).toEqual([['drive@example.com'], [email]]);
  });

  it.each([
    ['a page that did not show the sentence', { provider: 'dropbox' }, true],
    ['an address already enrolled', { provider: 'dropbox', newsletterShown: true }, false],
    ['GitHub', { provider: 'github', newsletterShown: true }, true],
    ['a typed address', { provider: 'typed', newsletterShown: true }, true],
  ])('joins nobody from %s', async (_name, fields, isNew) => {
    enrolByEmail.mockResolvedValue(isNew ? { token: 'tok', isNew: true } : { isNew: false });
    const res = await action({ request: post({ op: 'optin', email: freshEmail(), schedule: SCHEDULE, ...fields }) } as never);
    expect(res.status).toBe(200);
    expect(subscribeUnlessRefused).not.toHaveBeenCalled();
  });
});

describe('the Drive branch', () => {
  it('requires a VALID ID token: an invalid one is 401 with no write', async () => {
    verifyGoogleIdToken.mockResolvedValue(null);
    const res = await action({ request: post({ op: 'optin', provider: 'google-drive', idToken: 'forged', schedule: SCHEDULE }) } as never);

    expect(res.status).toBe(401);
    expect(upsertVerifiedOptin).not.toHaveBeenCalled();
    expect(enrolByEmail).not.toHaveBeenCalled();
  });

  it('a valid ID token enrols the address Google vouched for, through the verified path', async () => {
    const res = await action({ request: post({ op: 'optin', provider: 'google-drive', idToken: 'good', schedule: SCHEDULE }) } as never);

    expect(await res.json()).toEqual({ token: 'tok-drive', email: 'drive@example.com' });
    expect(upsertVerifiedOptin).toHaveBeenCalledWith('drive@example.com', expect.anything());
    expect(enrolByEmail).not.toHaveBeenCalled();
  });

  it("provider 'google-drive' with only an address is rejected at the schema — it never becomes an address-lane row", async () => {
    const res = await action({ request: post({ op: 'optin', provider: 'google-drive', email: freshEmail(), schedule: SCHEDULE }) } as never);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid input' });
    expect(upsertVerifiedOptin).not.toHaveBeenCalled();
    expect(enrolByEmail).not.toHaveBeenCalled();
  });

  it('existing Google-verified address: the reply carries the token, with no plan-ready email and no optin count', async () => {
    upsertVerifiedOptin.mockResolvedValue({ token: 'tok-drive', isNew: false });
    const res = await action({ request: post({ op: 'optin', provider: 'google-drive', idToken: 'good', schedule: SCHEDULE }) } as never);

    expect(await res.json()).toEqual({ token: 'tok-drive', email: 'drive@example.com' });
    expect(sendPlanReadyEmail).not.toHaveBeenCalled();
    expect(recordServerEvent).not.toHaveBeenCalled();
  });
});

describe('limits fire before any write and before the plan-ready send', () => {
  it('per email: the 6th optin for one inbox in a day is 429 — and a +tag / Gmail-dot variant shares the bucket', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await action({ request: post({ op: 'optin', provider: 'typed', email: 'victim@gmail.com', schedule: SCHEDULE }) } as never)).status).toBe(200);
    }
    enrolByEmail.mockClear();
    sendPlanReadyEmail.mockClear();

    const res = await action({ request: post({ op: 'optin', provider: 'typed', email: 'v.i.c.t.i.m+again@Gmail.com', schedule: SCHEDULE }) } as never);

    expect(res.status).toBe(429);
    expect(enrolByEmail).not.toHaveBeenCalled();
    expect(sendPlanReadyEmail).not.toHaveBeenCalled();
  });

  it('US-17 AC8a: four optins on gmail.com and one on googlemail.com use up the day for both spellings', async () => {
    const optin = (email: string) => action({ request: post({ op: 'optin', provider: 'typed', email, schedule: SCHEDULE }) } as never);
    for (let i = 0; i < 4; i++) expect((await optin('optin.inbox@gmail.com')).status).toBe(200);
    expect((await optin('optin.inbox@googlemail.com')).status).toBe(200);
    // Only the count is shared: the row and the email keep the googlemail.com address.
    expect(enrolByEmail).toHaveBeenLastCalledWith('optin.inbox@googlemail.com', 'typed', SCHEDULE);
    expect(sendPlanReadyEmail).toHaveBeenLastCalledWith('optin.inbox@googlemail.com', 'cloud', expect.anything());

    expect((await optin('optin.inbox@googlemail.com')).status).toBe(429);
    expect((await optin('optin.inbox@gmail.com')).status).toBe(429);
    expect(enrolByEmail).toHaveBeenCalledTimes(5);
    expect(sendPlanReadyEmail).toHaveBeenCalledTimes(5);
  });

  it('per IP: a burst from one address is 429 before any write', async () => {
    const ip = '203.0.113.7';
    let blocked = false;
    for (let i = 0; i < 25 && !blocked; i++) {
      const res = await action({ request: post({ op: 'optin', provider: 'typed', email: freshEmail(), schedule: SCHEDULE }, ip) } as never);
      if (res.status === 429) blocked = true;
    }
    const writesBefore = enrolByEmail.mock.calls.length;
    expect(blocked).toBe(true);
    expect(writesBefore).toBeLessThanOrEqual(20);

    enrolByEmail.mockClear();
    await action({ request: post({ op: 'optin', provider: 'typed', email: freshEmail(), schedule: SCHEDULE }, ip) } as never);
    expect(enrolByEmail).not.toHaveBeenCalled();
  });
});

describe('cancel', () => {
  it('a bare token tombstones (no verified email passed)', async () => {
    const res = await action({ request: post({ op: 'cancel', token: 'cap-token' }) } as never);

    expect(res.status).toBe(200);
    expect(cancelByToken).toHaveBeenCalledWith('cap-token', null);
  });

  it('a valid Google ID token passes the verified address through (the delete path)', async () => {
    await action({ request: post({ op: 'cancel', token: 'cap-token', idToken: 'good' }) } as never);
    expect(cancelByToken).toHaveBeenCalledWith('cap-token', 'drive@example.com');
  });

  it('an invalid ID token degrades to the tombstone, never an error', async () => {
    verifyGoogleIdToken.mockResolvedValue(null);
    const res = await action({ request: post({ op: 'cancel', token: 'cap-token', idToken: 'forged' }) } as never);

    expect(res.status).toBe(200);
    expect(cancelByToken).toHaveBeenCalledWith('cap-token', null);
  });
});

describe('api.reminders-v2 body cap (US-09 AC25)', () => {
  it('answers 413 to a chunked body over 64 KB and stops reading', async () => {
    const { request, pulled } = streamingPost('https://health-tool-app.fly.dev/api/reminders-v2', 100 * SMALL_BODY_CAP, {
      headers: { Origin: 'https://drstanfield.com', 'fly-client-ip': `10.0.0.${++ipCounter}` },
    });
    const res = await action({ request } as never);
    expect(res.status).toBe(413);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://drstanfield.com');
    expect(pulled.bytes).toBeLessThanOrEqual(SMALL_BODY_CAP + 2 * 16 * 1024);
    expect(enrolByEmail).not.toHaveBeenCalled();
  });
});

describe('US-52 AC4k: the reminders requests limit per IP keys on the one per-IP bucket', () => {
  ipKeyedLimitCases({
    limit: 20, windowMs: 60_000, v6: '2001:db8:21', v4: '100.76',
    allowed: async (ip) => (await action({ request: post({ op: 'cancel', token: 'cap-token' }, ip) } as never)).status !== 429,
  });
});

describe('US-52 AC4k: the reminders opt-in limit per IP keys on the one per-IP bucket', () => {
  // A minute between opt-ins, so the 20-a-minute requests limit never decides: only the 20-an-hour opt-in one.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 10, 25, 12) }); });
  afterEach(() => { vi.useRealTimers(); });
  ipKeyedLimitCases({
    limit: 20, windowMs: 60 * 60_000, v6: '2001:db8:22', v4: '100.77',
    allowed: async (ip) => {
      const res = await action({ request: post({ op: 'optin', provider: 'typed', email: freshEmail(), schedule: SCHEDULE }, ip) } as never);
      vi.setSystemTime(Date.now() + 61_000);
      return res.status !== 429;
    },
  });
});
