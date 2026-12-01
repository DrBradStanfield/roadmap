// US-56 AC8: VO2 max fitness bands, FRIEND 2022 Table 3 (treadmill, RER >= 1.0),
// Kaminsky et al., Mayo Clin Proc 2022;97(2):285-293, doi:10.1016/j.mayocp.2021.08.020.
// Each cut-point below is copied from the journal's Table 3, read 2026-10-26.
import { describe, expect, it } from 'vitest';
import { APPLE_LOW_FROM_60, FRIEND_2022_TREADMILL, VO2MAX_BANDS_NOTE, VO2MAX_BAND_LABELS, vo2MaxBandsFor } from './vo2max-bands';

// [ages, P20, P50, P80], Table 3 treadmill rows 20, 50 and 80.
const MEN: Array<[string, number, number, number]> = [
  ['20-29', 35.2, 46.5, 54.5],
  ['30-39', 29.8, 39.7, 50.0],
  ['40-49', 26.7, 35.3, 45.2],
  ['50-59', 22.2, 29.2, 38.3],
  ['60-69', 18.5, 24.6, 32.0],
  ['70-79', 15.9, 20.6, 25.9],
  ['80-89', 14.8, 17.6, 21.4],
];
const WOMEN: Array<[string, number, number, number]> = [
  ['20-29', 27.2, 36.6, 44.8],
  ['30-39', 21.9, 28.3, 37.0],
  ['40-49', 19.7, 25.7, 33.0],
  ['50-59', 18.5, 22.9, 28.4],
  ['60-69', 15.4, 19.6, 24.3],
  ['70-79', 14.0, 17.2, 20.8],
  ['80-89', 12.6, 15.4, 18.4],
];

describe('FRIEND 2022 treadmill cut-points (US-56 AC8)', () => {
  it.each([['male', MEN], ['female', WOMEN]] as const)('%s: every age band and cut-point matches Table 3', (sex, rows) => {
    expect(FRIEND_2022_TREADMILL[sex].map(r => [`${r.fromAge}-${r.toAge}`, r.p20, r.p50, r.p80])).toEqual(rows);
  });
});

// Brad 2026-10-27: from 60, Low uses Apple's Low Cardio Fitness alert line. Apple's white paper (May 2021):
// "absolute VO2 max thresholds of 18 and 15 ml/kg/min are used for males and females".
describe("Apple's Low line from age 60 (US-56 AC8)", () => {
  it('is 18 for men and 15 for women', () => {
    expect(APPLE_LOW_FROM_60).toEqual({ male: 18, female: 15 });
  });
});

// US-56 AC16 (lead M9): the bands' rule, labels and note moved here from the iPhone app
// (Vo2MaxBands.swift and LiveMetricPage.swift, main c4ad76ef6), byte for byte.
describe('the bands the app draws (US-56 AC16)', () => {
  it('pins the labels and the note as the app showed them', () => {
    expect(VO2MAX_BAND_LABELS).toEqual({ low: 'Low', belowAverage: 'Below Average', aboveAverage: 'Above Average', high: 'High' });
    expect(VO2MAX_BANDS_NOTE).toBe("These bands compare your VO2 max with people of your age and sex in the FRIEND registry, cut at its 20th, 50th and 80th percentiles (Kaminsky 2022). From age 60, Low uses Apple's Low Cardio Fitness alert line (below 18 for men, 15 for women), which Apple ties to the fitness independent living may need. Apple Watch estimates VO2 max; FRIEND's values come from lab treadmill tests.");
  });

  it('a woman of 44: four bands, low to high, each from its lower bound to below the next', () => {
    expect(vo2MaxBandsFor('female', 44)).toEqual({
      sex: 'female', fromAge: 40, toAge: 49, p20: 19.7, p50: 25.7, p80: 33.0, note: VO2MAX_BANDS_NOTE,
      bands: [
        { band: 'low', label: 'Low', from: null, below: 19.7 },
        { band: 'belowAverage', label: 'Below Average', from: 19.7, below: 25.7 },
        { band: 'aboveAverage', label: 'Above Average', from: 25.7, below: 33.0 },
        { band: 'high', label: 'High', from: 33.0, below: null },
      ],
    });
  });

  it("from 60 the Low line is Apple's; men 80 to 89 have no Below Average, as 18 sits above P50 (17.6)", () => {
    expect(vo2MaxBandsFor('male', 59)?.bands[0]).toEqual({ band: 'low', label: 'Low', from: null, below: 22.2 });
    expect(vo2MaxBandsFor('female', 60)?.bands[0]).toEqual({ band: 'low', label: 'Low', from: null, below: 15 });
    const men80 = vo2MaxBandsFor('male', 85)!;
    expect(men80.p20).toBe(18);
    expect(men80.bands).toEqual([
      { band: 'low', label: 'Low', from: null, below: 18 },
      { band: 'aboveAverage', label: 'Above Average', from: 18, below: 21.4 },
      { band: 'high', label: 'High', from: 21.4, below: null },
    ]);
  });

  it('every row: the bands run low to high with no gap, Low open below, High open above', () => {
    for (const sex of ['male', 'female'] as const) {
      for (let age = 20; age <= 89; age++) {
        const { bands } = vo2MaxBandsFor(sex, age)!;
        expect(bands[0].from).toBeNull();
        expect(bands[bands.length - 1].below).toBeNull();
        bands.slice(1).forEach((band, i) => expect(band.from).toBe(bands[i].below));
      }
    }
  });

  it('none under 20 or from 90', () => {
    expect(vo2MaxBandsFor('male', 19)).toBeNull();
    expect(vo2MaxBandsFor('female', 90)).toBeNull();
  });
});
