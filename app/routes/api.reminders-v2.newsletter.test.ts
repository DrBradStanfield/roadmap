/**
 * US-23 AC11a: the newsletter box in the reminders control. The box and the reminder are apart:
 * the reminder has one outcome whatever the list answers. The list module, the Google check and
 * the limits are the real ones, over a fake fetch that refuses every other host.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => vi.fn());
const enrolByEmail = vi.hoisted(() => vi.fn());
const upsertVerifiedOptin = vi.hoisted(() => vi.fn());
const sendPlanReadyEmail = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => true));
const recordServerEvent = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@sentry/react-router', () => ({ captureException: captured, captureMessage: captured }));
vi.mock('../lib/supabase-client.server', () => ({ supabaseAdmin: null }));
vi.mock('../lib/supabase-guest.server', () => ({ hashClientIp: (ip: string) => `h:${ip}` }));
vi.mock('../lib/email.server', async (importOriginal) => ({ ...(await importOriginal<object>()), sendPlanReadyEmail }));
vi.mock('../lib/product-events.server', async (importOriginal) => ({ ...(await importOriginal<object>()), recordServerEvent }));
vi.mock('../lib/reminder-v2.server', async (importOriginal) => ({ ...(await importOriginal<object>()), enrolByEmail, upsertVerifiedOptin }));

import { action } from './api.reminders-v2';

const SCHEDULE = [{ category: 'blood_test_lipids', label: 'Lipid panel blood test', dueAt: '2027-05-12' }];
const consent = (consent: string, suppression: unknown[] = [], listSuppressions: unknown[] = []) => async () =>
  Response.json({ data: [{ attributes: { subscriptions: { email: { marketing: { consent, suppression, list_suppressions: listSuppressions } } } } }] });
const newAddress = async () => Response.json({ data: [] });

let listRead: () => Promise<Response>;
let listAdd: () => Promise<Response>;
let calls: string[];
let refusedHosts: string[];
let logged: unknown[][];
let n = 0;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 26, 12) });
  vi.stubEnv('KLAVIYO_API_KEY', 'test-token-good');
  vi.stubEnv('KLAVIYO_LIST_ID', 'TESTLIST');
  vi.stubEnv('GOOGLE_DRIVE_CLIENT_ID', 'test-client');
  enrolByEmail.mockResolvedValue({ token: 'tok', isNew: true });
  upsertVerifiedOptin.mockResolvedValue({ token: 'tok', isNew: true });
  [listRead, listAdd] = [newAddress, async () => new Response(null, { status: 202 })];
  [calls, refusedHosts, logged] = [[], [], []];
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args));
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') {
      return Response.json(url.searchParams.get('id_token') === 'good' ? { aud: 'test-client', email_verified: 'true', email: 'drive@example.com' } : {});
    }
    if (url.hostname !== 'a.klaviyo.com') {
      refusedHosts.push(url.hostname);
      throw new Error('refused host');
    }
    if (init.method !== 'POST') {
      calls.push(`read ${/"(.*)"/.exec(url.searchParams.get('filter')!)![1]}`);
      return listRead();
    }
    calls.push(`add ${JSON.parse(String(init.body)).data.attributes.profiles.data[0].attributes.email}`);
    return listAdd();
  });
});
afterEach(() => {
  expect(refusedHosts).toEqual([]);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const BRANCHES = {
  'Google sign-in': () => ({ provider: 'google-drive', idToken: 'good' }),
  'typed address': () => ({ provider: 'typed', email: 'reminders@example.com' }),
};
const branches = Object.entries(BRANCHES);

/** One opt-in, and all the person and the reminder row get from it. */
async function optin(fields: object, ip = `10.7.${++n >> 8}.${n & 255}`) {
  for (const spy of [enrolByEmail, upsertVerifiedOptin, sendPlanReadyEmail, recordServerEvent]) spy.mockClear();
  const res = await action({ request: new Request('https://health-tool-app.fly.dev/api/reminders-v2', {
    method: 'POST', headers: { Origin: 'https://drstanfield.com', 'fly-client-ip': ip }, body: JSON.stringify({ op: 'optin', schedule: SCHEDULE, ...fields }),
  }) } as never);
  const reminder = {
    status: res.status, body: await res.json(), row: [...enrolByEmail.mock.calls, ...upsertVerifiedOptin.mock.calls],
    mail: [...sendPlanReadyEmail.mock.calls], counted: [...recordServerEvent.mock.calls],
  };
  await new Promise((resolve) => setTimeout(resolve, 5)); // the list calls run after the reply
  return reminder;
}

