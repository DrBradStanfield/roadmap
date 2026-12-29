import { describe, expect, it } from 'vitest';
import { FakeDropbox, phone } from './cloud.test-helpers';
import { newRecord } from './my-data';
import { importDeviceSamples } from '../../packages/health-core/src/device-import';
import { mergeFiles } from '../../packages/health-core/src/merge';
import { createEmptyFile, type RoadmapFile, type RoadmapProfile } from '../../packages/health-core/src/roadmap-file';
import { stampProfile } from '../../packages/health-core/src/state-edits';

const at = (day: number, hour = 8) => new Date(Date.UTC(2026, 11, day, hour)).toISOString();
const IMPORT = at(20, 19);
const ctx = { deviceId: 'phone', now: at(21) };

const blank = () => newRecord(at(1), 'phone', 'en-NZ', 'Pacific/Auckland');
const write = (file: RoadmapFile, changes: object, now: string) => stampProfile(file, changes as Partial<RoadmapProfile>, now);
const typed = (file: RoadmapFile, heightCm: number | null, now: string) => write(file, { heightCm }, now);
const fill = (file: RoadmapFile, value = 172, measuredAt = '2019-05-01T08:00:00+12:00', now = IMPORT) =>
  importDeviceSamples(file, [{ externalId: `h-${measuredAt}-${value}`, metricType: 'height', value, measuredAt }], { now, source: 'apple_health' }).file;
const bothOrders = (a: RoadmapFile, b: RoadmapFile) => [mergeFiles(a, b, ctx), mergeFiles(b, a, ctx)].map((f) => f.profile.heightCm);

describe('US-25 AC13i: a height from Apple Health gives way to a height a person typed on another device', () => {
  it.each<[string, (base: RoadmapFile) => RoadmapFile, (phone: RoadmapFile) => RoadmapFile, number | null]>([
    ['typed before the import', (f) => typed(f, 180, at(5)), (f) => f, 180],
    ['typed after the import', (f) => typed(f, 180, at(20, 22)), (f) => f, 180],
    ['typed by a device whose clock runs years behind', (f) => typed(f, 180, '2020-01-01T00:00:00.000Z'), (f) => f, 180],
    ['none typed', (f) => f, (f) => f, 172],
    ['none typed, another field saved on the website later', (f) => write(f, { sex: 'female' }, at(20, 22)), (f) => f, 172],
    ['typed before, another field saved on the phone after the import', (f) => typed(f, 180, at(5)), (f) => write(f, { sex: 'female' }, at(20, 23)), 180],
    ['none typed, another field saved on the phone after the import', (f) => f, (f) => write(f, { sex: 'female' }, at(20, 23)), 172],
    ['cleared on the website, a clear the phone has not read', (f) => typed(typed(f, 180, at(4)), null, at(5)), (f) => f, null],
    ['typed on both: the later one, on the phone', (f) => typed(f, 180, at(5)), (f) => typed(f, 175, at(20, 23)), 175],
  ])('%s', (_name, website, later, want) => {
    const base = blank();
    const phoneCopy = later(fill(base));
    expect(bothOrders(phoneCopy, website(base))).toEqual([want, want]);
    // Again changes nothing.
    const once = mergeFiles(phoneCopy, website(base), ctx);
    expect(bothOrders(once, website(base))).toEqual([want, want]);
    expect(bothOrders(once, phoneCopy)).toEqual([want, want]);
  });

  it('a profile with no field of its own', () => {
    const empty = createEmptyFile({ deviceId: 'phone', now: at(19) });
    const filled = fill(empty);
    expect(filled.profile.heightCm).toBe(172);
    expect(bothOrders(filled, empty)).toEqual([172, 172]);
    // Typed on a device whose own record is older than the phone's empty one.
    const website = createEmptyFile({ deviceId: 'web', now: at(1) });
    expect(bothOrders(filled, typed(website, 180, at(5)))).toEqual([180, 180]);
    expect(filled.meta.updatedAt).toBe(IMPORT);
  });

  it('the other fields keep their own clocks through the import', () => {
    const base = write(blank(), { sex: 'female' }, at(5));
    const website = write(blank(), { sex: 'male' }, at(6));
    expect(mergeFiles(fill(base), website, ctx).profile.sex).toBe('male');
    // A record from before field stamps: the object's stamp counts for each field.
    const { fieldStamps: _, ...profile } = base.profile;
    const legacy = fill({ ...base, profile });
    expect(mergeFiles(legacy, website, ctx).profile.sex).toBe('male');
    expect(mergeFiles(legacy, write(blank(), { sex: 'male' }, at(4)), ctx).profile.sex).toBe('female');
    expect(bothOrders(legacy, typed(blank(), 180, at(4)))).toEqual([180, 180]);
    // An object stamp ahead of every field stamp counts for each field too.
    const ahead = fill({ ...base, profile: { ...base.profile, updatedAt: at(9) } });
    expect(bothOrders(ahead, typed(blank(), 180, at(4)))).toEqual([180, 180]);
  });

  it('a height cleared and filled again gives way to one typed after the clear, not to one typed before it', () => {
    const cleared = typed(typed(blank(), 180, at(4)), null, at(10));
    const filled = fill(cleared, 172, at(12));
    expect(bothOrders(filled, cleared)).toEqual([172, 172]);
    expect(bothOrders(filled, typed(cleared, 181, at(11)))).toEqual([181, 181]);
    expect(bothOrders(filled, typed(blank(), 181, at(6)))).toEqual([172, 172]);
  });

  it('two iPhones that each fill a height agree, and both give way to a typed one', () => {
    const [one, two] = [fill(blank(), 172), fill(blank(), 174, '2024-05-01T08:00:00+12:00', at(20, 20))];
    const [a, b] = bothOrders(one, two);
    expect(a).toBe(b);
    expect(bothOrders(mergeFiles(one, two, ctx), typed(blank(), 180, at(5)))).toEqual([180, 180]);
  });

  it('a filled height still counts as held: Apple Health never replaces it', () => {
    const filled = fill(blank());
    expect(fill(filled, 190, at(21))).toBe(filled);
  });

  it('a height filled by an app from before this rule keeps the time of its import (limit)', () => {
    const older = typed(blank(), 172, IMPORT);
    expect(bothOrders(older, typed(blank(), 180, at(5)))).toEqual([172, 172]);
  });
});

