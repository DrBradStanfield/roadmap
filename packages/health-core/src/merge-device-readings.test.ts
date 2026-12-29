import { describe, expect, it } from 'vitest';
import { isActive } from './blood-tests';
import { importDeviceSamples, type DeviceSample } from './device-import';
import { mergeFiles } from './merge';
import { mergeWithCloud } from './merge-device-readings';
import { appendMeasurement, correctValue } from './record-edits';
import { removeValues } from './record-remove';
import { contentOf } from './record-session-content';
import { ROADMAP_DOC } from './roadmap-doc';
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';

const DAY = '2026-12-20';
const at = (hm: string, day = DAY) => `${day}T${hm}:00.000Z`;
const ctx = { deviceId: 'phone', now: at('12:00', '2026-12-27') };
const empty = () => createEmptyFile({ deviceId: 'web', now: at('00:00', '2026-12-01') });

let n = 0;
const sample = (metricType: string, value: number, measuredAt: string, pairId?: string): DeviceSample => ({ externalId: `hk-${++n}`, metricType, value, measuredAt, ...(pairId ? { pairId } : null) });
const take = (file: RoadmapFile, samples: DeviceSample[], now = at('19:05')) => importDeviceSamples(file, samples, { now, source: 'apple_health' }).file;
const pair = (sys: number, dia: number, t = at('19:00')) => { const id = `p-${++n}`; return [sample('systolic_bp', sys, t, id), sample('diastolic_bp', dia, t, id)]; };
const ok = (result: { ok: boolean; file?: RoadmapFile }) => { if (!result.ok) throw new Error(JSON.stringify(result)); return result.file!; };
const add = (file: RoadmapFile, metricType: string, value: number, day = DAY, now = at('11:00')) => ok(appendMeasurement(file, { metricType, value, recordedAt: day, now }));
const row = (file: RoadmapFile, metricType: string, value: number, now = at('11:00'), status: 'active' | 'entered-in-error' = 'active', day = DAY): RoadmapFile =>
  ({ ...file, measurements: [...file.measurements, { ...createMeasurement({ id: `t-${++n}`, metricType, value, recordedAt: `${day}T00:00:00.000Z`, createdAt: now, source: 'manual' }), status }] });
const typedPair = (file: RoadmapFile, sys: number, dia: number, now?: string) => row(row(file, 'systolic_bp', sys, now), 'diastolic_bp', dia, now);
const fix = (file: RoadmapFile, metricType: string, newValue: number, now: string) =>
  ok(correctValue(file, { id: file.measurements.find((r) => r.metricType === metricType && isActive(r))!.id, newValue, now }));
const active = (file: RoadmapFile) => file.measurements.filter(isActive).map((r) => `${r.metricType} ${r.recordedAt.slice(0, 10)} ${r.value}`).sort();
const values = (file: RoadmapFile) => file.measurements.filter(isActive).map((r) => r.value).sort((a, b) => a - b);
const slots = (file: RoadmapFile) => [...new Set(file.measurements.filter(isActive).map((r) => `${r.metricType}@${r.recordedAt.slice(0, 10)}`))].sort();
const ids = (file: RoadmapFile) => file.measurements.map((r) => r.id).sort();

/** The merge, checked: nothing lost, run again nothing changes, and a copy that merges the plain way agrees in both orders. */
function meet(local: RoadmapFile, cloud: RoadmapFile): RoadmapFile {
  const merged = mergeWithCloud(local, cloud, ctx);
  const plain = mergeFiles(local, cloud, ctx);
  expect(ids(merged)).toEqual(ids(plain));
  expect(slots(merged)).toEqual(slots(plain)); // no day loses its value, no day gains one
  expect(contentOf(mergeWithCloud(merged, cloud, ctx))).toBe(contentOf(merged));
  expect(contentOf(mergeWithCloud(local, merged, ctx))).toBe(contentOf(merged));
  for (const [a, b] of [[merged, cloud], [cloud, merged], [merged, local], [local, merged]]) expect(active(mergeFiles(a, b, ctx))).toEqual(active(merged));
  return merged;
}

