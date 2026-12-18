// US-25 AC17: blood pressure as one reading on the phone, and height in feet
// and inches. Both through health-core's own writes and conversions.
import { describe, expect, it } from 'vitest';
import { applyEdit } from './my-data';
import { myData } from '../../packages/health-core/src/record-rows';
import { metricHistory } from './my-data-forms';
import { createMeasurement, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { PRESSURE_NEEDS_BOTH } from '../../packages/health-core/src/pressure-halves';
import { NOW, LATER, edited, nz, us, plus, seen, webPair, halfAlone, history } from './blood-pressure.test-helpers';

describe('blood pressure, one reading (US-25 AC17)', () => {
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
