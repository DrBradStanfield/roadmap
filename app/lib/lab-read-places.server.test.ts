/**
 * US-12 AC17d: the website's lab upload and the iPhone's two lab routes wait for a place in one
 * count, and give it back on every way out. The model call is mocked: no spend.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const extract = vi.fn();
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
vi.mock('../routes/api.chat', () => ({ action: vi.fn() }));
vi.mock('./anthropic.server', async (original) => ({ ...await original<object>(), extractOrClassify: (...a: unknown[]) => extract(...a) }));
vi.mock('./local-first-route.server', async (original) => ({ ...await original<object>(), verifyAppProxySignature: () => true }));

import { uploadFailure } from '../../packages/health-core/src/upload-failure';
import { action } from '../routes/api.lab-import-v2';
import { appLimits } from './app-gate.server';
import { appLabRead } from './app-lab-read.server';
import { appLabImport } from './app-routes.server';
import type { IpKey } from './ip-key.server';
import { createReadPlaces, LAB_BODY_CAP, LAB_UPLOAD_LIMIT, labReadPlaces } from './lab-read-places.server';
import { machineFiles } from './rate-limiter';

const MB = 1024 * 1024;
const UPLOAD = JSON.stringify({ pages: [{ type: 'image', content: 'AAAA', mimeType: 'image/png' }] });
const LETTER = { classification: 'other' };
const at = (address: string) => address as IpKey;
const never = new AbortController().signal;
const encode = (text: string) => new TextEncoder().encode(text);

const ROUTES = {
  'the website': { path: '/api/lab-import-v2', run: (request: Request) => action({ request } as never), busy: 429, notWhole: 400, tooLarge: 422 },
  '/lab-read': { path: '/api/app/v1/lab-read', run: (request: Request) => appLabRead(request), busy: 503, notWhole: 413, tooLarge: 413 },
  '/lab-import': { path: '/api/app/v1/lab-import', run: (request: Request) => appLabImport(request), busy: 503, notWhole: 413, tooLarge: 413 },
};
type Route = keyof typeof ROUTES;
interface Sent { address?: string; bytes?: number | null; body?: BodyInit; signal?: AbortSignal; phone?: string }

/** One upload. `bytes` is the length it states, null for none. */
function send(route: Route, { address = '10.20.0.1', bytes = UPLOAD.length, body = UPLOAD, signal, phone = 'one' }: Sent = {}) {
  const headers: Record<string, string> = { 'fly-client-ip': address, 'x-app-attest-dev': phone };
  if (bytes !== null) headers['content-length'] = String(bytes);
  if (route === 'the website') delete headers['x-app-attest-dev'];
  return ROUTES[route].run(new Request(`https://example.test${ROUTES[route].path}`, { method: 'POST', headers, body, signal, duplex: 'half' } as RequestInit));
}
/** The status a client acts on: the last line's, once /lab-read streams. */
async function ends(res: Response): Promise<number> {
  const text = await res.text();
  return res.headers.get('content-type')?.includes('ndjson') ? JSON.parse(text.trim().split('\n').at(-1)!).status : res.status;
}
/** Sends its first byte, then does what `next` says. */
const starts = (next: (c: ReadableStreamDefaultController<Uint8Array>) => unknown) => {
  let first = true;
  return new ReadableStream<Uint8Array>({ pull(c) {
    if (!first) return next(c) as Promise<void>;
    first = false;
    c.enqueue(encode(UPLOAD[0]));
    return undefined;
  }, cancel() { cancelled++; } });
};
const after = (ms: number, act: () => void) => new Promise<void>((resolve) => { setTimeout(() => { try { act(); } catch { /* the server stopped reading */ } resolve(); }, ms); });

/** Bodies that send a first byte and the rest at `finish`. */
function arriving() {
  let finish = () => {};
  const rest = new Promise<void>((resolve) => { finish = resolve; });
  return { finish, body: () => starts((c) => rest.then(() => { c.enqueue(encode(UPLOAD.slice(1))); c.close(); })) };
}