describe('US-25 AC13j: an Apple Health reading the cloud has never held gives way to another source\'s value that day', () => {
  it('weight, waist and both numbers of a blood pressure', () => {
    expect(values(meet(take(empty(), [sample('weight', 85, at('19:00'))]), add(empty(), 'weight', 82)))).toEqual([82]);
    expect(values(meet(take(empty(), [sample('waist', 94, at('07:00'))]), add(empty(), 'waist', 90)))).toEqual([90]);
    expect(values(meet(take(empty(), pair(145, 95)), typedPair(empty(), 130, 85)))).toEqual([85, 130]);
  });

  it('a value from a report or a chat counts as another source, a second Apple Health reading does not', () => {
    const cloud = { ...empty(), measurements: [createMeasurement({ id: 'r', metricType: 'weight', value: 82, recordedAt: at('00:00'), createdAt: at('11:00'), source: 'lab_import' as never })] };
    expect(values(meet(take(empty(), [sample('weight', 85, at('19:00'))]), cloud))).toEqual([82]);
    expect(values(meet(take(empty(), [sample('weight', 85, at('19:00'))]), take(empty(), [sample('weight', 83, at('07:00'))], at('07:05'))))).toEqual([85]);
  });

  it('nothing typed that day: the reading stays; other days are never touched', () => {
    for (const day of ['2026-12-19', '2026-12-21']) {
      expect(active(meet(take(empty(), [sample('weight', 85, at('19:00'))]), add(empty(), 'weight', 82, day, at('11:00', '2026-12-21'))))).toEqual([`weight 2026-12-20 85`, `weight ${day} 82`].sort());
    }
    expect(active(meet(take(empty(), [sample('weight', 85, at('19:00'))]), add(empty(), 'waist', 90)))).toHaveLength(2);
  });

  it.each([
    ['just before midnight in Auckland', '2026-12-20T23:59:00+13:00', [82]],
    ['just after midnight in Auckland, the same UTC day', '2026-12-21T00:01:00+13:00', [82, 85]],
    ['in the evening in Honolulu, the next UTC day', '2026-12-20T20:00:00-10:00', [82]],
    ['in Honolulu the day before, the same UTC day', '2026-12-19T23:00:00-10:00', [82, 85]],
  ])('the day is the day where the reading was taken: %s', (_name, measuredAt, want) => {
    expect(values(meet(take(empty(), [sample('weight', 85, measuredAt)], at('23:00', '2026-12-21')), add(empty(), 'weight', 82)))).toEqual(want);
  });

  it('a value removed or corrected on either copy does not make a reading give way', () => {
    const typed = add(empty(), 'weight', 82);
    const removed = ok(removeValues(typed, [typed.measurements[0].id], at('12:00')) as never);
    // Removed on this phone, not sent yet: the cloud still shows it.
    expect(values(meet(take(removed, [sample('weight', 85, at('19:00'))]), typed))).toEqual([85]);
    // Removed on the website, and the phone still held it as removed or never read it.
    expect(values(meet(take(empty(), [sample('weight', 85, at('19:00'))]), removed))).toEqual([85]);
  });

  it('a value this phone erased does not make a reading give way', () => {
    const typed = add(empty(), 'weight', 82);
    const gone = typed.measurements[0].id;
    const erased: RoadmapFile = { ...empty(), meta: { ...empty().meta, eraseEpoch: 1, erasedAt: at('10:00') }, erasedRows: { fromEpoch: 1, ids: [gone] } };
    const local = take(erased, [sample('weight', 85, at('19:00'))]);
    const merged = meet(local, typed);
    expect(values(merged)).toEqual([85]);
    expect(ids(merged)).not.toContain(gone);
  });

  it('a reading from before an erase the phone has not read gives way to a value typed after it', () => {
    const before = add(empty(), 'waist', 90);
    const cloud = add({ ...empty(), meta: { ...empty().meta, eraseEpoch: 1, erasedAt: at('10:00') }, erasedRows: { fromEpoch: 1, ids: [before.measurements[0].id] } }, 'weight', 82, DAY, at('11:00'));
    expect(active(meet(take(before, [sample('weight', 85, at('19:00'))]), cloud))).toEqual(['weight 2026-12-20 82']);
  });

  it('a typed correction of an imported value holds against a second reading, and the row it corrected stays crossed out', () => {
    const synced = take(empty(), [sample('weight', 85, at('07:00'))], at('07:05'));
    const cloud = ok(correctValue(synced, { id: synced.measurements[0].id, newValue: 82, now: at('11:00') }));
    expect(values(meet(take(synced, [sample('weight', 86, at('19:00'))]), cloud))).toEqual([82]);
    // A second iPhone that imports the corrected reading under its own row.
    const again = { ...sample('weight', 85, at('07:00')), externalId: synced.measurements[0].externalId! };
    expect(values(meet(take(empty(), [again]), cloud))).toEqual([82]);
  });

  it('one half of a pressure corrected, both halves replaced on the phone: the new pair stays whole', () => {
    const synced = take(empty(), pair(145, 95, at('07:00')), at('07:05'));
    const sys = synced.measurements.find((r) => r.metricType === 'systolic_bp')!;
    const cloud = ok(correctValue(synced, { id: sys.id, newValue: 130, now: at('11:00') }));
    expect(values(meet(take(synced, pair(150, 98)), cloud))).toEqual([98, 150]);
    // A phone that never read the first pair holds nothing the correction needs.
    expect(values(meet(take(empty(), pair(150, 98)), cloud))).toEqual([95, 130]);
  });

  it.each([['systolic_bp', 145, [98, 145]], ['diastolic_bp', 92, [92, 150]]])('a new pair whose %s was corrected on the phone stays whole beside a typed pair', (metric, value, want) => {
    const phone = fix(take(empty(), pair(150, 98)), metric, value, at('19:10'));
    expect(values(meet(phone, typedPair(empty(), 130, 80)))).toEqual(want);
    // Both numbers corrected: a typed reading of its own, so the later one is shown.
    expect(values(meet(fix(fix(phone, 'systolic_bp', 146, at('19:11')), 'diastolic_bp', 91, at('19:12')), typedPair(empty(), 130, 80)))).toEqual([91, 146]);
  });

  it('a new pair corrected on the phone gives way when the typed pair, corrected later still, is the whole one', () => {
    const phone = fix(take(empty(), pair(150, 98)), 'systolic_bp', 145, at('19:10'));
    expect(values(meet(phone, fix(typedPair(empty(), 130, 80), 'systolic_bp', 131, at('20:00'))))).toEqual([80, 131]);
  });

  it('a new pair does not give way to a pair the cloud holds from two readings', () => {
    const [typed, taken] = [typedPair(empty(), 122, 72), take(empty(), pair(123, 73, at('07:00')), at('12:00'))];
    const cloud = mergeFiles(fix(typed, 'systolic_bp', 124, at('13:00')), taken, ctx);
    expect(values(cloud)).toEqual([73, 124]); // the plain merge takes each number on its own
    expect(values(meet(take(empty(), pair(150, 98)), cloud))).toEqual([98, 150]);
    // The same from two typed readings, and from two Apple Health readings with a correction.
    const later = mergeFiles(fix(typed, 'systolic_bp', 124, at('13:00')), typedPair(empty(), 125, 75, at('12:00')), ctx);
    expect(values(later)).toEqual([75, 124]);
    expect(values(meet(take(empty(), pair(150, 98)), later))).toEqual([98, 150]);
    const two = mergeFiles(fix(taken, 'systolic_bp', 124, at('18:00')), take(taken, pair(133, 83, at('16:00')), at('17:00')), ctx);
    expect(values(two)).toEqual([83, 124]);
    expect(values(meet(take(empty(), pair(150, 98)), two))).toEqual([98, 150]);
    // Two iPhones that import two readings at the same moment: the time each was taken tells them apart.
    const other = fix(take(empty(), pair(133, 83, at('09:00')), at('12:00')), 'diastolic_bp', 84, at('13:00'));
    const same = take(empty(), pair(123, 73, at('07:00')), at('12:01'));
    const crossed = mergeFiles(other, { ...same, measurements: same.measurements.map((r) => ({ ...r, createdAt: `${DAY}T12:00:03.000Z` })) }, ctx);
    expect(values(crossed)).toEqual([84, 123]);
    expect(values(meet(take(empty(), pair(150, 98)), crossed))).toEqual([98, 150]);
    // One number of a typed pair corrected is still one reading. So is a pair whose halves were stamped a moment apart.
    expect(values(meet(take(empty(), pair(150, 98)), fix(typed, 'systolic_bp', 124, at('13:00'))))).toEqual([72, 124]);
    const apart = row(row(empty(), 'systolic_bp', 122), 'diastolic_bp', 72, `${DAY}T11:00:02.000Z`);
    expect(values(meet(take(empty(), pair(150, 98)), apart))).toEqual([72, 122]);
  });

  it('a pressure corrected in one browser and another typed in a second one show one number each, after the new pair gave way (limit)', () => {
    const one = fix(typedPair(empty(), 122, 72), 'systolic_bp', 124, at('13:00')); // not synced yet
    const [two, phone] = [typedPair(empty(), 135, 85, at('12:00')), take(empty(), pair(150, 98))];
    const cloud = meet(phone, two);
    expect(values(cloud)).toEqual([85, 135]);
    expect(values(meet(one, cloud))).toEqual([85, 124]);
    expect(values(mergeFiles(one, mergeFiles(phone, two, ctx), ctx))).toEqual([98, 150]); // the plain merge
  });

  it('corrections that name each other in a hand-edited file do not hang', () => {
    const typed = typedPair(empty(), 122, 72);
    const [a, b] = typed.measurements;
    const loop = { ...typed, measurements: [{ ...a, correctsId: b.id }, { ...b, correctsId: a.id }] };
    expect(values(meet(take(empty(), pair(150, 98)), loop))).toHaveLength(2);
  });

  it('a half corrected after the phone replaced the other half: one number from each, as the plain merge (limit)', () => {
    const synced = take(empty(), pair(145, 95, at('07:00')), at('07:05'));
    expect(values(meet(take(synced, pair(150, 98)), fix(synced, 'systolic_bp', 130, at('20:00'))))).toEqual([98, 130]);
  });

  it('a reading this session saw in the cloud is not new once a racing write took it out, so both are never crossed out', () => {
    const [phone, typed] = [take(empty(), [sample('weight', 85, at('19:00'))]), add(empty(), 'weight', 82)];
    const held = new Set<string>();
    mergeWithCloud(phone, phone, ctx, held); // its own save
    const third = mergeFiles(typed, phone, ctx); // another device read the cloud before the racing write
    expect(values(mergeWithCloud(mergeWithCloud(phone, typed, ctx, held), third, ctx, held))).toEqual([85]);
  });

  it('the typed value removed after its reading gave way: the day has no value, and that reading is not imported again (limit)', () => {
    const reading = sample('weight', 85, at('19:00'));
    const merged = meet(take(empty(), [reading]), add(empty(), 'weight', 82));
    const removed = ok(removeValues(merged, [merged.measurements.find(isActive)!.id], at('20:00')) as never);
    expect(values(take(removed, [reading], at('21:00')))).toEqual([]);
    expect(values(take(removed, [sample('weight', 86, at('20:30'))], at('21:00')))).toEqual([86]);
  });

  it('half of a pressure alone on the day never mixes with half of another', () => {
    expect(values(meet(take(empty(), pair(145, 95)), row(empty(), 'systolic_bp', 130)))).toEqual([95, 145]);
  });

  it('a reading the cloud already holds is left to the plain merge, a quarantined id included', () => {
    const local = take(empty(), [sample('weight', 85, at('19:00'))]);
    const both = { ...local, measurements: [...local.measurements, ...add(empty(), 'weight', 82).measurements] };
    expect(values(meet(local, both))).toEqual([85]);
    const dup = { ...both, measurements: both.measurements.map((r) => (r.source === 'apple_health' ? { ...r, id: `${r.id}#dup-0123abcd` } : r)) };
    expect(values(mergeWithCloud(local, dup, ctx))).toEqual([85]);
  });

  it('two copies in the cloud merge the plain way in either order, before and after the phone writes one of them', () => {
    const [a, b] = [add(empty(), 'weight', 82), add(empty(), 'waist', 90)];
    const phone = take(take(empty(), [sample('weight', 85, at('19:00'))]), [sample('waist', 94, at('19:00'))]);
    for (const [x, y] of [[a, b], [b, a]]) {
      const cloud = ROADMAP_DOC.merge(x, y, ctx);
      const merged = meet(phone, cloud);
      expect(values(merged)).toEqual([82, 90]);
      for (const [p, q] of [[merged, x], [x, merged], [merged, y], [y, merged]]) expect(values(ROADMAP_DOC.merge(p, q, ctx))).toEqual([82, 90]);
    }
  });

  it('two typed values merge exactly as before: the later one is shown, also beside a new reading of another day', () => {
    const [a, b] = [add(empty(), 'weight', 82), add(empty(), 'weight', 83, DAY, at('12:00'))];
    for (const [local, cloud] of [[a, b], [b, a]]) {
      expect(mergeWithCloud(local, cloud, ctx)).toEqual(mergeFiles(local, cloud, ctx));
      expect(active(meet(take(local, [sample('weight', 85, at('07:00', '2026-12-19'))]), cloud))).toEqual(['weight 2026-12-19 85', 'weight 2026-12-20 83']);
    }
  });
});

