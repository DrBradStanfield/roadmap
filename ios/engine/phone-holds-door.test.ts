// US-25 AC92: before a change of engine the app asks whether the phone's file holds the record shown.
import { describe, expect, it } from 'vitest';
import { mergeFiles } from '../../packages/health-core/src/merge';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { NOW, recordWith } from './cloud.test-helpers';
import { phoneHoldsJson } from './entry';

const LATER = '2026-10-22T08:00:00.000Z';
const ask = (phone: unknown, shown: unknown) => phoneHoldsJson(JSON.stringify(phone), JSON.stringify(shown), LATER, 'phone');
const file = async (days: string[], device: string) => await recordWith(days, device) as RoadmapFile;

describe('phoneHoldsJson door (US-25 AC92)', () => {
  it('a merged copy holds the cloud record it was merged with, and a stranger does not', async () => {
    const [cloud, phone] = [await file(['2026-10-01'], 'web'), await file([], 'phone')];
    expect(ask(phone, cloud)).toBe('false');
    expect(ask(mergeFiles(phone, cloud, { deviceId: 'phone', now: NOW }), cloud)).toBe('true');
  });

  it('one row, one corrected value, one profile answer or one erase short is missing', async () => {
    const shown = await file(['2026-10-01', '2026-10-02'], 'phone');
    const short = (change: (phone: RoadmapFile) => void) => {
      const phone = structuredClone(shown);
      change(phone);
      return ask(phone, shown);
    };
    expect(short(() => {})).toBe('true');
    expect(short((phone) => { phone.measurements.pop(); })).toBe('false');
    expect(short((phone) => { delete phone.profile.unitSystem; })).toBe('false');
    const corrected = structuredClone(shown);
    corrected.measurements[0].status = 'entered-in-error';
    expect(ask(shown, corrected)).toBe('false');
    const erased = { ...structuredClone(shown), measurements: [], meta: { ...shown.meta, eraseEpoch: 1, erasedAt: NOW } };
    expect(ask(shown, erased)).toBe('false');
  });

  it('a file that does not read is refused, never held', async () => {
    const shown = await file(['2026-10-01'], 'phone');
    expect(() => phoneHoldsJson('{', JSON.stringify(shown), LATER, 'phone')).toThrow();
    expect(() => ask({ ...shown, schemaVersion: 99 }, shown)).toThrow();
  });
});
