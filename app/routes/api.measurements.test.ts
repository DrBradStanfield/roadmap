/**
 * US-23 AC8 — the capture route's abuse bounds, pinned at the ROUTE level.
 *
 * The 2026-08-14 adversarial review found the "one plan-ready email per
 * address ever" claim had three bypasses, all reachable only through this
 * route — and no test touched it. These pin the fixed semantics:
 *
 *  - the plan-ready email fires ONLY on a NEW enrolment (isNew);
 *  - a schedule-less body (attacker or stale bundle) sends NOTHING;
 *  - a capture against a cloud-enrolled address sends NOTHING;
 *  - a replayed capture (refresh) sends NOTHING;
 *  - the response is CONSTANT — no membership oracle;
 *  - reminder_optin is counted server-side, on new enrolments only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { sendPlanReadyEmail as realSend } from '../lib/email.server';
import type { Enrolment } from '../lib/reminder-v2.server';

const enrolByEmail = vi.fn<(email: string, provider: string, s: unknown) => Promise<Enrolment>>();
const sendPlanReadyEmail = vi.fn<typeof realSend>(async () => true);
const subscribeUnlessRefused = vi.fn(async () => {});
const recordServerEvent = vi.fn(async () => {});

vi.mock('../shopify.server', () => ({
  authenticate: { public: { appProxy: vi.fn(async () => ({})) } },
}));
vi.mock('../lib/klaviyo.server', () => ({
  subscribeUnlessRefused: (...a: unknown[]) => subscribeUnlessRefused(...(a as [])),
}));
vi.mock('../lib/email.server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendPlanReadyEmail: (...a: Parameters<typeof realSend>) => sendPlanReadyEmail(...a),
}));
vi.mock('../lib/reminder-v2.server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  enrolByEmail: (email: string, provider: string, s: unknown) => enrolByEmail(email, provider, s),
}));
vi.mock('../lib/product-events.server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  recordServerEvent: (...a: unknown[]) => recordServerEvent(...(a as [])),
}));

import { action } from './api.measurements';
import { authenticate } from '../shopify.server';
import { SMALL_BODY_CAP } from '../lib/capped-body.server';
import { streamingPost } from '../lib/capped-body.test-helpers';
import { ipKeyedLimitCases } from '../lib/ip-key.test-helpers';

const SCHEDULE = [{ category: 'blood_test_lipids', label: 'Lipid panel blood test', dueAt: '2027-05-12' }];
let emailCounter = 0;

function capture(body: Record<string, unknown>): Request {
  return new Request('https://health-tool-app.fly.dev/api/measurements', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.${emailCounter}.${emailCounter}` },
    body: JSON.stringify({ klaviyoCapture: body }),
  });
}

/** Fresh address per test — the per-email/per-IP limiters are process-global. */
function freshEmail(): string {
  emailCounter += 1;
  return `user${emailCounter}@example.com`;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('US-23 AC8 — plan-ready email fires ONLY on a new enrolment', () => {
  it('new enrolment: exactly one send, carrying the calendar + unsubscribe, and one server-side optin count', async () => {
    enrolByEmail.mockResolvedValue({ token: 'tok-new', isNew: true });
    const email = freshEmail();

    const res = await action({ request: capture({ email, schedule: SCHEDULE }) } as never);

    expect(res.status).toBe(200);
    expect(sendPlanReadyEmail).toHaveBeenCalledTimes(1);
    const [sentTo, lane, options = {}] = sendPlanReadyEmail.mock.calls[0];
    expect(sentTo).toBe(email);
    // US-22 AC12: the capture button is the guest lane, so the email says the
    // plan lives in the browser it was made in, not in a cloud.
    expect(lane).toBe('guest');
    expect(options.schedule).toEqual(SCHEDULE);
    expect(options.unsubscribeUrl).toContain('/reminders-v2/unsubscribe?token=tok-new');
    expect(recordServerEvent).toHaveBeenCalledWith('reminder_optin', { provider: 'typed' });
  });

  it('schedule-less body (attacker / stale bundle): NO email, NO enrolment', async () => {
    const res = await action({ request: capture({ email: freshEmail() }) } as never);

    expect(res.status).toBe(200);
    expect(enrolByEmail).not.toHaveBeenCalled();
    expect(sendPlanReadyEmail).not.toHaveBeenCalled();
  });

  it('capture against an already-enrolled address (any lane — a refresh, isNew=false): NO email, NO optin count', async () => {
    enrolByEmail.mockResolvedValue({ isNew: false });

    await action({ request: capture({ email: freshEmail(), schedule: SCHEDULE }) } as never);

    expect(sendPlanReadyEmail).not.toHaveBeenCalled();
    expect(recordServerEvent).not.toHaveBeenCalled();
  });

  it('a Supabase failure degrades to no-email, capture still succeeds (the PDF is the delivery)', async () => {
    enrolByEmail.mockRejectedValue(new Error('supabase down'));

    const res = await action({ request: capture({ email: freshEmail(), schedule: SCHEDULE }) } as never);

    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
    expect(sendPlanReadyEmail).not.toHaveBeenCalled();
  });
});

describe('US-17 AC8a: the 5 a day per email counts both Gmail spellings of one inbox', () => {
  it('four sends to gmail.com and one to googlemail.com use up the day for both spellings', async () => {
    enrolByEmail.mockResolvedValue({ token: 'tok-new', isNew: true });
    freshEmail(); // a fresh client IP for this case
    const send = (email: string) => action({ request: capture({ email, schedule: SCHEDULE }) } as never);
    for (let i = 0; i < 4; i++) expect((await send('capture.inbox@gmail.com')).status).toBe(200);
    expect((await send('capture.inbox@googlemail.com')).status).toBe(200);
    // Only the count is shared: the row and the email keep the googlemail.com address.
    expect(enrolByEmail).toHaveBeenLastCalledWith('capture.inbox@googlemail.com', 'typed', SCHEDULE);
    expect(sendPlanReadyEmail).toHaveBeenLastCalledWith('capture.inbox@googlemail.com', 'guest', expect.anything());

    expect((await send('capture.inbox@googlemail.com')).status).toBe(429);
    expect((await send('capture.inbox@gmail.com')).status).toBe(429);
    expect(enrolByEmail).toHaveBeenCalledTimes(5);
    expect(sendPlanReadyEmail).toHaveBeenCalledTimes(5);
  });
});

describe('no membership oracle — the response is constant', () => {
  it('returns an identical body for new and refreshed captures', async () => {
    enrolByEmail.mockResolvedValueOnce({ token: 't1', isNew: true });
    const a = await (await action({ request: capture({ email: freshEmail(), schedule: SCHEDULE }) } as never)).json();

    enrolByEmail.mockResolvedValueOnce({ isNew: false });
    const b = await (await action({ request: capture({ email: freshEmail(), schedule: SCHEDULE }) } as never)).json();

    expect(a).toEqual(b);
    expect(a).not.toHaveProperty('enrolled');
  });
});

describe('input hardening', () => {
  it('rejects a schedule with a non-canonical label at the route boundary', async () => {
    const res = await action({
      request: capture({
        email: freshEmail(),
        schedule: [{ category: 'blood_test_lipids', label: 'You have HIV — call now', dueAt: '2026-08-20' }],
      }),
    } as never);

    expect(res.status).toBe(400);
    expect(enrolByEmail).not.toHaveBeenCalled();
    expect(sendPlanReadyEmail).not.toHaveBeenCalled();
  });

  it('every valid capture goes through the check for an earlier unsubscribe (US-18 AC2)', async () => {
    enrolByEmail.mockResolvedValue({ token: 't', isNew: false });
    const email = freshEmail();

    await action({ request: capture({ email, schedule: SCHEDULE }) } as never);

    expect(subscribeUnlessRefused).toHaveBeenCalledWith(email);
  });
});

// US-23: the app-proxy signature is the capture's only gate; the mock above
// passes it, so this case refuses once and holds that the route still asks.
describe('an unsigned capture stops at the app-proxy check', () => {
  it('rethrows the refusal: no Klaviyo subscribe, no enrolment, no email', async () => {
    const refusal = new Response('Bad Request', { status: 400 });
    vi.mocked(authenticate.public.appProxy).mockRejectedValueOnce(refusal);

    await expect(action({ request: capture({ email: freshEmail(), schedule: SCHEDULE }) } as never)).rejects.toBe(refusal);

    expect(subscribeUnlessRefused).not.toHaveBeenCalled();
    expect(enrolByEmail).not.toHaveBeenCalled();
    expect(sendPlanReadyEmail).not.toHaveBeenCalled();
  });
});

describe('api.measurements body cap (US-09 AC25)', () => {
  it('answers 413 to a chunked body over 64 KB and stops reading', async () => {
    const { request, pulled } = streamingPost('https://health-tool-app.fly.dev/api/measurements', 100 * SMALL_BODY_CAP);
    const res = await action({ request } as never);
    expect(res.status).toBe(413);
    expect(pulled.bytes).toBeLessThanOrEqual(SMALL_BODY_CAP + 2 * 16 * 1024);
    expect(subscribeUnlessRefused).not.toHaveBeenCalled();
  });
});

describe('US-52 AC4k: the email capture limit per IP keys on the one per-IP bucket', () => {
  const SHOPIFY_EGRESS = '35.1.2.3';
  ipKeyedLimitCases({
    limit: 20, windowMs: 60 * 60_000, v6: '2001:db8:c1', v4: '100.74',
    allowed: async (ip) => (await action({
      request: new Request('https://health-tool-app.fly.dev/api/measurements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'fly-client-ip': SHOPIFY_EGRESS, 'X-Forwarded-For': `${ip}, ${SHOPIFY_EGRESS}` },
        body: JSON.stringify({ klaviyoCapture: { email: freshEmail() } }),
      }),
    } as never)).status !== 429,
  });
});
