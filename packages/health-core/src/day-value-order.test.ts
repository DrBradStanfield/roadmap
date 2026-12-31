/**
 * US-25 AC13j: the order of a day's values. An imported blood pressure in the crisis range stands above a typed value,
 * unless the person corrected that same reading; a typed value stands above every other imported reading.
 */
import { describe, expect, it } from 'vitest';
import { isActive } from './blood-tests';
import { importDeviceSamples } from './device-import';
import { mergeFiles } from './merge';
import { computePlan } from './plan';
import { appendMeasurement, correctValue, findActiveInSlot } from './record-edits';
import { slotIndex } from './record-edits-bulk';
import { slotKey } from './record-edit-rules';
import { appendPressurePair } from './record-edits-pressure';
import { pressureHistory } from './record-pressure-history';
import { removeValues } from './record-remove';
import { createEmptyFile, createMeasurement, type FileMeasurement as Row, type RoadmapFile } from './roadmap-file';
import { isBpCrisis } from './units';

type Pair = readonly [number, number];
const DAY = '2026-12-20';
const at = (time: string) => `${DAY}T${time}:00.000Z`;
const ctx = { deviceId: 'phone', now: '2026-12-27T12:00:00.000Z' };
const HALVES = ['systolic_bp', 'diastolic_bp'] as const;
const empty = (): RoadmapFile => { const file = createEmptyFile({ deviceId: 'web', now: '2026-12-01T00:00:00.000Z' }); return { ...file, profile: { ...file.profile, sex: 'male', birthYear: 1970, birthMonth: 4, heightCm: 178 } } as RoadmapFile; };
const ok = (result: { ok: boolean; file?: RoadmapFile }) => { if (!result.ok) throw new Error(JSON.stringify(result)); return result.file!; };
const typed = ([systolic, diastolic]: Pair, time = '07:00', file = empty()) => ok(appendPressurePair(file, { systolic, diastolic, recordedAt: DAY, latestDay: DAY, now: at(time) }));
type Store = 'apple_health' | 'fitbit';
/** `id` names the reading in the store: the same id on two phones is the same reading. */
const read = (file: RoadmapFile, pair: Pair, id: string, time = '19:00', now = time, source: Store = 'apple_health') => importDeviceSamples(file,
  HALVES.map((metricType, i) => ({ externalId: `${metricType}-${id}`, metricType, value: pair[i], measuredAt: at(time), pairId: id })), { now: at(now), source });
const cuff = (...args: Parameters<typeof read>) => read(...args).file;
const half = (file: RoadmapFile, metric: string) => file.measurements.find((r) => r.metricType === metric && isActive(r));
const day = (file: RoadmapFile) => HALVES.map((metric) => file.measurements.filter((r) => r.metricType === metric && isActive(r)).map((r) => r.value).join('+') || '-').join('/');
const fix = (file: RoadmapFile, metric: string, newValue: number, time: string) => ok(correctValue(file, { id: half(file, metric)!.id, newValue, now: at(time) }));
const fixBoth = (file: RoadmapFile, [sys, dia]: Pair, time: string) => fix(fix(file, 'diastolic_bp', dia, time), 'systolic_bp', sys, time);
const remove = (file: RoadmapFile, time: string) => ok(removeValues(file, file.measurements.filter(isActive).map((r) => r.id), at(time)));
const both = (a: RoadmapFile, b: RoadmapFile) => { const [x, y] = [mergeFiles(a, b, ctx), mergeFiles(b, a, ctx)]; expect(day(y)).toBe(day(x)); expect(mergeFiles(x, x, ctx).measurements).toEqual(x.measurements); return day(x); };
const crisisCard = (file: RoadmapFile) => computePlan(file, new Date(ctx.now)).results.suggestions.some((s) => s.id === 'bp-crisis');

const HIGH: Pair = [185, 125];
const NORMAL: Pair = [125, 80];