describe('US-25 AC13i through the real engine and one cloud', () => {
  type Device = Awaited<ReturnType<typeof phone>>;
  const openAs = async (device: Device, name: string, first = false) =>
    (JSON.parse(await device.engine.cloudOpen('dropbox', name, first, false)) as { erase: string }).erase;
  const edit = (device: Device, erase: string, change: object, now: string) =>
    expect(JSON.parse(device.engine.cloudEdit(JSON.stringify(change), erase, 'si', now))).toMatchObject({ ok: true });
  const reading = { kind: 'appleHealth', samples: [{ externalId: 'h', metricType: 'height', value: 172, measuredAt: '2019-05-01T08:00:00+12:00' }] };

  it.each([[true, 180], [false, 172]])('typed on the website: %s; the phone imports before it reads the cloud', async (isTyped, want) => {
    const drop = new FakeDropbox();
    drop.put(blank());
    const [website, iphone] = [await phone(drop), await phone(drop)];
    const [w, p] = [await openAs(website, 'web'), await openAs(iphone, 'iphone')];
    if (isTyped) edit(website, w, { kind: 'profile', height: 180 }, at(20));
    expect(await website.engine.cloudFlush()).toBe('saved');
    edit(iphone, p, reading, IMPORT);
    expect(await iphone.engine.cloudFlush()).toBe('saved');
    await website.engine.cloudRefresh();
    expect(drop.record.profile.heightCm).toBe(want);
    expect(JSON.parse(iphone.state.phoneText!)).toMatchObject({ profile: { heightCm: want } });
  });

  it.each([[true, 180], [false, 172]])('the app used alone first, then connected to a cloud with a typed height: %s', async (isTyped, want) => {
    const drop = new FakeDropbox();
    drop.put(isTyped ? typed(blank(), 180, at(2)) : blank());
    const iphone = await phone(drop);
    iphone.state.phoneText = JSON.stringify(fill(newRecord(at(19), 'iphone', 'en-NZ', 'Pacific/Auckland')));
    await openAs(iphone, 'iphone', true);
    await iphone.engine.cloudFlush();
    expect(drop.record.profile.heightCm).toBe(want);
  });
});
