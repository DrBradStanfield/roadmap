// The summary tiles' shapes and their plain "what it is" lines (US-57 AC5), split out of stat-tiles.ts
// word for word so the record profile (US-77) can draw plain tiles without the grading. stat-tiles.ts re-exports them.
import type { SuggestionEvidence } from './evidence';

/** A status's weight: the web's `status-*` class without its prefix. */
export type StatTone = 'normal' | 'info' | 'attention' | 'urgent';

export interface StatTileStatus { label: string; tone?: StatTone }

/** Every tile's stable key. */
export type StatTileKey = 'whtr' | 'bmi' | 'ibw' | 'protein' | 'apoB' | 'nonHdl' | 'ldl' | 'egfr' | 'lpa' | 'hba1c';

export interface StatTile {
  key: StatTileKey;
  label: string;
  value: string;
  /** The unit after the value; '' when the value has none (BMI, waist-to-height). */
  unit: string;
  /** Absent where none shows: a known minor's readings, BMI 25-29.9 with no waist. */
  status?: StatTileStatus;
  /** What a tap opens. */
  evidence?: SuggestionEvidence;
  /** What the tile is, in plain words (US-57 AC5); kept for a known minor's tile too. */
  about: string;
}

/**
 * What each tile is, one to three plain sentences (US-57 AC5, approved by Brad 2026-10-25).
 * No threshold and no grading, so a line never disagrees with the tile's status or its
 * evidence. A known minor's tiles keep these lines, except BMI, which reads
 * STAT_TILE_ABOUT_MINOR_BMI (US-07 AC6). Definitions only: outside the
 * three-file sync (Brad, 2026-10-25). The phone shows them; the web may later.
 */
export const STAT_TILE_ABOUT: Record<StatTileKey, string> = {
  whtr: 'Your waist measurement divided by your height. It shows how much weight you carry around your middle, which BMI cannot show.',
  bmi: 'Body mass index: your weight in kilograms divided by your height in metres, squared. It cannot tell muscle from fat, so your waist measurement can change how the plan reads it.',
  ibw: 'A healthy weight for your height and sex, from the Peterson formula (2016). The plan sets your protein target from it, not from your current weight.',
  protein: 'How much protein to eat each day, set from your ideal body weight. Enough protein helps you keep muscle, more so after 40.',
  apoB: 'Apolipoprotein B counts the particles in your blood that can build up in artery walls. The plan prefers it to the other cholesterol tests because it predicts heart risk most closely.',
  nonHdl: 'Your total cholesterol minus your HDL cholesterol: the cholesterol in every particle that can build up in artery walls. The plan uses it when there is no ApoB result.',
  ldl: 'The cholesterol carried by LDL particles, the main kind that builds up in artery walls. The plan uses it when there is no ApoB or non-HDL result.',
  egfr: 'Estimated glomerular filtration rate: how well your kidneys filter your blood, worked out from a creatinine blood test, your age and your sex.',
  lpa: 'Lipoprotein(a), a cholesterol particle whose level is set mostly by your genes. Diet and exercise change it little, so one test in a lifetime is usually enough.',
  hba1c: 'Your average blood sugar over the last two to three months, from one blood test.',
};

/** The eGFR line when the number is the lab's own (US-07 AC7). */
export const STAT_TILE_ABOUT_LAB_EGFR = 'Estimated glomerular filtration rate: how well your kidneys filter your blood, as printed on your lab report.';

/** A known minor's BMI line in place of the adult one (US-07 AC6, Brad 2026-10-25). */
export const STAT_TILE_ABOUT_MINOR_BMI = 'Body mass index: your weight in kilograms divided by your height in metres, squared. For under-18s the plan doesn\'t grade BMI, because children are compared with growth charts instead.';
