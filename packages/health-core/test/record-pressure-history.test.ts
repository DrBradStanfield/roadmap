import { describe, expect, it } from 'vitest';
import { myData } from '../src/record-rows';
import { metricHistory } from '../../../ios/engine/my-data-forms';
import { createMeasurement, type RoadmapFile } from '../src/roadmap-file';
import { expectLinearGrowth } from '../src/linear-growth.test-helpers';
import { NOW, LATER, edited, nz, plus, seen, webPair, halfAlone, history } from '../../../ios/engine/blood-pressure.test-helpers';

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

  it('the row leaves out of its trend a day whose systolic was printed as a limit (US-12 AC20a)', () => {
    const file = edited(nz(), NOW,
      { kind: 'bloodPressure', systolic: 118, diastolic: 76, day: '2026-10-02' },
      { kind: 'bloodPressure', systolic: 125, diastolic: 78, day: '2026-10-10' },
      { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: '2026-10-20' });
    const trend = () => myData(file, LATER).vitals.find((row) => row.metric === 'blood_pressure')!.trend;
    expect(trend()).toEqual([118, 125, 120]);
    file.measurements.find((row) => row.metricType === 'systolic_bp' && row.recordedAt.startsWith('2026-10-10'))!.comparator = '<';
    expect(trend()).toEqual([118, 120]);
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

  // Each day is [day, systolic, diastolic, the halves printed as a limit, hour saved].
  type Day = [string, number, number, ('systolic_bp' | 'diastolic_bp')[]?, string?];
  const first: Day = ['2026-10-02', 118, 76], last: Day = ['2026-10-20', 120, 80];
  it.each<[string, Day[], number[], string]>([
    ['neither half', [first, ['2026-10-10', 125, 78], last], [118, 125, 120], '120/80'],
    ['the systolic', [first, ['2026-10-10', 125, 78, ['systolic_bp']], last], [118, 120], '120/80'],
    ['the diastolic', [first, ['2026-10-10', 125, 78, ['diastolic_bp']], last], [118, 120], '120/80'],
    ['both halves', [first, ['2026-10-10', 125, 78, ['systolic_bp', 'diastolic_bp']], last], [118, 120], '120/80'],
    ['the diastolic, on every day', [['2026-10-02', 118, 76, ['diastolic_bp']], ['2026-10-20', 120, 80, ['diastolic_bp']]], [], '120/< 80'],
    ['the diastolic, in the day\'s later save', [first, ['2026-10-10', 130, 84], ['2026-10-10', 125, 78, ['diastolic_bp'], '18'], last], [118, 120], '120/80'],
    ['the diastolic, in the day\'s earlier save', [first, ['2026-10-10', 125, 78, ['diastolic_bp']], ['2026-10-10', 130, 84, [], '18'], last], [118, 130, 120], '120/80'],
  ])('the row\'s trend leaves out a day with a half printed as a limit: %s (US-62 AC45)', (_, days, trend, latest) => {
    const file = nz();
    file.measurements = days.flatMap(([day, systolic, diastolic, limits = [], hour = '08'], n) =>
      ([['systolic_bp', systolic], ['diastolic_bp', diastolic]] as const).map(([metricType, value]) => ({
        ...createMeasurement({ id: `${metricType}-${n}`, metricType, value, recordedAt: day, createdAt: `${day}T${hour}:00:00Z` }),
        ...(limits.includes(metricType) && { comparator: '<' as const }),
      })));
    expect(myData(file, LATER).vitals[2]).toMatchObject({ trend, latest: { value: latest } });
  });
});

describe('blood pressure history at scale', () => {
  // Ten years of daily readings took 17 s on an iPhone 15 Pro Max when each day
  // re-scanned the record; it now takes one pass. Node's JIT ran the old code in 0.9 s.
  // The test times growth, not speed: 16x the days (two and a half years to
  // forty) must take under 64x the time, one pass about 16x, a re-scan per day
  // about 256x (linear-growth.test-helpers.ts).
  it('ten years of daily pairs build in one pass', async () => {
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
    await expectLinearGrowth('days', 912, daily, (file) => metricHistory(file, 'blood_pressure', LATER));
    const rows = metricHistory(daily(3650), 'blood_pressure', LATER).rows;
    expect(rows).toHaveLength(3650);
    expect(rows[0]).toMatchObject({ value: '120/80', status: 'active' });
  }, 60_000);
});
