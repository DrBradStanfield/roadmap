/**
 * VO2 max fitness bands (US-56 AC8): display only, never a suggestion or a stored value.
 *
 * FRIEND 2022, Table 3, treadmill CPX with directly measured VO2peak, RER >= 1.0
 * (Kaminsky et al., Mayo Clin Proc 2022;97(2):285-293, doi:10.1016/j.mayocp.2021.08.020).
 * Low is below the 20th percentile (from 60, Apple's Low Cardio Fitness alert line, below), Below Average from there
 * to below the 50th, Above Average the 50th to below the 80th, High the 80th and above.
 * Each band includes its lower bound. Ages 20 to 89, by the table's decades.
 *
 * The table, the bands, their labels and the note under them (US-56 AC16): the iPhone app's engine
 * serves the person's row on My health (`vo2Bands`, ios/engine/my-data.ts), and the app only places
 * a value in the bands it is sent (Vo2MaxBands.swift).
 */

export interface Vo2MaxCutPoints {
  fromAge: number;
  toAge: number;
  /** mL/kg/min */
  p20: number;
  p50: number;
  p80: number;
}

/**
 * From age 60, Low uses Apple's Low Cardio Fitness alert line (Brad 2026-10-27): "absolute VO2 max thresholds of
 * 18 and 15 ml/kg/min are used for males and females" (Apple, "Using Apple Watch to Estimate
 * Cardio Fitness with VO2 max", May 2021, p. 5). mL/kg/min.
 */
export const APPLE_LOW_FROM_60 = { male: 18, female: 15 } as const;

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

/** The bands' names, as the app shows them in the legend, on the card and to VoiceOver. */
export const VO2MAX_BAND_LABELS: Record<Vo2MaxBandKey, string> = {
  low: 'Low',
  belowAverage: 'Below Average',
  aboveAverage: 'Above Average',
  high: 'High',
};

/** The sentence under the legend: the bands' source and the caveat. */
export const VO2MAX_BANDS_NOTE = "These bands compare your VO2 max with people of your age and sex in the FRIEND registry, cut at its 20th, 50th and 80th percentiles (Kaminsky 2022). From age 60, Low uses Apple's Low Cardio Fitness alert line (below 18 for men, 15 for women), which Apple ties to the fitness independent living may need. Apple Watch estimates VO2 max; FRIEND's values come from lab treadmill tests.";

/** One band, mL/kg/min: from its lower bound (null for Low) to below the next one's (null for High). */
export interface Vo2MaxBand {
  band: Vo2MaxBandKey;
  label: string;
  from: number | null;
  below: number | null;
}

/** The person's row: the cut-points (`p20` is the Low line), the bands with room, low to high, and the note. */
export interface Vo2MaxBandsRow extends Vo2MaxCutPoints {
  sex: 'male' | 'female';
  bands: Vo2MaxBand[];
  note: string;
}

/**
 * The bands for a sex and an age, or null outside 20 to 89. A value belongs to the first band it is
 * below the `below` of; each band includes its lower bound. A band with no room is left out: for men
 * 80 to 89 Apple's 18 sits above P50 (17.6), so there is no Below Average.
 */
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