// Mulberry32: the same runs every time.
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const DAYS = [DAY, '2026-12-21'];

// Which reading each number came from, told by what was done and never by the merge.
const from = new Map<string, string>();
function act(...args: Parameters<typeof change>): RoadmapFile {
  const next = change(...args);
  const typed = `typed-${++n}`;
  for (const r of next.measurements) if (!from.has(r.id)) from.set(r.id, r.source === 'manual_correction' ? from.get(r.correctsId!)! : r.source === 'apple_health' ? `health-${r.createdAt}-${r.recordedAt}` : typed);
  return next;
}
/** The days whose pressure is shown with numbers from two readings. */
const mixed = (file: RoadmapFile) => DAYS.filter((day) => new Set(file.measurements.filter((r) => isActive(r) && r.metricType.endsWith('_bp') && r.recordedAt.startsWith(day)).map((r) => from.get(r.id))).size > 1);
const onlyAsPlain = (merged: RoadmapFile, plain: RoadmapFile, seed: number) => expect(mixed(merged).filter((day) => !mixed(plain).includes(day)), `mixed pair, seed ${seed}`).toEqual([]);

/** One thing a person or a phone does to a copy; the days and rows it removed. */
function change(file: RoadmapFile, roll: () => number, minute: number, isPhone: boolean, removed: Set<string>): RoadmapFile {
  const pick = <T>(list: readonly T[]) => list[Math.floor(roll() * list.length)];
  const day = pick(DAYS);
  const now = new Date(Date.parse(at('11:00', '2026-12-22')) + minute * 60_000).toISOString();
  const held = file.measurements.filter((r) => isActive(r) && r.recordedAt.startsWith(day));
  const kind = pick(isPhone ? ['health', 'health', 'health', 'type', 'correct', 'remove'] : ['type', 'type', 'correct', 'remove']);
  const isBp = roll() < 0.4;
  if (kind === 'health') {
    const t = at(`${String(Math.floor(roll() * 24)).padStart(2, '0')}:00`, day);
    return take(file, isBp ? pair(140 + Math.floor(roll() * 20), 90, t) : [sample('weight', 85 + Math.floor(roll() * 9), t)], now);
  }
  if (kind === 'type') {
    if (held.some((r) => (r.metricType === 'weight') !== isBp)) return file; // the form asks for a correction instead
    return isBp ? row(row(file, 'systolic_bp', 130, now, 'active', day), 'diastolic_bp', 80, now, 'active', day) : add(file, 'weight', 82, day, now);
  }
  if (held.length === 0) return file;
  const one = pick(held);
  if (kind === 'correct') return ok(correctValue(file, { id: one.id, newValue: one.value - 1, now }));
  const gone = one.metricType === 'weight' ? [one] : held.filter((r) => r.metricType !== 'weight');
  gone.forEach((r) => removed.add(`${r.metricType}@${day}`).add(r.id));
  return ok(removeValues(file, gone.map((r) => r.id), now) as never);
}

