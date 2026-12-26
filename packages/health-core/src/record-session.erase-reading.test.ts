/** US-11 AC7a: while an erase reads the stored record, no save starts from any path. What waits is saved once if
 *  the erase stops short, and goes with the record if it does not. A page that closes leaves it in the device copy. */
import { describe, expect, it } from 'vitest';
import { ROADMAP_FILE_NAME, StorageError, type ReadResult, type WriteResult } from './adapter';
import { LiveRefresh } from './live-refresh';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import type { RecordHost } from './record-host';
import { ERASE_BUSY, ERASE_UNREACHABLE, RecordSession } from './record-session';
import { createMeasurement, type RoadmapFile } from './roadmap-file';

const OFFLINE = () => new StorageError('no answer', undefined, new TypeError('Failed to fetch'), undefined, undefined, 'no-answer');
const tick = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0)); };

/** Counts its writes; its next read or write can be held, then let go or failed. */
class Store extends MemoryAdapter {
  writes = 0;
  private gates: Partial<Record<'read' | 'write', Promise<void>>> = {};
  hold(method: 'read' | 'write') {
    let go!: () => void; let fail!: (error: Error) => void;
    this.gates[method] = new Promise<void>((resolve, reject) => { go = resolve; fail = reject; });
    return { go, fail: (error: Error = OFFLINE()) => fail(error) };
  }
  private async pass(method: 'read' | 'write') { const gate = this.gates[method]; delete this.gates[method]; await gate; }
  async read(...args: Parameters<MemoryAdapter['read']>) { await this.pass('read'); return super.read(...args); }
  async write(...args: Parameters<MemoryAdapter['write']>) { this.writes += 1; await this.pass('write'); return super.write(...args); }
  revision(name: string) { const entry = this.cloud.files.get(name); return entry ? String(entry.version) : null; }
  readSync(name: string): ReadResult { const entry = this.cloud.files.get(name); return { body: entry ? JSON.parse(entry.json) : null, version: this.revision(name) }; }
  writeSync(name: string, body: object): WriteResult {
    const version = Number(this.revision(name) ?? 0) + 1;
    this.cloud.files.set(name, { json: JSON.stringify(body), version });
    return { version: String(version) };
  }
}

const ids = (store: Store) => ((store.readSync(ROADMAP_FILE_NAME).body as RoadmapFile | null)?.measurements ?? []).map((m) => m.id).sort();
const add = (session: RecordSession, id: string) => session.edit((file) => void file.measurements.push(
  createMeasurement({ id, metricType: 'weight', value: 80, recordedAt: '2026-12-01', createdAt: '2026-12-01T10:00:00.000Z' })), session.shownErase);

async function open(tier: 'cloud' | 'device' = 'cloud') {
  const store = new Store();
  const device = new Store(new MemoryCloud());
  const pending = { value: false };
  const timers = new Set<() => void>();
  const base = {
    store, clearOffFileData: () => {}, deviceId: () => 'web-1', clock: { now: () => Date.parse('2026-12-26T10:00:00.000Z') },
    timers: { set: (run: () => void) => { timers.add(run); return run; }, clear: (run: unknown) => void timers.delete(run as () => void) },
    remoteChanged: () => {}, failureCause: () => 'other', report: () => {},
  };
  const host: RecordHost = tier === 'device'
    ? { ...base, tier, sync: store, clearNamedFiles: () => {}, eraseFence: () => null }
    : { ...base, tier, mirror: { adapter: device, sync: device, writesStopped: () => false, opened: () => {}, wipe: async () => { device.cloud.files.clear(); },
      pending: { get: () => pending.value, set: () => { pending.value = true; }, clear: () => { pending.value = false; } } } };
  const session = await RecordSession.open(host);
  add(session, 'saved');
  await session.flush();
  const fire = async () => { for (const run of [...timers]) { timers.delete(run); run(); } await tick(); };
  return { store, device, pending, host, session, fire, live: new LiveRefresh(session, host, { reread: async () => {}, isVisible: () => true }) };
}
type Page = Awaited<ReturnType<typeof open>>;

/** Each starts an erase whose read is held, over a change the cloud has not got. */
const eraseHeld = async (page: Page) => { const read = page.store.hold('read'); const erased = page.session.erase(); await tick(); return { read, erased }; };
const midSave = (end: 'go' | 'fail') => async (page: Page) => {
  const write = page.store.hold('write');
  add(page.session, 'a');
  const answer = page.session.flush().then(() => 'saved', (error: Error) => error.message);
  await tick();
  add(page.session, 'b');
  const erase = await eraseHeld(page);
  write[end]();
  await tick();
  expect(await answer).toBe(ERASE_BUSY); // asked before the erase, and `b` is not saved
  return erase;
};
const UNDER: Array<[string, (page: Page) => ReturnType<typeof eraseHeld>, inCloud: string[], all: string[]]> = [
  ['an edit waits on the debounce', async (page) => { add(page.session, 'a'); return eraseHeld(page); }, ['saved'], ['a', 'saved']],
  ['a save has failed', async (page) => { page.store.hold('write').fail(); add(page.session, 'a'); await page.session.flush().catch(() => {}); return eraseHeld(page); }, ['saved'], ['a', 'saved']],
  ['a running save lands with a newer edit behind it', midSave('go'), ['a', 'saved'], ['a', 'b', 'saved']],
  ['a running save fails with a newer edit behind it', midSave('fail'), ['saved'], ['a', 'b', 'saved']],
];
const ASKED: Array<[string, (page: Page) => unknown]> = [
  ['nothing', () => {}],
  ['a flush', async ({ session }) => { await expect(session.flush()).rejects.toThrow(ERASE_BUSY); }],
  ['a refresh that saves first', async ({ session }) => { await expect(session.refreshSaved()).rejects.toThrow(ERASE_BUSY); }],
  ['a hidden or closed page, twice', ({ session }) => { session.flushSync(); session.flushSync(); }],
  ['a retry', ({ session }) => { expect(session.retry()).toBeNull(); }],
  ['the network back, then the page shown', ({ live }) => { live.online(); live.visible(); }],
  ['the timers', ({ fire }) => fire()],
];

