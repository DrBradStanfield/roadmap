/**
 * US-25 AC13j: a browser's own copy, which its tabs share while a save waits, merges by the same rule as the cloud's, so
 * a typed value holds and no day is left without one.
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
  return async (net = new Net(cloud)) => {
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
  await one.session.flush(); // the typed value holds, though the reading was in the cloud first
  two.net.online = false;
  edit(two, type('waist', 90, time('11:10')));
  await expect(two.session.flush()).rejects.toThrow(); // merged into the browser's copy, beside the typed 82; then closed
  time('12:00');
  await (await browser()).session.flush(); // the next visit

  const weights = (JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile).measurements.filter((r) => r.metricType === 'weight');
  expect(weights.map((r) => r.value).sort()).toEqual([82, 85]);
  expect(weights.filter(isActive).map((r) => r.value)).toEqual([82]);
});
