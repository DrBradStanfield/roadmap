import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyEdit, newRecord } from './my-data';
import { importDeviceSamples, type DeviceSample } from '../../packages/health-core/src/device-import';
import { stampProfile } from '../../packages/health-core/src/state-edits';
import { mergeFiles } from '../../packages/health-core/src/merge';
import type { RoadmapFile, RoadmapProfile } from '../../packages/health-core/src/roadmap-file';

const NOW = '2026-10-21T08:00:00.000Z';
const CLEARED = '2026-10-03T00:00:00.000Z';
const height = (measuredAt: string, value = 172): DeviceSample => ({ externalId: `h-${measuredAt}`, metricType: 'height', value, measuredAt });

const blank = () => newRecord('2026-10-01T00:00:00.000Z', 'phone', 'en-NZ', 'Pacific/Auckland');
const held = () => stampProfile(blank(), { heightCm: 180 }, '2026-10-02T00:00:00.000Z');
// A cleared height keeps its key as a stamped null.
const clearedAt = (at: string) => stampProfile(held(), { heightCm: null } as unknown as Partial<RoadmapProfile>, at);
const cleared = () => clearedAt(CLEARED);
const clearedThenSex = () => stampProfile(cleared(), { sex: 'female' }, '2026-10-15T00:00:00.000Z');
// Without field stamps, the merge uses the profile's stamp for the clear.
const clearedUnstamped = (): RoadmapFile => {
  const file = cleared();
  const { fieldStamps: _, ...profile } = file.profile;
  return { ...file, profile };
};

const OLDER = '2026-10-02T09:00:00+13:00';
const AFTER = '2026-10-10T09:00:00+13:00';

describe('US-25 AC13i: Apple Health fills a cleared height only from a reading measured after the clear', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it.each(['UTC', 'Pacific/Auckland', 'America/Los_Angeles'])('a clear stamped with no zone is read as UTC on a phone in %s', (zone) => {
    vi.stubEnv('TZ', zone);
    const file = clearedAt('2026-10-03T00:00:00');
    const fill = (at: string) => importDeviceSamples(file, [height(at)], { now: NOW, source: 'apple_health' }).file.profile.heightCm;
    expect([fill('2026-10-02T23:00:00Z'), fill('2026-10-03T01:00:00Z')]).toEqual([null, 172]);
  });

  it('a clear whose stamp is not a time leaves the clear in place', () => {
    const file = clearedUnstamped();
    file.profile.updatedAt = 'unknown';
    expect(importDeviceSamples(file, [height(AFTER)], { now: NOW, source: 'apple_health' }).file).toBe(file);
  });

  it.each<[string, () => RoadmapFile, string[], number | null]>([
    ['never set, an older reading', blank, [OLDER], 172],
    ['cleared, a reading measured after the clear', cleared, [AFTER], 172],
    ['cleared, a reading measured before the clear', cleared, [OLDER], null],
    ['cleared, a reading at the instant of the clear', cleared, ['2026-10-03T00:00:00Z'], null],
    ['cleared, the clear\'s own day in Auckland but an earlier instant', cleared, ['2026-10-03T00:30:00+13:00'], null],
    ['cleared, the day before in Honolulu but a later instant', cleared, ['2026-10-02T15:00:00-10:00'], 172],
    ['cleared, all of history at Connect, every reading before the clear', cleared, ['2019-05-01T08:00:00+12:00', '2024-05-01T08:00:00+12:00', OLDER], null],
    ['cleared, history with one reading after the clear, given first', cleared, [AFTER, '2019-05-01T08:00:00+12:00'], 172],
    ['cleared, then another field saved: the height\'s own stamp counts', clearedThenSex, [AFTER], 172],
    ['cleared with no field stamps: the profile\'s stamp counts, older', clearedUnstamped, [OLDER], null],
    ['cleared with no field stamps: the profile\'s stamp counts, after', clearedUnstamped, [AFTER], 172],
    ['held (180 cm), a later reading', held, [AFTER], 180],
  ])('%s', (_name, make, at, want) => {
    const file = make();
    const newest = Math.max(...at.map((t) => Date.parse(t)));
    const samples = at.map((t) => height(t, Date.parse(t) === newest ? 172 : 150));
    const imported = importDeviceSamples(file, samples, { now: NOW, source: 'apple_health' });
    const door = applyEdit(file, { kind: 'appleHealth', samples }, NOW);
    if (!door.ok) throw new Error(door.message);
    const fills = want === 172;
    expect([imported.file.profile.heightCm, door.file.profile.heightCm, imported.heightSet, imported.skipped.held]).toEqual([want, want, fills, fills ? 0 : 1]);
    // Left alone, the record is the same object, so nothing is written.
    if (!fills) expect(imported.file).toBe(file);
  });

  it("a height filled after the clear is kept when the phone's copy meets the website's cleared copy, in either order", () => {
    const web = cleared();
    const phone = importDeviceSamples(web, [height(AFTER)], { now: NOW, source: 'apple_health' }).file;
    expect(mergeFiles(phone, web, { deviceId: 'phone', now: NOW }).profile.heightCm).toBe(172);
    expect(mergeFiles(web, phone, { deviceId: 'web', now: NOW }).profile.heightCm).toBe(172);
  });
});