describe.each(branches)('US-23 AC11a: the newsletter box beside a %s', (_branch, identity) => {
  // A new reminder address per case: the 5 a day per address is shared across the file.
  const who = () => { const id = identity(); return 'email' in id ? { ...id, email: `r${++n}@example.com` } : id; };

  it.each<[string, () => Promise<Response>, boolean]>([
    ['a new address', newAddress, true],
    ['one already on the list', consent('SUBSCRIBED'), true],
    ['one that never decided', consent('NEVER_SUBSCRIBED'), true],
    ['one that unsubscribed', consent('UNSUBSCRIBED'), false],
    ['a suppressed one', consent('SUBSCRIBED', [{ reason: 'USER_SUPPRESSED' }]), false],
    ['one off this list', consent('SUBSCRIBED', [], [{ list_id: 'TESTLIST' }]), false],
    ['a read that answers 500', async () => new Response('list@example.com', { status: 500 }), false],
    ['a read over the list\'s own limit', async () => new Response(null, { status: 429 }), false],
    ['a read in another shape', async () => Response.json({ data: [{}] }), false],
    ['a read that times out', async () => { throw new DOMException('list@example.com', 'TimeoutError'); }, false],
    ['a read still waiting', () => new Promise(() => {}), false],
  ])('sets the reminder the same way for %s', async (_name, read, joins) => {
    listRead = read;
    const [id, list] = [who(), `List${++n}@Example.com`]; // the page sends it as typed
    const without = await optin(id);
    expect(calls).toEqual([]); // the box not ticked
    expect(without).toMatchObject({ status: 200, body: { token: 'tok' }, row: [expect.anything()], mail: [expect.anything()], counted: [expect.anything()] });

    expect(await optin({ ...id, marketingEmail: list })).toEqual(without);
    expect(calls).toEqual([`read ${list.toLowerCase()}`, ...(joins ? [`add ${list.toLowerCase()}`] : [])]);
    expect(JSON.stringify([logged, captured.mock.calls.map(([e]) => String(e))])).not.toMatch(/@example/i);
  });

  it('refreshes an existing reminder the same way when the add fails', async () => {
    enrolByEmail.mockResolvedValue({ isNew: false });
    upsertVerifiedOptin.mockResolvedValue({ token: 'tok', isNew: false });
    const [id, list] = [who(), `list${++n}@example.com`];
    listAdd = async () => new Response(list, { status: 500 });
    const without = await optin(id);
    expect(without).toMatchObject({ status: 200, row: [expect.anything()], mail: [], counted: [] });
    expect(await optin({ ...id, marketingEmail: list })).toEqual(without);
    expect(calls).toEqual([`read ${list}`, `add ${list}`]);
    expect(JSON.stringify([logged, captured.mock.calls])).not.toContain(list);
  });
});

describe('US-23 AC11a: a request that sets no reminder asks the list nothing', () => {
  it.each([
    ['a Google sign-in that does not check out', { provider: 'google-drive', idToken: 'bad', marketingEmail: 'list@example.com' }, 401],
    ['a list address with spaces, which the page trims before it sends', { provider: 'typed', email: 'spaced@example.com', marketingEmail: ' list@example.com ' }, 400],
  ])('%s', async (_name, fields, status) => {
    expect(await optin(fields)).toMatchObject({ status, row: [], mail: [] });
    expect(calls).toEqual([]);
  });
});

describe('US-23 AC11a: the newsletter has its own count in the opt-in limits', () => {
  it.each(branches)('beside a %s, the sixth request a day for one list address sets the reminder and asks the list nothing', async (branch, identity) => {
    const who = () => ({ ...identity(), ...('email' in identity() && { email: `r${++n}@example.com` }) });
    const list = `day${branch.length}`;
    for (const tag of ['', '+a', '+b', '+c', '+d']) expect((await optin({ ...who(), marketingEmail: `${list}${tag}@example.com` })).status).toBe(200);
    expect(calls).toHaveLength(10);
    expect(await optin({ ...who(), marketingEmail: `${list.toUpperCase()}@example.com` })).toMatchObject({ status: 200, body: { token: 'tok' }, row: [expect.anything()] });
    expect(calls).toHaveLength(10);
  });

  it('one address in both boxes gets five reminder requests a day', async () => {
    const both = { provider: 'typed', email: 'both@example.com', marketingEmail: 'both@example.com' };
    for (let i = 0; i < 5; i++) expect((await optin(both)).status).toBe(200);
    expect(calls).toHaveLength(10);
    expect((await optin(both)).status).toBe(429);
    expect(calls).toHaveLength(10);
  });

  it('past 20 an hour from one IP the reminder is set, the list is not asked, and neither count moves the other', async () => {
    const google = (marketingEmail: string) => optin({ provider: 'google-drive', idToken: 'good', marketingEmail }, '10.8.0.1');
    for (let i = 0; i < 20; i++) expect((await google(`hour${i}@example.com`)).status).toBe(200);
    expect(calls).toHaveLength(40);
    vi.setSystemTime(Date.now() + 61_000); // past the 20 requests a minute, inside the hour
    for (let i = 0; i < 6; i++) expect(await google('later@example.com')).toMatchObject({ status: 200, body: { token: 'tok' }, row: [expect.anything()] });
    expect(calls).toHaveLength(40);
    expect((await optin({ provider: 'typed', email: 'same-ip@example.com' }, '10.8.0.1')).status).toBe(200);
    // The IP is checked first, so those six left the address its day.
    await optin({ provider: 'google-drive', idToken: 'good', marketingEmail: 'later@example.com' });
    expect(calls.slice(40)).toEqual(['read later@example.com', 'add later@example.com']);
  });
});
