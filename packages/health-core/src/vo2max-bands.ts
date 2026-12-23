// Display only. Never suggest or store a band.

export interface Vo2MaxCutPoints {
  fromAge: number;
  toAge: number;
  /** mL/kg/min */
  p20: number;
  p50: number;
  p80: number;
}

// Dr Brad's rule from age 60: Apple's Low Cardio Fitness thresholds, in mL/kg/min
// (Apple, "Using Apple Watch to Estimate Cardio Fitness with VO2 max", May 2021, p. 5).
export const APPLE_LOW_FROM_60 = { male: 18, female: 15 } as const;

// FRIEND 2022, Table 3, treadmill CPX with directly measured VO2peak, RER >= 1.0
// (Kaminsky et al., Mayo Clin Proc 2022;97(2):285-293, doi:10.1016/j.mayocp.2021.08.020).
export const FRIEND_2022_TREADMILL: Record<'male' | 'female', readonly Vo2MaxCutPoints[]> = {
  male: [
    { fromAge: 20, toAge: 29, p20: 35.2, p50: 46.5, p80: 54.5 },
    { fromAge: 30, toAge: 39, p20: 29.8, p50: 39.7, p80: 50.0 },
    { fromAge: 40, toAge: 49, p20: 26.7, p50: 35.3, p80: 45.2 },
    { fromAge: 50, toAge: 59, p20: 22.2, p50: 29.2, p80: 38.3 },
    { fromAge: 60, toAge: 69, p20: 18.5, p50: 24.6, p80: 32.0 },
    { fromAge: 70, toAge: 79, p20: 15.9, p50: 20.6, p80: 25.9 },
    { fromAge: 80, toAge: 89, p20: 14.8, p50: 17.6, p80: 21.4 },
  ],
  female: [
    { fromAge: 20, toAge: 29, p20: 27.2, p50: 36.6, p80: 44.8 },
    { fromAge: 30, toAge: 39, p20: 21.9, p50: 28.3, p80: 37.0 },
    { fromAge: 40, toAge: 49, p20: 19.7, p50: 25.7, p80: 33.0 },
    { fromAge: 50, toAge: 59, p20: 18.5, p50: 22.9, p80: 28.4 },
    { fromAge: 60, toAge: 69, p20: 15.4, p50: 19.6, p80: 24.3 },
    { fromAge: 70, toAge: 79, p20: 14.0, p50: 17.2, p80: 20.8 },
    { fromAge: 80, toAge: 89, p20: 12.6, p50: 15.4, p80: 18.4 },
  ],
};

export type Vo2MaxBandKey = 'low' | 'belowAverage' | 'aboveAverage' | 'high';

export const VO2MAX_BAND_LABELS: Record<Vo2MaxBandKey, string> = {
  low: 'Low',
  belowAverage: 'Below Average',
  aboveAverage: 'Above Average',
  high: 'High',
};

export const VO2MAX_BANDS_NOTE = "These bands compare your VO2 max with people of your age and sex in the FRIEND registry, cut at its 20th, 50th and 80th percentiles (Kaminsky 2022). From age 60, Low uses Apple's Low Cardio Fitness alert line (below 18 for men, 15 for women), which Apple ties to the fitness independent living may need. Apple Watch estimates VO2 max; FRIEND's values come from lab treadmill tests.";

// In mL/kg/min, from is inclusive and below is exclusive. Null means unbounded.
export interface Vo2MaxBand {
  band: Vo2MaxBandKey;
  label: string;
  from: number | null;
  below: number | null;
}

// In this row p20 means the Low cutoff, which replaces the FRIEND percentile from age 60.
// Use the supplied bands in order. Men aged 80 to 89 have no Below Average band (18 > 17.6).
export interface Vo2MaxBandsRow extends Vo2MaxCutPoints {
  sex: 'male' | 'female';
  bands: Vo2MaxBand[];
  note: string;
}

export function vo2MaxBandsFor(sex: 'male' | 'female', age: number): Vo2MaxBandsRow | null {
  const row = FRIEND_2022_TREADMILL[sex].find((r) => age >= r.fromAge && age <= r.toAge);
  if (!row) return null;
  const p20 = age >= 60 ? APPLE_LOW_FROM_60[sex] : row.p20;
  const bounds: Array<[Vo2MaxBandKey, number | null, number | null]> = [
    ['low', null, p20],
    ['belowAverage', p20, row.p50],
    ['aboveAverage', Math.max(p20, row.p50), row.p80],
    ['high', Math.max(p20, row.p80), null],
  ];
  const bands = bounds
    .filter(([, from, below]) => from === null || below === null || from < below)
    .map(([band, from, below]) => ({ band, label: VO2MAX_BAND_LABELS[band], from, below }));
  return { sex, ...row, p20, bands, note: VO2MAX_BANDS_NOTE };
}
