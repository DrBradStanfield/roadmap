/**
 * US-25 AC13j: the rule for a new Apple Health reading is for the cloud only. A device's own copy, which browser tabs
 * share while a save waits, merges the plain way. What a session has read there starts with its opening read.
 */
import { expect, it } from 'vitest';
import { ROADMAP_FILE_NAME, StorageError } from './adapter';
import { isActive } from './blood-tests';
import { importDeviceSamples } from './device-import';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import { appendMeasurement } from './record-edits';
import type { RecordHost } from './record-host';
import { RecordSession } from './record-session';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';

let clock = 0;
const time = (hm: string) => { clock = Date.parse(`2026-12-20T${hm}:00.000Z`); return new Date(clock).toISOString(); };

class Net extends MemoryAdapter {
  online = true;
  private check() { if (!this.online) throw new StorageError('no answer', undefined, undefined, undefined, undefined, 'refused'); }
  async read(name: string) { this.check(); return super.read(name); }
  async write(name: string, body: object, version: string | null) { this.check(); return super.write(name, body, version); }
}

/** One browser or phone: its own copy and one mark that a save waits. */
function device(cloud: MemoryCloud) {
  const copy = new MemoryAdapter(new MemoryCloud());
  let waits = false;
  return async (net = new Net(cloud)) => { // another `net`: the same device on another cloud or account
    const host = {
      tier: 'cloud', store: net, deviceId: () => 'device', clock: { now: () => clock },
      timers: { set: () => 0, clear: () => {} }, remoteChanged: () => {}, failureCause: () => 'other', report: () => {}, clearOffFileData: () => {},
      mirror: { adapter: copy, writesStopped: () => false, wipe: async () => {}, opened: () => {}, pending: { get: () => waits, set: () => { waits = true; }, clear: () => { waits = false; } } },
    } as unknown as RecordHost;
    return { net, session: await RecordSession.open(host) };
  };
}
type Seat = Awaited<ReturnType<ReturnType<typeof device>>>;
const edit = (seat: Seat, change: (file: RoadmapFile) => RoadmapFile) => seat.session.edit(change, seat.session.eraseIdentity);
const type = (metricType: string, value: number, now: string) => (file: RoadmapFile) => {
  const result = appendMeasurement(file, { metricType, value, recordedAt: '2026-12-19', now });
  if (!result.ok) throw new Error(result.message);
  return result.file;
};
const weigh = (value: number, now: string) => (file: RoadmapFile) =>
  importDeviceSamples(file, [{ externalId: 'hk', metricType: 'weight', value, measuredAt: '2026-12-19T19:00:00Z' }], { now, source: 'apple_health' }).file;

it('two tabs of one browser whose saves fail at different times never leave the day without a value', async () => {
  const cloud = new MemoryCloud();
  await new MemoryAdapter(cloud).write(ROADMAP_FILE_NAME, createEmptyFile({ deviceId: 'web', now: time('09:00') }), null);
  const [browser, phone] = [device(cloud), device(cloud)];
  const [one, two, iphone] = [await browser(), await browser(), await phone()];

  one.net.online = false;
  edit(one, type('weight', 82, time('10:00')));
  await expect(one.session.flush()).rejects.toThrow(); // waits in the browser's copy
  edit(iphone, weigh(85, time('11:00')));
  await iphone.session.flush();
  await two.session.refreshFromRemote('pressed'); // this tab now holds the reading
  one.net.online = true;
  time('11:05');
  await one.session.flush(); // the cloud crosses out the typed value, the older of the two
  two.net.online = false;
  edit(two, type('waist', 90, time('11:10')));
  await expect(two.session.flush()).rejects.toThrow(); // merged into the browser's copy, beside the typed 82; then closed
  time('12:00');
  await (await browser()).session.flush(); // the next visit

  const weights = (JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile).measurements.filter((r) => r.metricType === 'weight');
  expect(weights.map((r) => r.value).sort()).toEqual([82, 85]);
  expect(weights.filter(isActive).map((r) => r.value)).toEqual([85]);
});

const file = (cloud: MemoryCloud) => JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
const put = async (cloud: MemoryCloud, body: RoadmapFile) => { const at = new MemoryAdapter(cloud); await at.write(ROADMAP_FILE_NAME, body, (await at.read(ROADMAP_FILE_NAME)).version); };
const weights = (body: RoadmapFile) => [true, false].map((on) => body.measurements.filter((r) => r.metricType === 'weight' && isActive(r) === on).map((r) => r.value));
const blank = () => createEmptyFile({ deviceId: 'web', now: time('09:00') });
const waist = () => type('waist', 90, time('12:00'));

/** The iPhone's 85 is in the cloud, and the website typed 82 without reading it. */
async function sent() {
  const cloud = new MemoryCloud();
  await put(cloud, blank());
  const typed = type('weight', 82, time('10:00'))(file(cloud));
  const iphone = await device(cloud)();
  edit(iphone, weigh(85, time('11:00')));
  await iphone.session.flush();
  return { cloud, typed };
}

it.each([['at once', false], ['after a first read that failed', true]])('a second iPhone that saw the reading when it opened, %s, keeps it when a racing write takes it out of the cloud', async (_name, fails) => {
  const { cloud, typed } = await sent();
  const open = device(cloud);
  const net = new Net(cloud);
  net.online = !fails;
  if (fails) await expect(open(net)).rejects.toThrow();
  net.online = true;
  for (const how of ['re-read', 'save'] as const) {
    const second = await open(net);
    expect(weights(second.session.file)).toEqual([[85], []]);
    const before = file(cloud);
    await put(cloud, typed);
    if (how === 're-read') await second.session.refreshFromRemote('pressed');
    edit(second, waist());
    await second.session.flush();
    expect(weights(file(cloud)), how).toEqual([[85], [82]]);
    await put(cloud, before);
  }
});

it('what was read in one account or cloud does not count in the next one', async () => {
  const { cloud, typed } = await sent();
  const open = device(cloud);
  const first = await open();
  edit(first, waist());
  first.net.online = false;
  await expect(first.session.flush()).rejects.toThrow(); // the reading is in the phone's copy, which waits
  const next = new MemoryCloud();
  await put(next, typed);
  await (await open(new Net(next))).session.flush();
  expect(weights(file(next))).toEqual([[82], [85]]);
});