describe('US-25 AC13j: random histories', () => {
  it('one meeting: no value lost, no day emptied or filled, run again nothing changes, plain copies agree', () => {
    let stepped = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const roll = random(seed);
      let base = empty();
      for (let i = 0; i < 2; i++) base = act(base, roll, i, true, new Set());
      let [local, cloud] = [base, base];
      for (let i = 0; i < 4; i++) {
        if (roll() < 0.5) local = act(local, roll, Math.floor(roll() * 600), true, new Set());
        else cloud = act(cloud, roll, Math.floor(roll() * 600), false, new Set());
      }
      const merged = meet(local, cloud);
      onlyAsPlain(merged, mergeFiles(local, cloud, ctx), seed);
      if (active(merged).join() !== active(mergeFiles(local, cloud, ctx)).join()) stepped++;
    }
    expect(stepped).toBeGreaterThan(50); // the rule was really used
  });

  it.each([false, true])('two iPhones, a website and a device that merges the plain way, clocks up to two hours apart, writes lost to a race: %s', (races) => {
    let lost = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const roll = random(seed);
      const removed = new Set<string>();
      let cloud = empty();
      const devices = [
        { file: empty(), isPhone: true, plain: false }, { file: empty(), isPhone: true, plain: false },
        { file: empty(), isPhone: false, plain: false }, { file: empty(), isPhone: roll() < 0.5, plain: true },
      ].map((d) => ({ ...d, skew: Math.floor(roll() * 240) - 120, held: new Set<string>(), sending: null as null | { file: RoadmapFile; over: RoadmapFile } }));
      const read = (d: (typeof devices)[number], file = cloud) => {
        const plain = mergeFiles(d.file, file, ctx);
        const merged = d.plain ? plain : mergeWithCloud(d.file, file, ctx, d.held);
        onlyAsPlain(merged, plain, seed);
        return merged;
      };
      const sync = (d: (typeof devices)[number]) => { d.sending = null; cloud = d.file = read(d); };
      for (let step = 0; step < 14; step++) {
        const d = devices[Math.floor(roll() * devices.length)];
        if (races && d.sending) {
          if (d.sending.over !== cloud) lost++;
          cloud = d.sending.file; // no version check: what another device wrote meanwhile is gone
          d.sending = null;
          d.file = read(d);
        } else if (races && roll() < 0.2) d.sending = { file: read(d), over: cloud };
        else if (roll() < 0.45) sync(d);
        else d.file = act(d.file, roll, 200 + step * 10 + d.skew, d.isPhone, removed);
      }
      for (let round = 0; round < 2; round++) devices.forEach(sync);
      for (const d of devices) expect(active(d.file)).toEqual(active(cloud));
      const any = [...new Set(cloud.measurements.map((r) => `${r.metricType}@${r.recordedAt.slice(0, 10)}`))].sort();
      expect(any.filter((slot) => !slots(cloud).includes(slot) && !removed.has(slot)), `seed ${seed}`).toEqual([]);
      expect(cloud.measurements.filter((r) => isActive(r) && removed.has(r.id)), `removed value back, seed ${seed}`).toEqual([]);
      expect(cloud.measurements.filter(isActive)).toHaveLength(slots(cloud).length); // one value a day
    }
    expect(lost > 50).toBe(races);
  });
});
