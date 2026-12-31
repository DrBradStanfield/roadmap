import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// US-52 AC7e: /api/app/v1/lab-read runs /lab-import's gate in the same order and
// answers its headers once the App Attest counter is spent, then streams the
// read's answer as NDJSON. Model calls are mocked: no spend.

const mocks = vi.hoisted(() => ({ verified: 0, gateOpts: [] as Array<{ admit?: unknown }>, extract: vi.fn(), rootPem: '', extractOne: null as null | ((...a: unknown[]) => Promise<never>) }));
vi.mock('@sentry/react-router', async (original) => ({ ...await original<typeof import('@sentry/react-router')>(), captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('./app-gate.server', async (original) => {
  const real = await original<typeof import('./app-gate.server')>();
  // A pass-through that records each call's options: which routes ask for capacity admission.
  return { ...real, appGate: (request: Request, opts: Parameters<typeof real.appGate>[1]) => { mocks.gateOpts.push(opts); return real.appGate(request, opts); } };
});
vi.mock('./lab-extract-one.server', async (original) => {
  const real = await original<typeof import('./lab-extract-one.server')>();
  // A stand-in only where a test sets one: a read that throws past extractOneFileResult's own catch.
  return { ...real, extractOneFileResult: (...a: Parameters<typeof real.extractOneFileResult>) => (mocks.extractOne ? mocks.extractOne(...a) : real.extractOneFileResult(...a)) };
});
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
vi.mock('./anthropic.server', async (original) => ({
  ...await original<typeof import('./anthropic.server')>(),
  extractOrClassify: mocks.extract,
}));
vi.mock('./app-attest.server', async (original) => {
  const real = await original<typeof import('./app-attest.server')>();
  // The test CA stands in for Apple's root; everything else is real.
  return {
    ...real,
    attestConfig: (env?: NodeJS.ProcessEnv) => { const c = real.attestConfig(env); return c && { ...c, rootPem: mocks.rootPem }; },
    // Counted, so a test can see whether the gate got as far as the signature.
    assertionSignatureValid: (...a: Parameters<typeof real.assertionSignatureValid>) => { mocks.verified++; return real.assertionSignatureValid(...a); },
  };
});

import * as Sentry from '@sentry/react-router';
import { ExtractionStopError } from './anthropic.server';
import { appChallenge, appLabImport, appRegister } from './app-routes.server';
import { appLabRead } from './app-lab-read.server';
import { appLimits, type KeyStore, type UseOutcome } from './app-gate.server';
import { ipBucket } from './ip-key.server';
import { fakeDevice } from './app-attest.test-helpers';
import { requestClientData } from './app-attest.server';
import { machineFiles } from './rate-limiter';
import { createReadPlaces } from './lab-read-places.server';

const APP_ID = 'TEAM123456.com.drstanfield.healthroadmap';
const device = fakeDevice(APP_ID);
mocks.rootPem = device.rootPem;
const BASE = 'https://health-tool-edu.fly.dev';
const saved = { ...process.env };
const body = { pages: [{ type: 'text', content: 'LDL 3.1 mmol/L' }], unitSystem: 'si', ownDates: true, refusedRows: true };
const extraction = {
  classification: 'lab_report', reportDate: '2026-10-01', unrecognized: [], document: null,
  values: [{ metric: 'ldl', valueSI: 3.1, displayValue: 3.1, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high' }],
  additionalValues: [], refusedValues: [],
};

type Row = { publicKey: string; environment: 'production' | 'development'; count: number; uses: Record<string, number> };
/** An in-memory store with the SQL function's semantics; `log` records each step in order. */
function memoryStore(log: string[]): KeyStore & { rows: Map<string, Row> } {
  const rows = new Map<string, Row>();
  return {
    rows,
    async get(keyId) { const r = rows.get(keyId); return r ? { publicKey: r.publicKey, environment: r.environment } : null; },
    async insert(k) {
      if (rows.has(k.keyId)) return 'exists';
      rows.set(k.keyId, { publicKey: k.publicKeyPem, environment: k.environment, count: 0, uses: { chat: 0, lab: 0 } });
      return 'ok';
    },
    async use(keyId, counter, kind, cap): Promise<UseOutcome> {
      log.push('counter spent');
      const r = rows.get(keyId);
      if (!r) return 'unknown';
      if (counter <= r.count) return 'stale';
      r.count = counter;
      if (r.uses[kind] + 1 > cap) return 'limit';
      r.uses[kind] += 1;
      return 'ok';
    },
  };
}

let store: ReturnType<typeof memoryStore>;
let log: string[];
let counter: number;
let places: ReturnType<typeof createReadPlaces>;

function reset() {
  for (const c of [appLimits.inbox, appLimits.failures, appLimits.keyFailures, appLimits.register, appLimits.registered, appLimits.challenges, appLimits.ip.chat, appLimits.ip.lab, appLimits.machine.chat, appLimits.machine.lab, appLimits.dev.chat, appLimits.dev.lab, machineFiles]) c.reset();
  log = [];
  store = memoryStore(log);
  counter = 0;
}

async function registered() {
  const { challenge } = await appChallenge(new Request(`${BASE}/api/app/v1/attest/challenge`, { method: 'POST' })).json();
  await appRegister(new Request(`${BASE}/api/app/v1/attest/register`, {
    method: 'POST', headers: { 'fly-client-ip': '203.0.113.9' },
    body: JSON.stringify({ keyId: device.keyId, attestation: device.attest(challenge).toString('base64'), challenge }),
  }), store);
}

function signed(path: string, payload: object | string, o: { counter?: number; keyId?: string; assertion?: string } = {}) {
  const raw = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload));
  const c = o.counter ?? ++counter;
  return new Request(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      'x-app-attest-key': o.keyId ?? device.keyId,
      'x-app-attest-assertion': o.assertion ?? device.assert(requestClientData('POST', path, raw), c, APP_ID),
      'fly-client-ip': '203.0.113.9',
    },
    body: raw,
  });
}

/** The stream's lines, parsed; a blank keep-alive line is ''. */
async function lines(res: Response): Promise<unknown[]> {
  return (await res.text()).split('\n').slice(0, -1).map((l) => (l === '' ? '' : JSON.parse(l)));
}

const OLD = '/api/app/v1/lab-import';
const NEW = '/api/app/v1/lab-read';
const route = (path: string) => (path === OLD ? appLabImport : appLabRead);

beforeEach(() => {
  Object.assign(process.env, { APP_ATTEST_TEAM_ID: 'TEAM123456', SHOPIFY_API_SECRET: 'test-secret' });
  delete process.env.APP_ATTEST_DEV_BYPASS;
  delete process.env.CHAT_SURFACE;
  reset();
  places = createReadPlaces();
  mocks.extractOne = null;
  mocks.extract.mockReset().mockImplementation(async () => { log.push('read'); return extraction; });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...saved };
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('US-52 AC7e: every gate or validation failure answers as /lab-import does, before any stream', () => {
  const cases: Array<{ name: string; arrange?: () => void | Promise<void>; request: (path: string) => Request; register?: false }> = [
    { name: 'routes switched off', arrange: () => { process.env.CHAT_SURFACE = 'brand'; }, request: (p) => signed(p, body) },
    { name: 'not POST', request: (p) => new Request(`${BASE}${p}`, { method: 'PUT', body: '{}' }) },
    { name: 'no assertion', request: (p) => new Request(`${BASE}${p}`, { method: 'POST', body: JSON.stringify(body) }) },
    { name: 'malformed assertion', request: (p) => signed(p, body, { assertion: 'AAAA' }) },
    { name: 'unknown key', register: false, request: (p) => signed(p, body) },
    { name: 'a counter already spent', arrange: () => { store.rows.get(device.keyId)!.count = 9; }, request: (p) => signed(p, body, { counter: 9 }) },
    { name: 'the key\'s daily cap', arrange: () => { store.rows.get(device.keyId)!.uses.lab = 30; }, request: (p) => signed(p, body) },
    { name: 'the shared file cap', arrange: () => { machineFiles.take('machine', machineFiles.remaining('machine')); }, request: (p) => signed(p, body) },
    { name: 'a store outage', arrange: () => { store.use = async () => { throw new Error('down'); }; }, request: (p) => signed(p, body) },
    { name: 'a body over 25 MB', request: (p) => signed(p, 'x'.repeat(25 * 1024 * 1024 + 1)) },
    { name: 'a body that is not JSON', request: (p) => signed(p, '{not json') },
    { name: 'a body the schema refuses', request: (p) => signed(p, { pages: [] }) },
  ];

  it.each(cases)('$name: same status, body and type on both routes, and no read', async ({ arrange, request, register }) => {
    const answers = [];
    for (const path of [OLD, NEW]) {
      reset();
      delete process.env.CHAT_SURFACE;
      if (register !== false) await registered();
      await arrange?.();
      const res = await route(path)(request(path), store);
      answers.push({ status: res.status, type: res.headers.get('content-type'), body: await res.json() });
    }
    expect(answers[0].status).toBeGreaterThanOrEqual(400);
    expect(answers[1]).toEqual(answers[0]);
    expect(mocks.extract).not.toHaveBeenCalled();
  });
});

describe('US-52 AC7e: an accepted read streams NDJSON', () => {
  it('accepts thirty reads per key in a day and refuses the next before extraction', async () => {
    await registered();
    for (let i = 0; i < 30; i++) {
      const res = await appLabRead(signed(NEW, body), store, places);
      expect(res.status).toBe(200);
      expect((await lines(res)).at(-1)).toMatchObject({ status: 200 });
    }
    expect((await appLabRead(signed(NEW, body), store, places)).status).toBe(429);
    expect(mocks.extract).toHaveBeenCalledTimes(30);
  });

  it('spends the counter before the headers are sent, and sends them before the read ends', async () => {
    await registered();
    let finish!: (v: unknown) => void;
    mocks.extract.mockImplementation(() => { log.push('read started'); return new Promise((r) => { finish = r; }); });
    const res = await appLabRead(signed(NEW, body), store, places);
    log.push('headers');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/x-ndjson');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(log).toEqual(['counter spent', 'read started', 'headers']);
    finish(extraction);
    expect((await lines(res)).at(-1)).toMatchObject({ status: 200 });
  });

  it('first line accepted, last line the old route\'s status and body for the same read', async () => {
    await registered();
    const old = await appLabImport(signed(OLD, body), store);
    const oldBody = await old.json();
    const res = await appLabRead(signed(NEW, body), store, places);
    const got = await lines(res);
    expect(got[0]).toEqual({ accepted: true });
    expect(got.at(-1)).toEqual({ status: old.status, body: oldBody });
    expect(old.status).toBe(200);
    expect(got).toHaveLength(2);
  });

  // US-15 AC16a: the chat stream's rule holds here too.
  it('a report name with a rare line break stays on the last line, and reads the same', async () => {
    await registered();
    const name = 'Lipid\u2028panel\u2029one\u0085two';
    mocks.extract.mockResolvedValue({ ...extraction, unrecognized: [name] });
    const sent = await (await appLabRead(signed(NEW, body), store, places)).text();
    expect(sent).not.toMatch(/[\u0085\u2028\u2029]/);
    const old = await appLabImport(signed(OLD, body), store);
    expect(JSON.parse(sent.trimEnd().split('\n').at(-1)!)).toEqual({ status: 200, body: await old.json() });
  });

  it.each([
    { name: 'a timeout', fail: () => new DOMException('signal timed out', 'TimeoutError') },
    { name: 'a declined report', fail: () => new ExtractionStopError('refused', 'other') },
    { name: 'a server error', fail: () => new Error('extraction returned malformed JSON') },
  ])('$name: HTTP stays 200, the last line holds the old route\'s status and body', async ({ fail }) => {
    await registered();
    mocks.extract.mockImplementation(async () => { throw fail(); });
    const old = await appLabImport(signed(OLD, body), store);
    const oldBody = await old.json();
    const res = await appLabRead(signed(NEW, body), store, places);
    expect(res.status).toBe(200);
    const got = await lines(res);
    expect(got[0]).toEqual({ accepted: true });
    expect(got.at(-1)).toEqual({ status: old.status, body: oldBody });
    expect(old.status).toBeGreaterThanOrEqual(422);
  });

  it('writes a blank keep-alive line every 15 s while the read runs, and stops after the answer', async () => {
    await registered();
    const request = signed(NEW, body);
    vi.useFakeTimers();
    let finish!: (v: unknown) => void;
    mocks.extract.mockImplementation(() => new Promise((r) => { finish = r; }));
    const res = await appLabRead(request, store, places);
    await vi.advanceTimersByTimeAsync(46_000);
    finish(extraction);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    const got = await lines(res);
    expect(got.slice(0, 4)).toEqual([{ accepted: true }, '', '', '']);
    expect(got).toHaveLength(5);
    expect(got[4]).toMatchObject({ status: 200 });
  });

  it('a client that goes away clears the keep-alive timer', async () => {
    await registered();
    const request = signed(NEW, body);
    vi.useFakeTimers();
    mocks.extract.mockImplementation(() => new Promise(() => {}));
    const res = await appLabRead(request, store, places);
    expect(vi.getTimerCount()).toBe(1);
    await res.body!.cancel();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the read is the old route\'s call: one 90 s budget with the 429 retry', async () => {
    await registered();
    await lines(await appLabRead(signed(NEW, body), store, places));
    expect(mocks.extract).toHaveBeenCalledWith(body.pages, { purpose: 'LABS', timeoutMs: 90_000, retryRateLimit: true, oneDeadline: true, onRetry: expect.any(Function) });
  });
});

const UNAVAILABLE = { success: false, error: 'This is not available right now. Please try again later.', reason: 'unavailable' };

describe.each([OLD, NEW])('US-52 AC7e: %s takes its place inside the gate, by network address', (path) => {
  const IP = ipBucket('203.0.113.9');
  const SIZE = Buffer.byteLength(JSON.stringify(body));
  const send = (request: Request) => route(path)(request, store, places);
  /** `signed`, with its length stated, as the phone sends it. */
  const stated = (payload: object, o: Parameters<typeof signed>[2] = {}) => {
    const request = signed(path, payload, o);
    request.headers.set('content-length', String(Buffer.byteLength(JSON.stringify(payload))));
    return request;
  };
  const allowances = () => ({
    spent: log.filter((l) => l === 'counter spent').length,
    count: store.rows.get(device.keyId)!.count,
    keyUses: store.rows.get(device.keyId)!.uses.lab,
    ip: appLimits.ip.lab.remaining(IP),
    machine: appLimits.machine.lab.remaining('machine'),
    files: machineFiles.remaining('machine'),
    failures: appLimits.failures.remaining(IP),
    keyFailures: appLimits.keyFailures.remaining(device.keyId),
  });

  it.each([
    ['after the wait', { waitMs: 5 }],
    ['at once when the line is full', { waitingMax: 0 }],
  ])('with no place left it answers 503 %s, unread and unverified, and spends nothing', async (_name, rule) => {
    await registered();
    places = createReadPlaces({ machine: SIZE - 1, ...rule });
    const before = allowances();
    mocks.verified = 0;
    const request = stated(body);
    const res = await send(request);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual(UNAVAILABLE);
    expect(request.bodyUsed).toBe(false);
    expect(mocks.verified).toBe(0);
    expect(allowances()).toEqual(before);
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'a refused signature', request: () => stated(body, { assertion: fakeDevice(APP_ID).assert(requestClientData('POST', path, Buffer.from(JSON.stringify(body))), 99, APP_ID) }), status: 401 },
    { name: 'the key\'s daily cap', arrange: () => { store.rows.get(device.keyId)!.uses.lab = 30; }, status: 429 },
    { name: 'a store outage', arrange: () => { store.use = async () => { throw new Error('down'); }; }, status: 503 },
    { name: 'a counter already spent', arrange: () => { store.rows.get(device.keyId)!.count = 99; }, status: 401 },
    { name: 'a body the schema refuses', request: () => stated({ pages: [] }), status: 400 },
  ] as Array<{ name: string; arrange?: () => void; request?: () => Request; status: number }>)('$name gives the place back, and the next read has it', async ({ arrange, request, status }) => {
    await registered();
    places = createReadPlaces({ machine: SIZE, waitMs: 5 });
    const { use } = store;
    arrange?.();
    expect((await send(request?.() ?? stated(body))).status).toBe(status);
    expect(places.held()).toBe(0);
    store.use = use;
    Object.assign(store.rows.get(device.keyId)!, { count: 0, uses: { chat: 0, lab: 0 } });
    expect((await send(stated(body))).status).toBe(200);
  });

  it('a throw past the read\'s own handling gives the place back', async () => {
    await registered();
    mocks.extractOne = async () => { throw new TypeError('boom'); };
    await send(stated(body)).then((res) => res.text(), () => {});
    expect(places.held()).toBe(0);
  });
});

describe('US-52 AC7e: an unexpected throw reaches Sentry', () => {
  it('the error alone is captured, and the final line is a 500', async () => {
    await registered();
    const boom = new TypeError('boom');
    mocks.extractOne = async () => { throw boom; };
    const got = await lines(await appLabRead(signed(NEW, body), store, places));
    expect(got.at(-1)).toEqual({ status: 500, body: { success: false, error: 'Failed to process request' } });
    expect(Sentry.captureException).toHaveBeenCalledWith(boom);
    expect(vi.mocked(Sentry.captureException).mock.calls.find((c) => c[0] === boom)).toHaveLength(1);
  });
});

describe('US-12 AC17c: the machine\'s last lab file of the day', () => {
  it('the iPhone read that spends it is reported once, with no key or address', async () => {
    await registered();
    await lines(await appLabRead(signed(NEW, body), store, places)); // Spends the once-per-process warning about a body with no stated length.
    machineFiles.take('machine', machineFiles.remaining('machine') - 1);
    vi.mocked(Sentry.captureMessage).mockClear();
    expect((await appLabImport(signed(OLD, body), store)).status).toBe(200);
    expect((await appLabRead(signed(NEW, body), store, places)).status).toBe(429);
    expect(vi.mocked(Sentry.captureMessage).mock.calls).toEqual([
      ['Lab file machine cap reached', { level: 'warning', tags: { feature: 'rate_limit', map: 'machine files per day' } }],
    ]);
  });
});

describe('US-82 AC9 signed Inbox reads', () => {
  it.each(['key', 'IP', 'app machine', 'shared files'])('keeps the last %s read for hand upload', async limit => {
    await registered();
    const row = store.rows.get(device.keyId)!;
    const ip = ipBucket('203.0.113.9');
    if (limit === 'key') row.uses.lab = 29;
    if (limit === 'IP') appLimits.ip.lab.take(ip, 199);
    if (limit === 'app machine') appLimits.machine.lab.take('machine', appLimits.machine.lab.remaining('machine') - 1);
    if (limit === 'shared files') machineFiles.take('machine', machineFiles.remaining('machine') - 1);
    const before = () => [
      row.uses.lab, appLimits.inbox.remaining(device.keyId), appLimits.ip.lab.remaining(ip),
      appLimits.machine.lab.remaining('machine'), machineFiles.remaining('machine'),
    ];
    const left = before();
    vi.mocked(console.log).mockClear();
    const res = await appLabRead(signed(NEW, { ...body, inbox: true }), store);
    expect(vi.mocked(console.log).mock.calls).toEqual([[JSON.stringify({ evt: 'app_gate_refused', kind: 'lab', reason: 'inbox_limit' })]]);
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ code: 'inbox_limit' });
    expect(row.count).toBe(1);
    expect(before()).toEqual(left);
    expect(mocks.extract).not.toHaveBeenCalled();
    expect(await lines(await appLabRead(signed(NEW, body), store))).toContainEqual(expect.objectContaining({ status: 200 }));
  });

  it.each(['stale', 'store'])('refunds the Inbox reservation on %s failure', async failure => {
    await registered();
    const left = () => appLimits.inbox.remaining(device.keyId);
    const before = left();
    if (failure === 'store') vi.spyOn(store, 'use').mockRejectedValueOnce(new Error());
    else store.rows.get(device.keyId)!.count = 1;
    const res = await appLabRead(signed(NEW, { ...body, inbox: true }), store);
    expect(res.status).toBe(failure === 'store' ? 503 : 401);
    expect(left()).toBe(before);
  });

  it('charges a malformed marked request as an ordinary read', async () => {
    await registered();
    const left = appLimits.inbox.remaining(device.keyId);
    const files = machineFiles.remaining('machine');
    expect((await appLabRead(signed(NEW, { inbox: true, pages: [] }), store)).status).toBe(400);
    expect(store.rows.get(device.keyId)!.uses.lab).toBe(1);
    expect(machineFiles.remaining('machine')).toBe(files - 1);
    expect(appLimits.inbox.remaining(device.keyId)).toBe(left);
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it('admits one concurrent read at the last Inbox place', async () => {
    await registered();
    appLimits.inbox.take(device.keyId, appLimits.inbox.remaining(device.keyId) - 1);
    const read = () => appLabRead(signed(NEW, { ...body, inbox: true }), store);
    const replies = await Promise.all([read(), read()]);
    expect(replies.map(r => r.status).sort()).toEqual([200, 429]);
    expect(await replies.find(r => !r.ok)!.json()).toMatchObject({ code: 'inbox_limit' });
    await lines(replies.find(r => r.ok)!);
    expect(store.rows.get(device.keyId)!.uses.lab).toBe(1);
    expect(mocks.extract).toHaveBeenCalledOnce();
  });

  it('limits the verified key to twenty automatic reads', async () => {
    await registered();
    const read = () => appLabRead(signed(NEW, { ...body, inbox: true }), store);
    for (let i = 0; i < 20; i++) expect((await lines(await read())).length).toBe(2);
    expect(await (await read()).json()).toMatchObject({ code: 'inbox_limit' });
    expect(store.rows.get(device.keyId)!.uses.lab).toBe(20);
  });
});