describe('the crisis range', () => {
  it('the pair that stands is the pair the crisis card is for, just below, at and above each limit', () => {
    for (const sys of [178, 179, 180, 181]) for (const dia of [118, 119, 120, 121]) {
      const want = isBpCrisis(sys, dia) ? `${sys}/${dia}` : '125/80';
      const merged = mergeFiles(typed(NORMAL), cuff(empty(), [sys, dia], 'k'), ctx);
      expect([day(merged), crisisCard(merged)]).toEqual([want, isBpCrisis(sys, dia)]);
      expect(day(cuff(typed(NORMAL), [sys, dia], 'k')), 'imported on a phone that holds the typed value').toBe(want);
    }
  });

  it.each([['top number only', [180, 80]], ['bottom number only', [150, 120]], ['both', HIGH]] as Array<[string, Pair]>)('%s: the whole pair stands, at the import and in the merge, written before or after', (_name, pair) => {
    for (const source of ['apple_health', 'fitbit'] as const) for (const time of ['06:00', '19:00']) {
      expect(both(typed(NORMAL), cuff(empty(), pair, 'k', time, time, source)), `${source} at ${time}`).toBe(pair.join('/'));
      expect(day(cuff(typed(NORMAL), pair, 'k', time, '20:00', source))).toBe(pair.join('/'));
    }
  });

  it('a typed value in the range holds against a normal reading', () => {
    expect(both(typed(HIGH), cuff(empty(), NORMAL, 'n'))).toBe('185/125');
    expect(read(typed(HIGH), NORMAL, 'n').skipped.held).toBe(2);
  });

  it('the pair names no row it did not correct, and the typed rows stay in the record', () => {
    const file = cuff(typed(NORMAL), HIGH, 'k');
    expect(file.measurements.map((r) => [r.value, r.status, r.correctsId ?? null])).toEqual([[125, 'entered-in-error', null], [80, 'entered-in-error', null], [185, 'active', null], [125, 'active', null]]);
    expect(pressureHistory(file, []).rows.map((r) => [r.value, r.status, r.correction])).toEqual([['185/125', 'active', false], ['125/80', 'entered-in-error', false]]);
  });
});

describe('a reading the person corrected', () => {
  const phone = cuff(empty(), HIGH, 'k');
  const corrections: Array<[string, RoadmapFile, string]> = [['the top number', fix(phone, 'systolic_bp', 135, '20:00'), '135/125'], ['the bottom number', fix(phone, 'diastolic_bp', 80, '20:00'), '185/80'], ['both numbers', fixBoth(phone, NORMAL, '20:00'), '125/80']];

  it.each(corrections)('%s: the correction stands beside the phone that had not heard, in either order', (_name, corrected, want) => {
    expect(both(corrected, phone)).toBe(want);
    expect(both(corrected, mergeFiles(phone, phone, ctx))).toBe(want);
  });

  it.each(corrections)('%s: the same reading brought by a second phone, before or after the sync, does not return', (_name, corrected, want) => {
    for (const now of ['19:01', '21:00']) expect(both(corrected, cuff(empty(), HIGH, 'k', '19:00', now)), `taken in at ${now}`).toBe(want);
    const again = read(mergeFiles(corrected, empty(), ctx), HIGH, 'k', '19:00', '22:00');
    expect([day(again.file), again.skipped.known]).toEqual([want, 2]);
  });

  it('a second phone\'s copy that held the day gives way once the correction arrives', () => {
    const copies = mergeFiles(phone, cuff(empty(), HIGH, 'k', '19:00', '19:30'), ctx);
    expect(day(copies)).toBe('185/125');
    expect(both(copies, fixBoth(phone, NORMAL, '20:00'))).toBe('125/80');
  });

  it('told by the link alone, where a hand-made file left the reading active', () => {
    const corrected = fixBoth(phone, NORMAL, '20:00');
    const file = { ...corrected, measurements: corrected.measurements.map((r) => ({ ...r, status: 'active' as const })).filter((r) => r.source === 'apple_health' || isActive(half(corrected, r.metricType)!) && r.id === half(corrected, r.metricType)!.id) };
    file.measurements = file.measurements.map((r) => (r.source === 'apple_health' ? r : { ...r, correctsId: phone.measurements.find((o) => o.metricType === r.metricType)!.id }));
    expect(both(file, file)).toBe('125/80');
    expect(both(file, cuff(empty(), HIGH, 'k', '19:00', '21:00'))).toBe('125/80');
  });

  it('another reading in the range on the same day is not that reading', () => {
    expect(both(fixBoth(phone, NORMAL, '20:00'), cuff(empty(), [190, 121], 'other', '21:00'))).toBe('190/121');
    expect(day(cuff(fixBoth(phone, NORMAL, '20:00'), [190, 121], 'other', '21:00'))).toBe('190/121');
  });

  it('an earlier reading in the range that arrives after a later one was corrected still stands, at the import as in the merge', () => {
    const corrected = fix(cuff(empty(), [140, 90], 'later'), 'systolic_bp', 130, '20:00');
    expect(day(cuff(corrected, HIGH, 'k', '18:00', '21:00'))).toBe('185/125');
    expect(both(corrected, cuff(empty(), HIGH, 'k', '18:00', '21:00'))).toBe('185/125');
  });

  it('a correction of the typed value is not a correction of the reading', () => {
    const start = typed([140, 90]);
    for (const corrected of [fix(start, 'systolic_bp', 130, '20:00'), fix(start, 'diastolic_bp', 85, '20:00'), fixBoth(start, NORMAL, '20:00')]) {
      expect(both(corrected, phone)).toBe('185/125');
      expect(both(corrected, cuff(start, HIGH, 'k')), 'the reading took the typed value\'s day first').toBe('185/125');
      expect(day(cuff(corrected, HIGH, 'k', '21:00'))).toBe('185/125');
    }
  });
});

