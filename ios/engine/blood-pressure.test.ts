// US-25 AC17: blood pressure as one reading on the phone, and height in feet
// and inches. Both through health-core's own writes and conversions.
import { describe, expect, it } from 'vitest';
import { applyEdit, myData, newRecord } from './my-data';
import { metricHistory } from './my-data-forms';
import { createMeasurement, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { PRESSURE_NEEDS_BOTH } from '../../packages/health-core/src/pressure-halves';

const NOW = '2026-10-21T08:00:00.000Z';
const LATER = '2026-10-21T09:00:00.000Z';

function edited(file: RoadmapFile, now: string, ...edits: Parameters<typeof applyEdit>[1][]): RoadmapFile {
  return edits.reduce((current, edit) => {
    const outcome = applyEdit(current, edit, now);
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.file;
  }, file);
}

const nz = () => newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
const us = () => newRecord(NOW, 'phone', 'en-US', 'America/New_York');
/** A moment `ms` milliseconds after `at`, as the web stamps each half with its own `new Date()`. */
const plus = (at: string, ms: number) => new Date(Date.parse(at) + ms).toISOString();
/** The ids of the day's active halves: what the screen showed the user. */
const seen = (file: RoadmapFile, day = '2026-10-20') => file.measurements
  .filter((row) => row.status === 'active' && row.recordedAt.slice(0, 10) === day && row.metricType.endsWith('_bp'))
  .map((row) => row.id);
/** A pair as the web writes it: each half its own row, 1 ms apart. */
const webPair = (systolic: number, diastolic: number) => halfAlone(halfAlone(nz(), 'systolic_bp', systolic), 'diastolic_bp', diastolic, plus(NOW, 1));
/** A half as a writer saved it alone before US-02 AC16: the add door refuses one now, so it is placed as a row. */
function halfAlone(file: RoadmapFile, metricType: string, value: number, at = NOW): RoadmapFile {
  return { ...file, measurements: [...file.measurements, createMeasurement({ id: crypto.randomUUID(), metricType, value, recordedAt: '2026-10-20', createdAt: at })] };
}
const history = (file: RoadmapFile) => metricHistory(file, 'blood_pressure', LATER).rows.map((row) => [row.day, row.value, row.status]);

describe('blood pressure, one reading (US-25 AC17)', () => {
  it('a half printed as a limit carries its printed words, for the chart\'s hollow point (US-12 AC20a, #922)', () => {
    const file = edited(nz(), NOW,
      { kind: 'bloodPressure', systolic: 125, diastolic: 78, day: '2026-10-02' },
      { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    file.measurements.find((row) => row.metricType === 'systolic_bp' && row.recordedAt.startsWith('2026-10-02'))!.comparator = '<';
    const [exact, limited] = metricHistory(file, 'blood_pressure', LATER).rows;
    expect(limited).toMatchObject({ value: '< 125/78', systolic: '125', diastolic: '78', systolicLimit: '< 125' });
    expect(limited).not.toHaveProperty('diastolicLimit');
    expect(exact).not.toHaveProperty('systolicLimit');
    expect(exact).not.toHaveProperty('diastolicLimit');
  });

  // US-03 AC14: the phone's correction sends a half left as shown at its stored value, so a
  // 128.4 printed "128" is never rewritten as 128.
  it('each row carries its halves\' stored values beside their printed ones (US-03 AC14)', () => {
    const file = webPair(128.4, 82);
    const [row] = metricHistory(file, 'blood_pressure', LATER).rows;
    expect(row).toMatchObject({ systolic: '128', diastolic: '82', systolicValue: 128.4, diastolicValue: 82 });
    const half = metricHistory(halfAlone(nz(), 'systolic_bp', 130), 'blood_pressure', LATER).rows[0];
    expect(half).toMatchObject({ systolicValue: 130 });
    expect(half).not.toHaveProperty('diastolicValue');
  });

  it('My data shows one row, the newest day\'s pair', () => {
    const file = edited(nz(), NOW,
      { kind: 'bloodPressure', systolic: 130, diastolic: 85, day: '2026-09-01' },
      { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    const vitals = myData(file).vitals;
    expect(vitals.map((row) => row.metric)).toEqual(['weight', 'waist', 'blood_pressure']);
    expect(vitals[2]).toMatchObject({ label: 'Blood pressure', unit: 'mmHg', latest: { value: '120/80', day: '2026-10-20' } });
  });

  it('writes both halves on the same day, as the web pairs them', () => {
    const file = edited(nz(), NOW, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    expect(file.measurements).toEqual([
      expect.objectContaining({ metricType: 'systolic_bp', value: 120, recordedAt: '2026-10-20', status: 'active' }),
      expect.objectContaining({ metricType: 'diastolic_bp', value: 80, recordedAt: '2026-10-20', status: 'active' }),
    ]);
  });

  it('writes neither half when one is refused', () => {
    const file = nz();
    expect(applyEdit(file, { kind: 'bloodPressure', systolic: 120, diastolic: 300, day: '2026-10-20' }, NOW)).toMatchObject({ ok: false, reason: 'out-of-range' });
    expect(applyEdit(file, { kind: 'bloodPressure', systolic: 400, diastolic: 80, day: '2026-10-20' }, NOW)).toMatchObject({ ok: false, reason: 'out-of-range' });
    expect(applyEdit(file, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2099-01-01' }, NOW)).toMatchObject({ ok: false, reason: 'future-date' });
    expect(applyEdit(file, { kind: 'bloodPressure', systolic: 120, day: '2026-10-20' } as never, NOW)).toMatchObject({ ok: false, reason: 'invalid-value' });
    expect(file.measurements).toEqual([]);
  });

  it('asks before replacing a day that holds either half, and writes nothing until asked', () => {
    // A day holding only a diastolic (another writer): the free systolic is not written alone.
    const half = halfAlone(nz(), 'diastolic_bp', 80);
    const outcome = applyEdit(half, { kind: 'bloodPressure', systolic: 120, diastolic: 82, day: '2026-10-20' }, LATER);
    expect(outcome).toMatchObject({ ok: false, reason: 'slot-occupied', existingId: half.measurements[0].id });
  });

  it('replacing corrects only the half that changed, so merge never re-asserts the other (review, 2026-10-22)', () => {
    const file = edited(nz(), NOW, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    const [sys, dia] = file.measurements;
    const fixed = edited(file, LATER, { kind: 'bloodPressure', systolic: 130, diastolic: 80, day: '2026-10-20', replace: true, seenIds: seen(file) });
    expect(fixed.measurements).toHaveLength(3);
    expect(fixed.measurements[0]).toMatchObject({ id: sys.id, status: 'entered-in-error', value: 120 });
    expect(fixed.measurements[1]).toEqual(dia);
    expect(fixed.measurements[2]).toMatchObject({ metricType: 'systolic_bp', value: 130, correctsId: sys.id, status: 'active', recordedAt: '2026-10-20' });
    // The struck pair is rebuilt from the chain: the diastolic active before the revision.
    expect(history(fixed)).toEqual([['2026-10-20', '130/80', 'active'], ['2026-10-20', '120/80', 'entered-in-error']]);
    // The exact same pair again writes nothing.
    expect(applyEdit(fixed, { kind: 'bloodPressure', systolic: 130, diastolic: 80, day: '2026-10-20', replace: true, seenIds: seen(fixed) }, LATER)).toEqual({ ok: true, file: fixed });
  });

  it('replacing a day that holds one half corrects it and adds the other', () => {
    const half = halfAlone(nz(), 'diastolic_bp', 80);
    const fixed = edited(half, LATER, { kind: 'bloodPressure', systolic: 120, diastolic: 82, day: '2026-10-20', replace: true, seenIds: seen(half) });
    expect(fixed.measurements.map((row) => [row.metricType, row.value, row.status, row.correctsId ?? null])).toEqual([
      ['diastolic_bp', 80, 'entered-in-error', null],
      ['systolic_bp', 120, 'active', null],
      ['diastolic_bp', 82, 'active', half.measurements[0].id],
    ]);
  });

  it('refuses a replacement when the day\'s rows changed under the user (Codex R1, adversary R3)', () => {
    const file = edited(nz(), NOW, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    const shown = seen(file);
    // Another device corrects the diastolic before Save.
    const dia = file.measurements[1];
    const moved = edited(file, LATER, { kind: 'correct', id: dia.id, value: 78 });
    const outcome = applyEdit(moved, { kind: 'bloodPressure', systolic: 130, diastolic: 80, day: '2026-10-20', replace: true, seenIds: shown }, LATER);
    expect(outcome).toMatchObject({ ok: false, reason: 'record-changed', message: expect.stringMatching(/^Your record changed while this was open/) });
    // A replacement must say what it saw.
    expect(applyEdit(file, { kind: 'bloodPressure', systolic: 130, diastolic: 80, day: '2026-10-20', replace: true }, LATER)).toMatchObject({ ok: false, reason: 'record-changed' });
  });

  it('a replacement with one half out of range corrects neither', () => {
    const file = edited(nz(), NOW, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    expect(applyEdit(file, { kind: 'bloodPressure', systolic: 125, diastolic: 20, day: '2026-10-20', replace: true, seenIds: seen(file) }, LATER)).toMatchObject({ ok: false });
  });

  it('history lists each day\'s pair newest first, a replaced pair struck, the plan\'s current marked', () => {
    let file = edited(nz(), NOW,
      { kind: 'bloodPressure', systolic: 130, diastolic: 85, day: '2026-09-01' },
      { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    file = edited(file, LATER, { kind: 'bloodPressure', systolic: 118, diastolic: 78, day: '2026-10-20', replace: true, seenIds: seen(file) });
    const history = metricHistory(file, 'blood_pressure', LATER);
    expect(history).toMatchObject({ metric: 'blood_pressure', label: 'Blood pressure', unit: 'mmHg', excluded: false });
    expect(history.rows.map((row) => [row.day, row.value, row.status, row.current, row.correction])).toEqual([
      ['2026-10-20', '118/78', 'active', true, true],
      ['2026-10-20', '120/80', 'entered-in-error', false, false],
      ['2026-09-01', '130/85', 'active', false, false],
    ]);
    expect(history.rows[0]).toMatchObject({ systolic: '118', diastolic: '78' });
  });

  it('pairs web-style halves written 1 ms apart, then a phone replace, as one struck pair', () => {
    const web = webPair(120, 80);
    const fixed = edited(web, LATER, { kind: 'bloodPressure', systolic: 130, diastolic: 80, day: '2026-10-20', replace: true, seenIds: seen(web) });
    expect(history(fixed)).toEqual([['2026-10-20', '130/80', 'active'], ['2026-10-20', '120/80', 'entered-in-error']]);
  });

  it('a web-style correction of both halves 1 ms apart is one revision, one struck pair', () => {
    const file = webPair(120, 80);
    const [sys, dia] = file.measurements;
    const fixed = edited(edited(file, LATER, { kind: 'correct', id: sys.id, value: 125 }), plus(LATER, 1), { kind: 'correct', id: dia.id, value: 82 });
    expect(history(fixed)).toEqual([['2026-10-20', '125/82', 'active'], ['2026-10-20', '120/80', 'entered-in-error']]);
  });

  it('two revisions a day apart are two struck pairs, newest first', () => {
    const file = webPair(120, 80);
    const once = edited(file, LATER, { kind: 'bloodPressure', systolic: 125, diastolic: 80, day: '2026-10-20', replace: true, seenIds: seen(file) });
    const twice = edited(once, plus(LATER, 86_400_000), { kind: 'bloodPressure', systolic: 125, diastolic: 75, day: '2026-10-20', replace: true, seenIds: seen(once) });
    expect(history(twice)).toEqual([
      ['2026-10-20', '125/75', 'active'],
      ['2026-10-20', '125/80', 'entered-in-error'],
      ['2026-10-20', '120/80', 'entered-in-error'],
    ]);
  });

  it('a correction stamped the same instant as its original still strikes the original (found by MyDataLayoutTests: "–/–")', () => {
    const file = edited(nz(), NOW, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    const fixed = edited(file, NOW, { kind: 'bloodPressure', systolic: 125, diastolic: 80, day: '2026-10-20', replace: true, seenIds: seen(file) });
    expect(history(fixed)).toEqual([['2026-10-20', '125/80', 'active'], ['2026-10-20', '120/80', 'entered-in-error']]);
  });

  it('lists rows merge set aside (entered in error, no correction naming them) as struck, paired within 5 s, in time order (AC9)', () => {
    const file = edited(nz(), NOW, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    const fixed = edited(file, plus(NOW, 3_600_000), { kind: 'correct', id: file.measurements[0].id, value: 125 });
    // Slot losers from a merge: a pair 1 ms apart half an hour in, and a lone diastolic two hours in.
    const orphan = (metricType: string, value: number, at: string, id: string) =>
      ({ ...file.measurements[0], id, metricType, value, createdAt: at, status: 'entered-in-error' as const });
    const merged: RoadmapFile = {
      ...fixed,
      measurements: [...fixed.measurements,
        orphan('systolic_bp', 130, plus(NOW, 1_800_000), 'o-sys'),
        orphan('diastolic_bp', 85, plus(NOW, 1_800_001), 'o-dia'),
        orphan('diastolic_bp', 90, plus(NOW, 7_200_000), 'o-lone')],
    };
    // Replayed in time order. A set-aside write shows over the pair as it stood, and never
    // changes the pair the later writes build on, so the active 125/80 is never 125/90.
    expect(history(merged)).toEqual([
      ['2026-10-20', '125/80', 'active'],
      ['2026-10-20', '125/90', 'entered-in-error'],
      ['2026-10-20', '130/85', 'entered-in-error'],
      ['2026-10-20', '120/80', 'entered-in-error'],
    ]);
  });

  it('a correction that lost a merge shows once, as a whole pair (re-check R3)', () => {
    const file = edited(nz(), NOW, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    const sys = file.measurements[0];
    // Two devices corrected the systolic; merge kept 128 and set 125 aside.
    const lost = { ...sys, id: 'b', value: 125, createdAt: LATER, correctsId: sys.id, status: 'entered-in-error' as const };
    const won = { ...sys, id: 'a', value: 128, createdAt: plus(LATER, 10_000), correctsId: sys.id, status: 'active' as const };
    const merged: RoadmapFile = { ...file, measurements: [{ ...sys, status: 'entered-in-error' }, file.measurements[1], lost, won] };
    expect(history(merged)).toEqual([
      ['2026-10-20', '128/80', 'active'],
      ['2026-10-20', '125/80', 'entered-in-error'],
      ['2026-10-20', '120/80', 'entered-in-error'],
    ]);
  });

  it('a one-half day shows the half alone before the pair (re-check R1)', () => {
    const half = halfAlone(nz(), 'diastolic_bp', 80);
    const fixed = edited(half, LATER, { kind: 'bloodPressure', systolic: 120, diastolic: 82, day: '2026-10-20', replace: true, seenIds: seen(half) });
    expect(history(fixed)).toEqual([['2026-10-20', '120/82', 'active'], ['2026-10-20', '–/80', 'entered-in-error']]);
  });

  it('rapid edits a second apart keep every value (re-check R2)', () => {
    let file = edited(nz(), NOW, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    file = edited(file, plus(NOW, 1_000), { kind: 'bloodPressure', systolic: 125, diastolic: 80, day: '2026-10-20', replace: true, seenIds: seen(file) });
    file = edited(file, plus(NOW, 2_000), { kind: 'bloodPressure', systolic: 128, diastolic: 80, day: '2026-10-20', replace: true, seenIds: seen(file) });
    expect(history(file)).toEqual([
      ['2026-10-20', '128/80', 'active'],
      ['2026-10-20', '125/80', 'entered-in-error'],
      ['2026-10-20', '120/80', 'entered-in-error'],
    ]);
  });

  it('an Apple Health day with three readings in one batch keeps all three (re-check R2)', () => {
    const reading = (n: number, time: string, systolic: number, diastolic: number) => [
      { externalId: `s${n}`, metricType: 'systolic_bp', value: systolic, measuredAt: `2026-10-21T${time}:00+13:00`, pairId: `p${n}` },
      { externalId: `d${n}`, metricType: 'diastolic_bp', value: diastolic, measuredAt: `2026-10-21T${time}:00+13:00`, pairId: `p${n}` },
    ];
    const file = edited(nz(), NOW, { kind: 'appleHealth', samples: [...reading(1, '08:00', 120, 80), ...reading(2, '12:00', 125, 82), ...reading(3, '18:00', 130, 84)] });
    const rows = metricHistory(file, 'blood_pressure', LATER).rows;
    expect(rows.map((row) => [row.value, row.status])).toEqual([
      ['130/84', 'active'], ['125/82', 'entered-in-error'], ['120/80', 'entered-in-error'],
    ]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  });

  it('every history row has its own id, and pairIds are the measurement ids (Codex re-check R1)', () => {
    const both = edited(nz(), NOW, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    const bothFixed = edited(both, LATER, { kind: 'bloodPressure', systolic: 125, diastolic: 82, day: '2026-10-20', replace: true, seenIds: seen(both) });
    const half = edited(both, LATER, { kind: 'bloodPressure', systolic: 125, diastolic: 80, day: '2026-10-20', replace: true, seenIds: seen(both) });
    for (const file of [bothFixed, half]) {
      const rows = metricHistory(file, 'blood_pressure', LATER).rows;
      expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
      expect([...rows[0].pairIds!].sort()).toEqual([...seen(file)].sort());
    }
  });

  it('a half that never had a partner shows a dash, struck or not', () => {
    const lone = halfAlone(nz(), 'systolic_bp', 120);
    const fixed = edited(lone, LATER, { kind: 'correct', id: lone.measurements[0].id, value: 125 });
    expect(history(fixed)).toEqual([['2026-10-20', '125/–', 'active'], ['2026-10-20', '120/–', 'entered-in-error']]);
  });

  it('a day missing a half is no reading on the row (US-07 AC30); the value page shows a dash for it', () => {
    const file = halfAlone(nz(), 'systolic_bp', 120);
    expect(myData(file).vitals[2].latest).toBeNull();
    expect(metricHistory(file, 'blood_pressure', NOW).rows[0]).toMatchObject({ value: '120/–', systolic: '120', diastolic: null });
  });
});

describe('height in feet and inches (US-25 AC17)', () => {
  it('shows a US height as feet and inches by the web\'s rule, 11.5 in rounding up to the next foot', () => {
    const file = edited(us(), NOW, { kind: 'profile', heightFeet: 5, heightInches: 10 });
    expect(file.profile.heightCm).toBeCloseTo(177.8, 5);
    expect(myData(file).profile.feetInches).toEqual({ feet: 5, inches: 10 });
    const tall = { ...file, profile: { ...file.profile, heightCm: 71.5 * 2.54 } };
    expect(myData(tall).profile.feetInches).toEqual({ feet: 6, inches: 0 });
  });

  it('shows no feet and inches in metric, or with no height', () => {
    expect(myData(us()).profile.feetInches).toBeNull();
    const metric = edited(nz(), NOW, { kind: 'profile', height: 178 });
    expect(myData(metric).profile.feetInches).toBeNull();
  });

  it('Save without a change writes nothing, so 178 cm is never rounded to 177.8 (adversary R4)', () => {
    const file = edited(us(), NOW, { kind: 'profile', height: 178 / 2.54 });
    expect(myData(file).profile.feetInches).toEqual({ feet: 5, inches: 10 });
    expect(applyEdit(file, { kind: 'profile', heightFeet: 5, heightInches: 10 }, LATER)).toEqual({ ok: true, file });
    // A real change still writes.
    const changed = applyEdit(file, { kind: 'profile', heightFeet: 5, heightInches: 11 }, LATER);
    expect(changed.ok && changed.file.profile.heightCm).toBeCloseTo(180.34, 5);
  });

  it('feet and inches mean the same height in either unit system', () => {
    const file = edited(nz(), NOW, { kind: 'profile', heightFeet: 6, heightInches: 0 });
    expect(file.profile.heightCm).toBeCloseTo(182.88, 5);
  });

  it('refuses inches that are not a whole number from 0 to 11, and a height outside the web\'s range', () => {
    const file = us();
    for (const [heightFeet, heightInches] of [[5, 12], [5, -1], [5, 2.5], [5.5, 0]]) {
      expect(applyEdit(file, { kind: 'profile', heightFeet, heightInches }, NOW), `${heightFeet} ft ${heightInches} in`).toMatchObject({ ok: false, reason: 'invalid-value' });
    }
    expect(applyEdit(file, { kind: 'profile', heightFeet: 1, heightInches: 0 }, NOW)).toMatchObject({ ok: false, message: expect.stringMatching(/50 cm/) });
    expect(applyEdit(file, { kind: 'profile', heightFeet: 9, heightInches: 0 }, NOW)).toMatchObject({ ok: false, message: expect.stringMatching(/250 cm/) });
  });
});

describe('blood pressure history at scale', () => {
  // Ten years of daily readings took 17 s on an iPhone 15 Pro Max when each day
  // re-scanned the record; it now takes one pass. Node's JIT ran the old code in 0.9 s.
  // The test times growth, not speed (an absolute budget fails on a loaded
  // machine, docs/gotchas.md): 4x the days must take under 10x the time (one
  // pass about 4x, a re-scan per day about 16x), each size the fastest of three runs.
  it('ten years of daily pairs build in one pass', () => {
    const SIZES = [912, 3650, 14_600]; // days: two and a half, ten and forty years
    const GROWTH_LIMIT = 10; // per 4x step: one pass ~4, a re-scan per day ~16
    const FLOOR_MS = 1; // below this a timer reading is noise, not a cost
    const HANG_MS = 10_000; // last-resort backstop, whatever the machine
    const daily = (days: number) => {
      const file = nz();
      for (let back = 1; back <= days; back++) {
        const day = new Date(Date.parse(NOW) - back * 864e5).toISOString().slice(0, 10);
        for (const [metricType, value] of [['systolic_bp', 120], ['diastolic_bp', 80]] as const) {
          file.measurements.push({ id: `${metricType}-${day}`, metricType, value, recordedAt: day, createdAt: `${day}T08:00:00Z`,
            source: 'manual', status: 'active', correctsId: null, externalId: null });
        }
      }
      return file;
    };
    const fastest = (file: RoadmapFile) => {
      let best = Infinity;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const start = performance.now();
        metricHistory(file, 'blood_pressure', LATER);
        best = Math.min(best, performance.now() - start);
      }
      return best;
    };
    let previous = fastest(daily(SIZES[0]));
    for (const [step, days] of SIZES.slice(1).entries()) {
      const took = fastest(daily(days));
      expect(took, `${days} days`).toBeLessThan(HANG_MS);
      expect(took / Math.max(previous, FLOOR_MS), `growth from ${SIZES[step]} to ${days} days`).toBeLessThan(GROWTH_LIMIT);
      previous = took;
    }
    const rows = metricHistory(daily(3650), 'blood_pressure', LATER).rows;
    expect(rows).toHaveLength(3650);
    expect(rows[0]).toMatchObject({ value: '120/80', status: 'active' });
  }, 60_000);
});

// US-02 AC8: the top number above the bottom, on every save of the pair.
describe('blood pressure the right way up (US-02 AC8)', () => {
  const ORDER = 'The top number (systolic) must be higher than the bottom number (diastolic).';
  const values = (file: RoadmapFile) => file.measurements.filter((row) => row.status === 'active').map((row) => [row.metricType, row.value]).sort().reverse();

  it('refuses 80/120 and 80/80, writing neither half', () => {
    const file = nz();
    expect(applyEdit(file, { kind: 'bloodPressure', systolic: 80, diastolic: 120, day: '2026-10-20' }, NOW)).toEqual({ ok: false, reason: 'out-of-range', message: ORDER });
    expect(applyEdit(file, { kind: 'bloodPressure', systolic: 80, diastolic: 80, day: '2026-10-20' }, NOW)).toEqual({ ok: false, reason: 'out-of-range', message: ORDER });
    expect(file.measurements).toEqual([]);
  });

  it('a replace lowering both numbers saves, though either half alone would pass through an inverted pair', () => {
    const file = edited(nz(), NOW, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    const lower = edited(file, LATER, { kind: 'bloodPressure', systolic: 70, diastolic: 60, day: '2026-10-20', replace: true, seenIds: seen(file) });
    expect(values(lower)).toEqual([['systolic_bp', 70], ['diastolic_bp', 60]]);
    const higher = edited(lower, plus(LATER, 60_000), { kind: 'bloodPressure', systolic: 200, diastolic: 130, day: '2026-10-20', replace: true, seenIds: seen(lower) });
    expect(values(higher)).toEqual([['systolic_bp', 200], ['diastolic_bp', 130]]);
  });

  it('a swapped pair saved before this rule is fixed by replacing it', () => {
    const swapped = webPair(120, 80);
    for (const row of swapped.measurements) row.value = row.metricType === 'systolic_bp' ? 80 : 120;
    const fixed = edited(swapped, LATER, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20', replace: true, seenIds: seen(swapped) });
    expect(values(fixed)).toEqual([['systolic_bp', 120], ['diastolic_bp', 80]]);
  });

  it('one half typed on the web against the other half held is refused too', () => {
    const sys = halfAlone(nz(), 'systolic_bp', 80);
    expect(applyEdit(sys, { kind: 'add', metric: 'diastolic_bp', value: 120, day: '2026-10-20' }, LATER)).toMatchObject({ ok: false, reason: 'out-of-range', message: expect.stringContaining(`${ORDER} To change both numbers`) });
  });
});

// US-02 AC16: the add door takes no blood pressure half alone; it completes a day holding the other.
// US-07 AC30, the writers' half: a day holding two active pairs (a file not yet merged) is the pair merge
// keeps (later createdAt, then the larger id), on the page and in the sheet's replace, never by file order
// or time of day.
describe('US-07 AC30: a duplicate day, page and replace agree with the plan', () => {
  const at = (id: string, metricType: string, value: number, time: string, createdAt: string) =>
    createMeasurement({ id, metricType, value, recordedAt: `2026-10-02T${time}`, createdAt });
  const withRows = (...rows: ReturnType<typeof at>[]): RoadmapFile => ({ ...nz(), measurements: rows });
  const replaced = (file: RoadmapFile) => {
    const [now] = metricHistory(file, 'blood_pressure', LATER).rows;
    const out = edited(file, LATER, { kind: 'bloodPressure', systolic: 140, diastolic: 90, day: '2026-10-02', replace: true, seenIds: now.pairIds });
    return { pairIds: [...now.pairIds!].sort(), corrected: out.measurements.filter((m) => m.correctsId).map((m) => m.correctsId).sort() };
  };

  it('118/76 first in the file, 150/95 written later: the replace corrects 150/95', () => {
    const file = withRows(at('a-sys', 'systolic_bp', 118, '07:00:00Z', '2026-10-02T07:00:00Z'), at('a-dia', 'diastolic_bp', 76, '07:00:00Z', '2026-10-02T07:00:00Z'),
      at('b-sys', 'systolic_bp', 150, '19:00:00Z', '2026-10-21T08:00:00Z'), at('b-dia', 'diastolic_bp', 95, '19:00:00Z', '2026-10-21T08:00:00Z'));
    expect(replaced(file)).toEqual({ pairIds: ['b-dia', 'b-sys'], corrected: ['b-dia', 'b-sys'] });
  });

  it('a later write beats a later time of day, in either file order', () => {
    const p = [at('p-sys', 'systolic_bp', 150, '20:00:00Z', '2026-10-02T20:00:00Z'), at('p-dia', 'diastolic_bp', 95, '20:00:00Z', '2026-10-02T20:00:00Z')];
    const q = [at('q-sys', 'systolic_bp', 130, '07:00:00Z', '2026-10-05T08:00:00Z'), at('q-dia', 'diastolic_bp', 85, '07:00:00Z', '2026-10-05T08:00:00Z')];
    for (const rows of [[...p, ...q], [...q, ...p]]) expect(replaced(withRows(...rows))).toEqual({ pairIds: ['q-dia', 'q-sys'], corrected: ['q-dia', 'q-sys'] });
  });
});

describe('US-02 AC16: the add door and half a blood pressure', () => {
  it('refuses a half on a day holding neither, and writes nothing', () => {
    expect(applyEdit(nz(), { kind: 'add', metric: 'systolic_bp', value: 120, day: '2026-10-20' }, NOW)).toMatchObject({ ok: false, reason: 'invalid-value', message: PRESSURE_NEEDS_BOTH });
  });

  it('completes a day holding the other half', () => {
    const file = edited(halfAlone(nz(), 'systolic_bp', 120), LATER, { kind: 'add', metric: 'diastolic_bp', value: 80, day: '2026-10-20' });
    expect(file.measurements.filter((row) => row.status === 'active').map((row) => [row.metricType, row.value])).toEqual([['systolic_bp', 120], ['diastolic_bp', 80]]);
  });
});

// A legacy row with no status is active (blood-tests isActive, c71d283c). The BP sheet's page and
// its save must agree on the pair the day holds, or the sheet can never save that day.
describe('US-25 AC17: a legacy BP half with no status holds its day', () => {
  const legacyHalf = (): RoadmapFile => {
    const file = halfAlone(nz(), 'systolic_bp', 120);
    const { status: _status, ...legacy } = file.measurements[0];
    return { ...file, measurements: [legacy as RoadmapFile['measurements'][number]] };
  };

  it('the page shows it as the pair now, not one the plan counts (US-07 AC30), and the sheet saves with the seenIds it gives: a correction', () => {
    const file = legacyHalf();
    const id = file.measurements[0].id;
    const page = metricHistory(file, 'blood_pressure', LATER).rows;
    expect(page.map((row) => [row.value, row.status, row.current])).toEqual([['120/–', 'active', false]]);
    expect(page[0].pairIds).toEqual([id]);
    // The sheet's first save asks first, offering the held half.
    expect(applyEdit(file, { kind: 'bloodPressure', systolic: 125, diastolic: 80, day: '2026-10-20' }, LATER))
      .toMatchObject({ ok: false, reason: 'slot-occupied', existingId: id });
    // The replace sends back the ids the page gave.
    const out = applyEdit(file, { kind: 'bloodPressure', systolic: 125, diastolic: 80, day: '2026-10-20', replace: true, seenIds: page[0].pairIds }, LATER);
    if (!out.ok) throw new Error(out.message);
    expect(out.file.measurements.map((row) => [row.metricType, row.value, row.status, row.correctsId ?? null])).toEqual([
      ['systolic_bp', 120, 'entered-in-error', null],
      ['systolic_bp', 125, 'active', id],
      ['diastolic_bp', 80, 'active', null],
    ]);
  });
});

// US-02 AC20 (Neon N4): the engine's blood pressure door, which the iPhone's typed sheet writes through, takes a changed
// half as a whole mmHg: a fraction is refused in the boxes' words. A half the sheet sends unchanged (its stored value,
// a device's 120.5) is kept.
describe('US-02 AC20: the typed blood pressure door takes a whole mmHg', () => {
  it('a new 120.5/80 is refused with "Enter a number" and writes nothing', () => {
    const outcome = applyEdit(nz(), { kind: 'bloodPressure', systolic: 120.5, diastolic: 80, day: '2026-10-20' }, NOW);
    expect(outcome).toMatchObject({ ok: false, reason: 'invalid-value', message: 'Enter a number' });
  });

  it('a correction that changes only the diastolic keeps a stored 120.5 systolic', () => {
    const before = webPair(120.5, 80);
    const after = edited(before, LATER, { kind: 'bloodPressure', systolic: 120.5, diastolic: 82, day: '2026-10-20', replace: true, seenIds: seen(before) });
    expect(after.measurements.filter((row) => row.status === 'active').map((row) => [row.metricType, row.value]).sort()).toEqual([['diastolic_bp', 82], ['systolic_bp', 120.5]]);
  });

  it('a changed half of 121.5 over a stored 120.5 is refused', () => {
    const before = webPair(120.5, 80);
    const outcome = applyEdit(before, { kind: 'bloodPressure', systolic: 121.5, diastolic: 80, day: '2026-10-20', replace: true, seenIds: seen(before) }, LATER);
    expect(outcome).toMatchObject({ ok: false, message: 'Enter a number' });
  });
});