let cancelled = 0;
let open: Array<(answer: unknown) => void>;
const answerAll = () => { open.splice(0).forEach((answer) => answer(LETTER)); };
/** Takes every place. Returns one release for each 25 MB. */
const fill = () => Promise.all(Array.from({ length: LAB_UPLOAD_LIMIT }, (_, i) => labReadPlaces.take(at(`fill-${i >> 2}`), 25 * MB, never)));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('APP_ATTEST_DEV_BYPASS', '1');
  open = [];
  cancelled = 0;
  for (const c of [machineFiles, appLimits.ip.lab, appLimits.machine.lab, appLimits.dev.lab]) c.reset();
  extract.mockReset().mockImplementation(() => new Promise((resolve) => { open.push(resolve); }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  answerAll();
  await vi.advanceTimersByTimeAsync(0);
  expect([labReadPlaces.held(), labReadPlaces.waiting(), vi.getTimerCount()]).toEqual([0, 0, 0]);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(Object.keys(ROUTES) as Route[])('US-12 AC17d: %s', (route) => {
  const { busy, notWhole, tooLarge } = ROUTES[route];

  it.each([
    ['its stated length', 7 * MB, 7 * MB],
    ['25 MB with no stated length', null, 25 * MB],
  ])('counts %s while the body arrives, then the body\'s own size until the model has answered', async (_name, bytes, counted) => {
    const { body, finish } = arriving();
    const read = send(route, { bytes, body: body() });
    await vi.waitFor(() => expect(labReadPlaces.held()).toBe(counted));
    finish();
    await vi.waitFor(() => expect(open).toHaveLength(1));
    expect(labReadPlaces.held()).toBe(UPLOAD.length);
    answerAll();
    expect(await ends(await read)).toBe(200);
  });

  it('waits its turn with the body unread, then reads it', async () => {
    const releases = await fill();
    const request = { address: '10.20.1.1' };
    const read = send(route, request);
    await vi.advanceTimersByTimeAsync(24_999);
    expect(extract).not.toHaveBeenCalled();
    releases.pop()!();
    await vi.waitFor(() => expect(open).toHaveLength(1));
    answerAll();
    expect(await ends(await read)).toBe(200);
    releases.forEach((release) => release!());
  });

  it('is told the server is busy after 25 s, with nothing charged', async () => {
    const releases = await fill();
    const files = machineFiles.remaining('machine');
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(new Uint8Array(1)); } });
    const read = send(route, { body });
    await vi.advanceTimersByTimeAsync(25_000);
    const res = await read;
    expect(res.status).toBe(busy);
    if (route === 'the website') expect(uploadFailure(res.status, await res.json())).toBe('busy');
    else expect(await res.json()).toMatchObject({ reason: 'unavailable' });
    expect(pulled).toBeLessThanOrEqual(1);
    expect(machineFiles.remaining('machine')).toBe(files);
    releases.forEach((release) => release!());
  });

  it('is told the server is busy at once when 200 uploads wait, with nothing charged', async () => {
    const releases = await fill();
    const line = Array.from({ length: 200 }, (_, i) => labReadPlaces.take(at(`line-${i % 20}`), 1, never));
    const left = () => [machineFiles.remaining('machine'), appLimits.machine.lab.remaining('machine'), appLimits.dev.lab.remaining('one')];
    const before = left();
    let pulled = 0;
    const res = await send(route, { body: new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(new Uint8Array(1)); } }) });
    expect(res.status).toBe(busy);
    if (route === 'the website') expect(uploadFailure(res.status, await res.json())).toBe('busy');
    else expect(await res.json()).toMatchObject({ reason: 'unavailable' });
    expect(pulled).toBeLessThanOrEqual(1);
    expect(left()).toEqual(before);
    expect(labReadPlaces.waiting()).toBe(200);
    releases.forEach((release) => release!());
    await Promise.all(line.map(async place => (await place)!()));
  });

  it.each([
    ['success', () => extract.mockResolvedValue(LETTER), 200],
    ['error', () => extract.mockRejectedValue(new Error('synthetic')), 500],
    ['a model call that times out', () => extract.mockRejectedValue(new DOMException('late', 'TimeoutError')), 500],
  ] as const)('gives the place back on %s', async (_name, arrange, status) => {
    arrange();
    expect(await ends(await send(route))).toBe(status);
  });

  it.each([
    ['a body over 25 MB, by its stated length', { bytes: LAB_BODY_CAP + 1 }],
    ['a body over 25 MB, as counted', { bytes: null, body: new Uint8Array(LAB_BODY_CAP + 1) }],
    ['a body longer than its stated length', { bytes: 10 }],
  ])('gives the place back on a refused body: %s', async (_name, sent) => {
    expect((await send(route, sent)).status).toBe(tooLarge);
    expect(extract).not.toHaveBeenCalled();
  });

  it('gives the place back on a refused body: not a lab upload', async () => {
    expect((await send(route, { body: '{}', bytes: 2 })).status).toBe(400);
    const notUtf8 = Buffer.from(UPLOAD.replace('AAAA', '\xff\xff\xff\xff'), 'latin1');
    expect((await send(route, { body: notUtf8 })).status).toBe(400);
    expect(extract).not.toHaveBeenCalled();
  });

  it('gives the place back when the caller hangs up while the body arrives', async () => {
    expect((await send(route, { body: starts((c) => c.error(new Error('aborted'))) })).status).toBe(notWhole);
  });

  it('leaves the line when the caller hangs up while it waits', async () => {
    const releases = await fill();
    const caller = new AbortController();
    const read = send(route, { signal: caller.signal });
    await vi.waitFor(() => expect(labReadPlaces.waiting()).toBe(1));
    caller.abort();
    expect((await read).status).toBe(busy);
    expect(labReadPlaces.waiting()).toBe(0);
    releases.forEach((release) => release!());
    expect(extract).not.toHaveBeenCalled();
  });

  it('keeps the place when the caller hangs up during the model call, and gives it back at the answer', async () => {
    const caller = new AbortController();
    const read = send(route, { signal: caller.signal });
    await vi.waitFor(() => expect(open).toHaveLength(1));
    caller.abort();
    if (route === '/lab-read') await (await read).body!.cancel();
    expect(labReadPlaces.held()).toBe(UPLOAD.length);
    answerAll();
    await read;
    await vi.waitFor(() => expect(labReadPlaces.held()).toBe(0));
  });

  it('stops a body that sends nothing for 30 s', async () => {
    const read = send(route, { body: starts(() => new Promise(() => {})) });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(labReadPlaces.held()).toBe(UPLOAD.length);
    await vi.advanceTimersByTimeAsync(1);
    expect((await read).status).toBe(notWhole);
    expect(cancelled).toBe(1);
  });

  it('stops a body that is not whole after 240 s, and reads one that is', async () => {
    const drip = (endsAt: number) => {
      const start = Date.now();
      let rest = UPLOAD.slice(1);
      return starts((c) => after(Math.min(20_000, start + endsAt - Date.now()), () => {
        if (Date.now() < start + endsAt) { c.enqueue(encode(rest[0])); rest = rest.slice(1); return; }
        c.enqueue(encode(rest));
        c.close();
      }));
    };
    const late = send(route, { body: drip(241_000) });
    const whole = send(route, { body: drip(239_000) });
    await vi.advanceTimersByTimeAsync(239_500);
    expect(open).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(500);
    expect((await late).status).toBe(notWhole);
    answerAll();
    expect(await ends(await whole)).toBe(200);
    await vi.advanceTimersByTimeAsync(2_000);
  });
});