describe('a reading the person removed', () => {
  const phone = cuff(empty(), HIGH, 'k');
  const removed = remove(phone, '20:00');

  it('stays removed: by the merge and a repeated import', () => {
    expect(both(removed, phone)).toBe('-/-');
    expect(read(removed, HIGH, 'k', '19:00', '21:00').skipped.known).toBe(2);
  });

  it('limit: a second phone that took in the reading itself and had not heard brings it back', () => {
    for (const now of ['19:01', '21:00']) expect(both(removed, cuff(empty(), HIGH, 'k', '19:00', now))).toBe('185/125');
  });
});

describe('devices that took in several readings of one day: the day keeps a value in every order', () => {
  const orders = (files: RoadmapFile[]): RoadmapFile[][] => (files.length ? files.flatMap((file) => orders(files.filter((other) => other !== file)).map((rest) => [file, ...rest])) : [[]]);
  const every = (...files: RoadmapFile[]) => new Set(orders(files).map((order) => { const once = order.reduce((a, b) => mergeFiles(a, b, ctx)), again = order.reduce((a, b) => mergeFiles(a, b, ctx), once); expect(again.measurements).toEqual(once.measurements); return day(once); }));
  const NEXT: Pair = [190, 122];

  it('typed on the website, two phones with one reading in common', () => {
    const web = typed(NORMAL, '12:00');
    const first = cuff(cuff(empty(), HIGH, 'one', '08:00', '20:05'), [130, 85], 'two', '20:00', '20:05');
    expect(every(web, first, cuff(mergeFiles(empty(), web, ctx), HIGH, 'one', '08:00', '12:05'))).toEqual(new Set(['185/125']));
  });

  it('three phones, two readings in the range', () => {
    expect(every(cuff(empty(), HIGH, 'one', '08:00', '21:05'), cuff(empty(), NEXT, 'two', '20:00', '21:01'), cuff(cuff(empty(), HIGH, 'one', '08:00', '21:10'), NEXT, 'two', '20:00', '21:10'))).toEqual(new Set(['190/122']));
  });

  it('the later reading corrected on one phone, both held by the other: the one nobody corrected stands', () => {
    const corrected = cuff(fix(cuff(empty(), NEXT, 'two', '20:00', '21:01'), 'systolic_bp', 130, '21:02'), HIGH, 'one', '08:00', '21:05');
    expect(every(corrected, cuff(cuff(empty(), HIGH, 'one', '08:00', '21:10'), NEXT, 'two', '20:00', '21:10'))).toEqual(new Set(['185/125']));
  });
});