describe.each(UNDER)('US-11 AC7a: an erase is reading and %s', (under, begin, inCloud, all) => {
  it.each(ASKED)('%s asks: nothing is sent; an erase that stops short gives back one save', async (asked, ask) => {
    const page = await open();
    const { read, erased } = await begin(page);
    const { store: { writes }, session: { saveStatus } } = page;
    await ask(page);
    await tick();
    expect([page.store.writes, ids(page.store), page.session.saveStatus]).toEqual([writes, inCloud, saveStatus]);
    expect(saveStatus).not.toBe('saved');
    read.fail();
    expect(await erased).toMatchObject({ success: false, error: ERASE_UNREACHABLE });
    for (let i = 0; i < 3; i += 1) await page.fire();
    // A failed save nobody asked for again keeps to its own retry times (US-09 AC30).
    const unasked = under === 'a save has failed' && (asked === 'nothing' || asked === 'the timers');
    expect([page.store.writes, page.session.saveStatus]).toEqual(unasked ? [writes, 'not-saved-on-device'] : [writes + 1, 'saved']);
    await page.session.flush();
    expect([page.store.writes, ids(page.store), page.pending.value]).toEqual([writes + 1, all, false]);
  });

  it.each(ASKED)('%s asks: an erase that goes on makes its own one save, and nothing comes back', async (_asked, ask) => {
    const page = await open();
    const { read, erased } = await begin(page);
    const { writes } = page.store;
    await ask(page);
    read.go();
    expect(await erased).toEqual({ success: true });
    for (let i = 0; i < 3; i += 1) await page.fire();
    expect([page.store.writes, ids(page.store), ids(page.device), page.pending.value]).toEqual([writes + 1, [], [], false]);
  });

  it('a page that closes leaves the edit in the device copy, and the next visit sends it', async () => {
    const page = await open();
    await begin(page);
    page.session.flushSync();
    expect([ids(page.device), page.pending.value, ids(page.store)]).toEqual([all, true, inCloud]);
    const next = await RecordSession.open(page.host);
    await next.flush();
    expect([ids(page.store), page.pending.value]).toEqual([all, false]);
  });
});

it('US-11 AC7a: a save that lands after the page was hidden keeps the marker for the newer edit', async () => {
  const page = await open();
  const write = page.store.hold('write');
  add(page.session, 'a');
  void page.session.flush().catch(() => {});
  await tick();
  add(page.session, 'b');
  await eraseHeld(page);
  page.session.flushSync();
  write.go();
  await tick();
  expect([ids(page.store), ids(page.device), page.pending.value]).toEqual([['a', 'saved'], ['a', 'b', 'saved'], true]);
});

it('US-11 AC7a: a page that throws as a save lands is not told the newer edit is saved', async () => {
  const page = await open();
  const other = page.store.readSync(ROADMAP_FILE_NAME).body as RoadmapFile;
  page.store.writeSync(ROADMAP_FILE_NAME, { ...other, measurements: [...other.measurements, { ...other.measurements[0], id: 'theirs', recordedAt: '2026-11-01' }] });
  page.host.remoteChanged = () => { throw new Error('listener broke'); };
  await midSave('go')(page);
  expect(ids(page.store)).toEqual(['a', 'saved', 'theirs']);
});

it.each(['a refused sign-in', 'writes stopped here'])('US-11 AC7a: a retry over %s is not kept for later', async (why) => {
  const page = await open();
  page.store.hold('write').fail(why === 'a refused sign-in' ? new StorageError('refused', undefined, undefined, 401, undefined, 'refused') : undefined);
  add(page.session, 'a');
  await page.session.flush().catch(() => {});
  if (why === 'writes stopped here') Object.assign((page.host as Extract<RecordHost, { tier: 'cloud' }>).mirror, { writesStopped: () => true });
  const { read, erased } = await eraseHeld(page);
  expect(page.session.retry()).toBeNull();
  read.fail();
  await erased;
  await page.fire();
  expect([page.store.writes, ids(page.store)]).toEqual([2, ['saved']]);
});

it('US-11 AC7a: a save asked for while nothing waits answers saved', async () => {
  const page = await open();
  await eraseHeld(page);
  await expect(page.session.flush()).resolves.toBeUndefined();
  expect(page.store.writes).toBe(1);
});

it('US-11 AC7a: on this device a hidden page still writes the record, its only copy, and the erase then removes it', async () => {
  const page = await open('device');
  add(page.session, 'a');
  const { read, erased } = await eraseHeld(page);
  await expect(page.session.flush()).rejects.toThrow(ERASE_BUSY);
  expect(ids(page.store)).toEqual(['saved']);
  page.session.flushSync();
  expect(ids(page.store)).toEqual(['a', 'saved']);
  read.go();
  expect(await erased).toEqual({ success: true });
  expect(ids(page.store)).toEqual([]);
});