describe('US-12 AC17d: one count, shared fairly', () => {
  async function finishReads(count: number) {
    while (count > 0) {
      const batch = Math.min(count, LAB_UPLOAD_LIMIT);
      await vi.waitFor(() => expect(open).toHaveLength(batch));
      count -= batch;
      answerAll();
    }
  }

  it('the website and both phone routes share the same places', async () => {
    const { body, finish } = arriving();
    const web = Array.from({ length: LAB_UPLOAD_LIMIT }, (_, i) =>
      send('the website', { address: `10.21.0.${1 + i % 2}`, bytes: LAB_BODY_CAP, body: body() }));
    await vi.waitFor(() => expect(labReadPlaces.held()).toBe(LAB_UPLOAD_LIMIT * LAB_BODY_CAP));
    const phones = [send('/lab-read', { address: '10.21.0.3' }), send('/lab-import', { address: '10.21.0.3' })];
    await vi.advanceTimersByTimeAsync(1_000);
    expect([open.length, labReadPlaces.waiting()]).toEqual([0, 2]);
    finish();
    const reads = [...web, ...phones];
    await finishReads(reads.length);
    expect(await Promise.all(reads.map(async read => ends(await read)))).toEqual(Array(reads.length).fill(200));
  });

  it.each([3 * MB, null])('ten phones at one address share the places with stated length %s', async bytes => {
    const { body, finish } = arriving();
    const reads = Array.from({ length: 50 }, (_, i) => send('/lab-read', { address: '10.22.0.1', bytes, phone: `phone-${i % 10}`, body: body() }));
    const size = bytes ?? LAB_BODY_CAP;
    const admitted = Math.min(LAB_UPLOAD_LIMIT, Math.floor(150 * MB / size));
    await vi.waitFor(() => expect([labReadPlaces.held(), labReadPlaces.waiting()]).toEqual([admitted * size, reads.length - admitted]));
    finish();
    await finishReads(reads.length);
    expect(await Promise.all(reads.map(async read => ends(await read)))).toEqual(Array(reads.length).fill(200));
  });

  it('a lowered count lets the next ones go at once and in order, and the rest comes back once', async () => {
    const places = createReadPlaces({ machine: 5, perAddress: 5 });
    const started: string[] = [];
    const take = (name: string, address: string, bytes: number) => places.take(at(address), bytes, never).then((release) => { started.push(name); return release!; });
    const first = await take('a1', 'a', 5);
    const [b1, c1, b2] = [take('b1', 'b', 2), take('c1', 'c', 1), take('b2', 'b', 1)];
    first(2);
    const next = [await b1, await c1];
    expect([started, places.held(), places.waiting()]).toEqual([['a1', 'b1', 'c1'], 5, 1]);
    first(2);
    first(4);
    expect([places.held(), places.waiting()]).toEqual([5, 1]);
    first();
    next.push(await b2);
    expect(places.held()).toBe(4);
    first();
    next.forEach((release) => release());
    expect(places.held()).toBe(0);
  });

  it('an address with 50 waiting is told busy at once, and another address still joins', async () => {
    const releases = await fill();
    const fifty = Array.from({ length: 50 }, () => labReadPlaces.take(at('10.24.0.1'), 1, never));
    expect((await send('the website', { address: '10.24.0.1' })).status).toBe(429);
    expect((await send('/lab-read', { address: '10.24.0.1' })).status).toBe(503);
    expect(labReadPlaces.waiting()).toBe(50);
    const other = send('the website', { address: '10.24.0.2' });
    await vi.waitFor(() => expect(labReadPlaces.waiting()).toBe(51));
    releases.forEach((release) => release!());
    await Promise.all(fifty.map(async place => (await place)!()));
    await vi.waitFor(() => expect(open).toHaveLength(1));
    answerAll();
    expect((await other).status).toBe(200);
  });

  it('an upload that has room is taken however many wait', async () => {
    const places = createReadPlaces({ perAddress: 1, waitingMax: 1 });
    const first = await places.take(at('a'), 1, never);
    const second = places.take(at('a'), 1, never);
    expect(await places.take(at('a'), 1, never)).toBeNull();
    (await places.take(at('b'), 1, never))!();
    first!();
    (await second)!();
  });

  it('one address holds at most 150 MB, and another address is taken meanwhile', async () => {
    const places = createReadPlaces();
    const started: string[] = [];
    const take = (name: string, address: string, mb: number) => places.take(at(address), mb * MB, never).then((release) => { started.push(name); return release!; });
    const held = await Promise.all(Array.from({ length: 6 }, () => take('a', 'a', 25)));
    const seventh = take('a7', 'a', 25);
    const other = await take('b', 'b', 25);
    expect(started.at(-1)).toBe('b');
    expect(places.held()).toBe(175 * MB);
    held[0]();
    held[0]();
    (await seventh)();
    [...held, other].forEach((release) => release());
    expect(places.held()).toBe(0);
  });

  it('the wait ends in order for one address, and the address that holds least goes first', async () => {
    const places = createReadPlaces({ machine: 3, perAddress: 3 });
    const started: string[] = [];
    const take = (name: string, address: string, bytes = 1) => places.take(at(address), bytes, never).then((release) => { started.push(name); return release!; });
    const held = [await take('a1', 'a'), await take('a2', 'a'), await take('b1', 'b')];
    // The large one is first in its address's line, so a later small one does not pass it.
    const rest = [take('a3', 'a', 2), take('a4', 'a'), take('b2', 'b'), take('c1', 'c'), take('c2', 'c')];
    for (const release of held) { release(); await vi.advanceTimersByTimeAsync(0); }
    for (const read of [rest[3], rest[2], rest[4], rest[0], rest[1]]) (await read)();
    expect(started).toEqual(['a1', 'a2', 'b1', 'c1', 'a3', 'b2', 'c2', 'a4']);
  });

  it('a small upload does not pass a large one from another address that is next', async () => {
    const places = createReadPlaces();
    const first = await Promise.all([places.take(at('a'), 125 * MB, never), places.take(at('b'), 110 * MB, never)]);
    const started: string[] = [];
    const large = places.take(at('c'), 25 * MB, never).then((release) => { started.push('large'); return release!; });
    const small = places.take(at('d'), 1 * MB, never).then((release) => { started.push('small'); return release!; });
    await vi.advanceTimersByTimeAsync(0);
    expect([started, places.waiting()]).toEqual([[], 2]);
    first[1]!();
    (await large)();
    (await small)();
    expect(started).toEqual(['large', 'small']);
    first[0]!();
  });

  it('leaving after the turn came changes nothing for the others in line', async () => {
    const places = createReadPlaces({ machine: 1, perAddress: 1 });
    const caller = new AbortController();
    // The listener stays on after the turn came.
    vi.spyOn(caller.signal, 'removeEventListener').mockImplementation(() => {});
    const first = await places.take(at('a'), 1, caller.signal);
    const second = places.take(at('b'), 1, never);
    caller.abort();
    expect([places.held(), places.waiting()]).toEqual([1, 1]);
    first!();
    (await second)!();
  });

  it('a turn that runs out lets the next one go', async () => {
    const places = createReadPlaces({ machine: 4, perAddress: 4, waitMs: 10 });
    const first = await places.take(at('a'), 2, never);
    const large = places.take(at('b'), 3, never);
    await vi.advanceTimersByTimeAsync(5);
    const small = places.take(at('b'), 1, never);
    await vi.advanceTimersByTimeAsync(5);
    expect(await large).toBeNull();
    (await small)!();
    first!();
    expect(places.held()).toBe(0);
  });

  it('the iPhone\'s place is counted by network address, not by phone', async () => {
    const { body, finish } = arriving();
    const reads = Array.from({ length: 7 }, (_, i) => send('/lab-read', { address: '10.23.0.1', bytes: 25 * MB, phone: `phone-${i}`, body: body() }));
    await vi.waitFor(() => expect([labReadPlaces.held(), labReadPlaces.waiting()]).toEqual([150 * MB, 1]));
    const other = send('/lab-read', { address: '10.23.0.2' });
    await vi.waitFor(() => expect(open).toHaveLength(1));
    finish();
    await vi.waitFor(() => expect(open).toHaveLength(8));
    answerAll();
    expect(await Promise.all([...reads, other].map(async (read) => ends(await read)))).toEqual(Array(8).fill(200));
  });

  it('a caller who hangs up after its turn came takes no one else out of the line', async () => {
    const places = createReadPlaces({ machine: 1, perAddress: 1 });
    const caller = new AbortController();
    const first = await places.take(at('a'), 1, caller.signal);
    const next = places.take(at('b'), 1, never);
    caller.abort();
    expect([places.held(), places.waiting()]).toEqual([1, 1]);
    first!();
    (await next)!();
  });

  it('a caller already gone takes no place', async () => {
    expect(await labReadPlaces.take(at('a'), 1, AbortSignal.abort())).toBeNull();
  });
});

it('US-12 AC17d: eight uploads hold their places through resizing until release', async () => {
  const places = createReadPlaces();
  expect(LAB_UPLOAD_LIMIT).toBe(8);
  const held = await Promise.all(Array.from({ length: LAB_UPLOAD_LIMIT }, () => places.take(at('a'), 2, never)));
  expect(places.waiting()).toBe(0);
  const next = places.take(at('b'), 1, never);
  held[0]!(1);
  expect(places.waiting()).toBe(1);
  held[0]!();
  const last = places.take(at('c'), 0, never);
  held[0]!();
  expect(places.waiting()).toBe(1);
  (await next)!();
  (await last)!();
  held.slice(1).forEach(release => release!());
  expect(places.held()).toBe(0);
});