describe('what the exception does not reach', () => {
  const row = (metricType: string, value: number, source: string, createdAt: string, id = `${metricType}-${source}`): Row => createMeasurement({ id, metricType, value, source: source as never, createdAt, recordedAt: at('19:00') });

  it('a number without its partner is no pair: the typed value stands', () => {
    for (const lone of [row('systolic_bp', 190, 'apple_health', at('19:00')), row('diastolic_bp', 125, 'apple_health', at('19:00'))]) {
      expect(both({ ...empty(), measurements: [lone] }, typed([140, 90]))).toBe('140/90');
    }
    const result = importDeviceSamples(typed(NORMAL), [{ externalId: 'x', metricType: 'systolic_bp', value: 190, measuredAt: at('19:00') }], { now: at('19:05'), source: 'apple_health' });
    expect([day(result.file), result.skipped.invalid]).toEqual(['125/80', 1]);
  });

  it('numbers of two imports are no pair', () => {
    const file = { ...empty(), measurements: [row('systolic_bp', 190, 'apple_health', at('19:00')), row('diastolic_bp', 85, 'apple_health', at('19:30'))] };
    expect(both(file, typed([140, 90]))).toBe('140/90');
  });

  it('weight and waist: the typed value stands, however large the reading', () => {
    for (const [metric, small, large] of [['weight', 82, 185], ['waist', 90, 190]] as const) {
      const person = ok(appendMeasurement(empty(), { metricType: metric, value: small, recordedAt: DAY, latestDay: DAY, now: at('07:00') }));
      const store = importDeviceSamples(empty(), [{ externalId: metric, metricType: metric, value: large, measuredAt: at('19:00') }], { now: at('19:05'), source: 'apple_health' }).file;
      expect(mergeFiles(person, store, ctx).measurements.filter(isActive).map((r) => r.value)).toEqual([small]);
    }
  });

  it('a later reading of the same store takes the day from it', () => {
    expect(day(cuff(cuff(empty(), HIGH, 'k', '08:00'), [128, 82], 'later', '19:00'))).toBe('128/82');
  });
});

// Brad, 2026-12-31: a later normal recheck takes the day.
describe('one phone: 147/70 typed, 189/100 imported, then a recheck of 135/78', () => {
  const morning = typed([147, 70], '08:00');
  const sample = (pair: Pair, id: string, time: string) => HALVES.map((metricType, i) => ({ externalId: `${metricType}-${id}`, metricType, value: pair[i], measuredAt: at(time), pairId: id }));
  const [high, recheck] = [sample([189, 100], 'high', '12:00'), sample([135, 78], 'recheck', '13:00')];
  const take = (file: RoadmapFile, samples: typeof high, now: string) => importDeviceSamples(file, samples, { now: at(now), source: 'apple_health' }).file;

  it('one import after the other: the recheck shows and the crisis card goes', () => {
    const first = take(morning, high, '12:05');
    const second = take(first, recheck, '13:05');
    expect([day(first), crisisCard(first), day(second), crisisCard(second)]).toEqual(['189/100', true, '135/78', false]);
    expect(both(second, first)).toBe('135/78');
  });

  it.each([['oldest first', [...high, ...recheck]], ['newest first', [...recheck, ...high]]])('both in one import, %s: the recheck shows', (_name, samples) => {
    const file = take(morning, samples, '13:05');
    expect([day(file), crisisCard(file)]).toEqual(['135/78', false]);
    expect(both(file, morning)).toBe('135/78');
  });
});

it('every writer reads a day with two active pairs as the merge keeps it', () => {
  const rows = [...typed(NORMAL).measurements, ...cuff(empty(), HIGH, 'k').measurements];
  for (const measurements of [rows, [...rows].reverse()]) {
    const file = { ...empty(), measurements };
    const kept = HALVES.map((metric) => half(mergeFiles(file, file, ctx), metric)!.id);
    expect(kept).toEqual(rows.slice(2).map((r) => r.id));
    expect(HALVES.map((metric) => findActiveInSlot(file, 'measurement', metric, DAY)?.id)).toEqual(kept);
    expect(HALVES.map((metric) => slotIndex(file).get(slotKey('measurement', metric, DAY))?.id)).toEqual(kept);
    expect(pressureHistory(file, []).rows.find((r) => r.status === 'active')?.value).toBe('185/125');
    expect(ok(correctValue(file, { id: kept[0], newValue: 150, now: at('21:00') })).measurements.at(-1)).toMatchObject({ metricType: 'diastolic_bp', value: 125, correctsId: kept[1] });
    expect(read(file, [126, 81], 'n', '18:00').skipped.earlier).toBe(2);
  }
});

