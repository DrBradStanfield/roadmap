/**
 * @vitest-environment jsdom
 *
 * US-25 AC13j: the browser's own copy is not the cloud. A save the cloud refused is merged into that copy the plain
 * way. With the cloud's rule there, one tab would cross out the Apple Health reading while another tab crossed out
 * the typed value for it, and the next visit would leave the day with none.
 */
import { expect, it, vi } from 'vitest';
import { ROADMAP_FILE_NAME, StorageError } from '@roadmap/health-core/adapter';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { RoadmapStore } from './roadmap-store';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

class Tab extends MemoryAdapter {
  online = true;
  private check() { if (!this.online) throw new StorageError('no answer', undefined, new TypeError('Failed to fetch'), undefined, undefined, 'refused'); }
  async read(name: string, signal?: AbortSignal) { this.check(); return super.read(name, signal); }
  async write(name: string, body: object, version: string | null) { this.check(); return super.write(name, body, version); }
}

it('two tabs whose saves fail at different times keep a value for the day', async () => {
  vi.useFakeTimers();
  try {
    const at = (time: string) => `2026-09-25T${time}:00.000Z`;
    const clock = (time: string) => vi.setSystemTime(new Date(at(time)));
    const [day, taken] = ['2026-09-24T00:00:00.000Z', '2026-09-24T19:00:00.000+00:00'];
    clock('10:00');
    localStorage.clear();
    localStorage.setItem('health_roadmap_backend', 'memory');
    const cloud = new MemoryCloud();
    const record = () => JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
    await new MemoryAdapter(cloud).write(ROADMAP_FILE_NAME, createEmptyFile({ deviceId: 'web', now: at('09:00') }), null);
    const [one, two] = [new Tab(cloud), new Tab(cloud)];
    const [a, b] = [await RoadmapStore.create(one), await RoadmapStore.create(two)];

    one.online = false;
    clock('11:00');
    a.addMeasurement('weight', 82, day, a.shownErase);
    await expect(a.flush()).rejects.toThrow(); // waits in the browser's copy
    clock('12:00');
    const phone = record();
    phone.measurements.push(createMeasurement({ id: 'reading', metricType: 'weight', value: 85, recordedAt: taken, createdAt: at('12:00'), source: 'apple_health', externalId: 'hk-1' }));
    await new MemoryAdapter(cloud).write(ROADMAP_FILE_NAME, phone, '1'); // the iPhone's reading reaches the cloud
    clock('12:05');
    await b.refreshFromRemote();
    two.online = false;
    b.addMeasurement('waist', 90, day, b.shownErase);
    await expect(b.flush()).rejects.toThrow();
    one.online = two.online = true;
    clock('12:10');
    await a.flush();
    await b.flush();
    clock('13:00');
    await (await RoadmapStore.create(new Tab(cloud))).flush(); // the next visit takes in the browser's copy
    const weights = record().measurements.filter((row) => row.metricType === 'weight');
    expect(weights.map((row) => row.value).sort()).toEqual([82, 85]);
    expect(weights.filter((row) => row.status === 'active').map((row) => row.value)).toEqual([85]);
  } finally {
    vi.useRealTimers();
  }
});