/** Every story of up to three acts on two devices, told with few numbers so that they repeat, in both sync orders. */
describe('small stories of one day', () => {
  interface Reading { imported: boolean; pair: Pair; done: boolean; over: boolean; corrected?: boolean }
  interface Story { files: RoadmapFile[]; made: Reading[]; of: Map<string, number>; told: string[] }
  const PAIRS: Pair[] = [NORMAL, [179, 119], [180, 80], [150, 120]];
  const ACTS = [...PAIRS.map((pair) => ['type', pair] as const), ...PAIRS.map((pair) => ['import', pair] as const), ...(['same', 'normal', 'top', 'remove'] as const).map((act) => [act, NORMAL] as const)];

  function act({ files, made, of, told }: Story, [name, pair]: (typeof ACTS)[number], device: number): Story | null {
    const file = files[device], [sys, dia] = HALVES.map((metric) => half(file, metric)), hour = 8 + told.length * 2, time = `${String(hour).padStart(2, '0')}:00`;
    const next = made.map((r) => ({ ...r })), owner = new Map(of);
    const done = (after: RoadmapFile, reading: number): Story => {
      for (const r of after.measurements) if (!owner.has(r.id)) owner.set(r.id, reading);
      return { files: files.map((f, i) => (i === device ? after : f)), made: next, of: owner, told: [...told, `${'AB'[device]} ${name} ${pair.join('/')}`] };
    };
    if (name === 'type') return sys ? null : done(typed(pair, time, file), next.push({ imported: false, pair, done: false, over: false }) - 1);
    if (name === 'import' || name === 'same') {
      const reading = name === 'import' ? next.push({ imported: true, pair, done: false, over: false }) - 1 : next.reduce((last, r, i) => (r.imported && !file.measurements.some((m) => m.externalId === `systolic_bp-${i}`) ? i : last), -1);
      if (reading < 0) return null;
      const held = sys?.source === 'apple_health' ? owner.get(sys.id)! : -1;
      if (held >= 0) next[Math.min(held, reading)].over = true; // a store's later reading takes the day from its earlier one
      return done(cuff(file, next[reading].pair, `${reading}`, `0${1 + reading}:00`, time), reading);
    }
    if (!sys || !dia) return null;
    for (const r of [sys, dia]) Object.assign(next[owner.get(r.id)!], { done: true, corrected: name !== 'remove' });
    if (name === 'remove') return done(remove(file, time), -1);
    const to: Pair = name === 'normal' ? NORMAL : [sys.value >= 179 ? 125 : 180, dia.value];
    if (to[0] === sys.value && to[1] === dia.value) return null;
    return done(to[1] === dia.value ? fix(file, 'systolic_bp', to[0], time) : fixBoth(file, to, time), next.push({ imported: false, pair: to, done: false, over: false }) - 1);
  }

  it('a reading in the range stands, a corrected one does not return, no day is emptied, no mixed pair, one result in both orders', () => {
    let stories = 0, stood = 0;
    const go = (story: Story, left: number) => {
      if (story.told.length) {
        stories++;
        const [ab, ba] = [mergeFiles(story.files[1], story.files[0], ctx), mergeFiles(story.files[0], story.files[1], ctx)], told = story.told.join('; ');
        expect(ba.measurements, told).toEqual(ab.measurements);
        const shown = HALVES.map((metric) => half(ab, metric)), readings = shown.map((r) => (r ? story.made[story.of.get(r.id)!] : undefined));
        expect(readings[0], `${told}: numbers of two readings`).toBe(readings[1]);
        const reading = readings[0], high = story.made.filter((r) => r.imported && isBpCrisis(...r.pair) && !r.done && !r.over);
        if (high.length) { stood++; expect(high, `${told}: a reading in the range does not stand`).toContain(reading); }
        else if (story.made.some((r) => !r.imported && !r.done) && !story.made.some((r) => r.imported && isBpCrisis(...r.pair))) expect(reading?.imported, `${told}: a typed value is lost`).toBe(false);
        if (reading?.imported && isBpCrisis(...reading.pair)) expect(!!reading.corrected, `${told}: corrected, and back`).toBe(false);
        if (!story.told.some((one) => one.includes('remove'))) expect(reading, `${told}: an empty day`).toBeTruthy();
      }
      if (left) for (const one of ACTS) for (const device of story.told.length ? [0, 1] : [0]) { const next = act(story, one, device); if (next) go(next, left - 1); }
    };
    go({ files: [empty(), empty()], made: [], of: new Map(), told: [] }, 3);
    expect(stories).toBeGreaterThan(1_500);
    expect(stood).toBeGreaterThan(500);
  });
});
