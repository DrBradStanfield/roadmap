// The plan's lifestyle cards that no lab value triggers: the missing-measurement prompts (waist, then blood
// pressure), protein, fiber, exercise and sleep. Moved verbatim out of suggestions-lifestyle.ts, whose builder places them in the plan's
// order, so a caller can build them without the value-triggered cards and the calculators.
import type { Suggestion } from './types';
import type { SuggestionEvidence } from './evidence';
import { BP_MEASURE_EVIDENCE, GUIDELINES_BP, REFS_BP_LIFESTYLE, SCOPE_AND_LIFESTYLE_EVIDENCE } from './evidence-general';
import { getProteinKidneyStatus } from './kidney';
import { proteinText, recordProteinText } from './card-wording-general';
import { PROTEIN_CAUTION_BANDS } from './card-cautions';
import { limitOf } from './lab-limits';
import { EGFR_THRESHOLDS, type UnitSystem } from './units';
import { fmtMetric, type SuggestionContext } from './suggestions-context';

// Metric-specific aliases for readability
const fmtWeight = (v: number, us: UnitSystem) => fmtMetric('weight', v, us);

type MeasureContext = Pick<SuggestionContext, 'inputs'> & { results: Pick<SuggestionContext['results'], 'waistToHeightRatio'> };

/** The missing-measurement prompts, waist then blood pressure, that open the plan. */
export const measurementPrompts = (ctx: MeasureContext): Suggestion[] =>
  prompts(ctx, `${MEASURE_BP_TEXT} Dr Brad aims for below 120/80 (130/80 if you're frail).`);
/** The record plan's prompts (US-77): the blood pressure prompt leaves out the goal sentence (Brad 2026-12-10). */
export const recordMeasurementPrompts = (ctx: MeasureContext): Suggestion[] => prompts(ctx, MEASURE_BP_TEXT);

function prompts({ inputs, results }: MeasureContext, measureBpText: string): Suggestion[] {
  const suggestions: Suggestion[] = [];

  // === Missing measurements first (US-07 AC11, Brad 2026-11-02): waist, then blood pressure ===
  if (results.waistToHeightRatio === undefined) {
    suggestions.push({
      id: 'measure-waist',
      category: 'general',
      priority: 'attention',
      title: 'Measure your waist circumference',
      description: 'Fat around the middle raises heart and metabolic risk, even at a healthy weight. Aim for a waist under half your height. Add your waist measurement.',
    });
  }
  // The blood pressure cards below need both halves; without them, this prompt.
  if (inputs.systolicBp === undefined || inputs.diastolicBp === undefined) {
    suggestions.push({
      id: 'measure-bp',
      category: 'blood_pressure',
      priority: 'attention',
      ...(inputs.pressureOrder
        ? { title: 'Check your blood pressure reading', description: 'Your last reading looks swapped: the top number (systolic) should be higher than the bottom (diastolic). Check it and add it again.' }
        : { title: 'Measure your blood pressure', description: measureBpText }),
    });
  }
  return suggestions;
}

const MEASURE_BP_TEXT = 'High blood pressure usually causes no symptoms, yet it raises the risk of stroke, heart attack and kidney disease. A simple automated upper-arm cuff at home is all you need. Sit quietly for a few minutes, then add your reading.';

type ProteinContext = Pick<SuggestionContext, 'inputs' | 'us'> & { results: Pick<SuggestionContext['results'], 'eGFR' | 'idealBodyWeight' | 'proteinTarget'> };

/** The protein-target card, when the plan has an ideal body weight, in the full plan's words. */
export const proteinTargetCards = (ctx: ProteinContext): Suggestion[] => proteinCards(ctx, (g) => `Daily protein target: ${g}g`, proteinText);

/** The record plan's protein card: the same grams and kidney step, in its own words (recordProteinText), with a
 *  caution in the kidney bands whose words name a doctor (US-73 AC25), read from the band that picks the words. */
export const recordProteinCards = (ctx: ProteinContext): Suggestion[] => proteinCards(ctx, (g) => `Daily protein: ${g}g`, recordProteinText, true);

function proteinCards({ inputs, results, us }: ProteinContext, title: (grams: number) => string, text: typeof proteinText, cautions = false): Suggestion[] {
  const suggestions: Suggestion[] = [];
  // Protein target (core recommendation, adjusted for CKD). Needs sex, as ideal body weight does (US-07 AC8).
  if (results.idealBodyWeight !== undefined && results.proteinTarget !== undefined) {
    const kidney = getProteinKidneyStatus(results.eGFR, !!limitOf(inputs, 'labEgfr'));
    suggestions.push({
      id: 'protein-target',
      category: 'nutrition',
      priority: 'info',
      title: title(results.proteinTarget),
      description: text(kidney, results.proteinTarget, fmtWeight(results.idealBodyWeight, us('weight'))),
      ...(cautions && PROTEIN_CAUTION_BANDS.includes(kidney) ? { caution: true } : {}),
    });
  }
  return suggestions;
}

// Fiber — shown to everyone, lipid-diet or not (Brad 2026-11-05)
export const fiberCard = (): Suggestion => ({
  id: 'fiber',
  category: 'nutrition',
  priority: 'info',
  title: 'Maximize fiber intake',
  description: 'Aim for 25-35g of fiber daily from whole grains, fruits, and vegetables. Increase gradually to avoid discomfort. If you have IBS or IBD, discuss appropriate fiber levels with your doctor.',
});

/** The low-salt card's own text, before the full plan's salt-substitute line (which needs a current eGFR of 45 or more). */
export const LOW_SALT_TEXT = 'Aim for less than 1,500mg of sodium daily. Most excess sodium comes from processed foods. Reducing sodium can help lower blood pressure.';

/** The potassium card's own text, in both plans. */
export const HIGH_POTASSIUM_TEXT = 'Aim for 3,500–5,000mg of potassium daily from fruits, vegetables, and legumes. High potassium intake supports healthy blood pressure and cardiovascular function.';

/** Dietary advice for elevated lipids: the lipid-diet card's text. */
export const LIPID_DIET_ADVICE = 'Specific foods can lower LDL cholesterol: oats, walnuts, almonds, ground flaxseed, edamame, and replacing butter with extra-virgin olive oil. If you don\'t have IBS or IBD, beans, lentils, chickpeas, and mixed vegetables are also great options. Psyllium husk is a soluble fibre that is well-tolerated even with IBS or IBD; discuss with your doctor whether it fits your routine.';

/** The record plan's two diet cards (Brad 2026-12-09): the full plan's low-salt and lipid-diet cards, shown to every
 *  adult with no blood pressure or lipid trigger; low salt without the salt-substitute line, which reads a result. */
export const recordLowSaltCard = (): Suggestion => ({ id: 'low-salt', category: 'nutrition', priority: 'info', title: 'Reduce sodium intake', description: LOW_SALT_TEXT });
/** The record plan's potassium card (Brad 2026-12-10): the full plan's card under the full plan's own safety gate, a
 *  current eGFR of 45 or more (suggestions.ts potassiumSafe; US-07 AC8). A safety withhold kept in the record, as the
 *  protein card's kidney step is; record-plan.test.ts holds the gate equal to the full plan's. */
export const recordPotassiumCards = (eGFR: number | undefined, labEgfrOutdated: boolean | undefined): Suggestion[] =>
  eGFR !== undefined && eGFR >= EGFR_THRESHOLDS.mildlyDecreased && !labEgfrOutdated
    ? [{ id: 'high-potassium', category: 'nutrition', priority: 'info', title: 'Increase potassium-rich foods', description: HIGH_POTASSIUM_TEXT }]
    : [];
export const recordLipidDietCard = (): Suggestion => ({ id: 'lipid-diet', category: 'nutrition', priority: 'info', title: 'Foods that lower cholesterol', description: LIPID_DIET_ADVICE });

/** The record's reasons where its card says less than the full plan's (Brad 2026-12-10): each drops one named
 *  paragraph of the full plan's reason, with the tags and references (by label start) only that paragraph cited. Low
 *  salt: the record's card shows no salt-substitute line. The blood pressure prompt: the record shows no target.
 *  record-shorter-reasons.test.ts pins each source's paragraph count and the dropped words. */
export const RECORD_DROPPED_PARAGRAPHS = {
  'low-salt': { source: SCOPE_AND_LIFESTYLE_EVIDENCE['low-salt'], paragraph: 1, guidelines: [] as string[], references: ['Neal 2021', 'Gulati 2025', 'NICE NG136'] },
  'measure-bp': { source: BP_MEASURE_EVIDENCE['measure-bp'], paragraph: 1, guidelines: ['SPRINT 2015', 'ESPRIT 2024'], references: ['SPRINT 2015', 'Liu 2024'] },
} satisfies Record<string, { source: SuggestionEvidence; paragraph: number; guidelines: string[]; references: string[] }>;
export const RECORD_SHORTER_REASONS: Record<string, SuggestionEvidence> = Object.fromEntries(
  Object.entries(RECORD_DROPPED_PARAGRAPHS).map(([id, { source, paragraph, guidelines, references }]) => [id, {
    reason: source.reason.split('\n\n').filter((_, i) => i !== paragraph).join('\n\n'),
    guidelines: source.guidelines.filter((g) => !guidelines.includes(g)),
    references: source.references.filter((r) => !references.some((start) => r.label.startsWith(start))),
  }]),
);

/** The card whose Dismiss asks "Do you drink alcohol?" (US-60), in both plans. */
export const REDUCE_ALCOHOL_ID = 'reduce-alcohol';

// Alcohol in the record plan (Brad 2026-12-09): a general card for every adult, beside fiber, chosen by no value;
// left out only when the record says the person does not drink. The full plan's card, its trigger and its words
// stay in suggestions-lifestyle.ts. Both sentences are the full plan's own, less every mention of a result.
export const recordAlcoholCards = (alcohol: string | undefined): Suggestion[] => (alcohol === 'none' ? [] : [{
  id: REDUCE_ALCOHOL_ID,
  category: 'nutrition',
  priority: 'info',
  title: 'Reduce alcohol intake',
  description: 'Reduce and ideally completely stop alcohol intake.',
}]);

/** The record plan's evidence for its alcohol card: the full plan's guideline sentence, without the result-led ones. */
export const RECORD_ALCOHOL_EVIDENCE: Record<string, SuggestionEvidence> = {
  'reduce-alcohol': {
    reason: 'The International Society of Hypertension recommends reducing or eliminating alcohol intake for blood pressure management and metabolic health.',
    guidelines: [...GUIDELINES_BP],
    references: REFS_BP_LIFESTYLE,
  },
};

// Exercise — always show
export const exerciseCard = (): Suggestion => ({
  id: 'exercise',
  category: 'exercise',
  priority: 'info',
  title: 'Regular cardio and resistance training',
  description: 'Aim for at least 150 minutes of moderate cardio, or 75 vigorous, or a mix (vigorous minutes count double), plus 2-3 resistance training sessions per week. This combination supports cardiovascular health, muscle mass, and metabolic function.',
});

// Sleep — always show
export const sleepCard = (): Suggestion => ({
  id: 'sleep',
  category: 'sleep',
  priority: 'info',
  title: 'Prioritize quality sleep',
  description: 'Aim for 7-9 hours of sleep per night. Maintain a consistent sleep schedule, limit screens before bed, and keep your bedroom cool and dark.',
});

// The record plan's sleep and fitness cards (record demo, 9 Dec 2026): short cards in place of the one sleep and
// one exercise card, the same for every adult, chosen by no value. Their sentences are the repo's own (the sleep and
// exercise cards above, the Sleep and Steps guides in metric-guides.ts, roadmap_text.html) but where noted.
// The full plan keeps sleepCard and exerciseCard.

/** The sleep cards; the room temperature reads in the record's units. */
export const recordSleepCards = (unitSystem: UnitSystem): Suggestion[] => [
  { id: 'sleep-schedule', category: 'sleep', priority: 'info', title: 'Keep a steady sleep schedule',
    description: 'Aim for 7-9 hours of sleep per night. Go to bed and get up at the same times every day, weekends included.' },
  { id: 'sleep-cool-room', category: 'sleep', priority: 'info', title: 'Keep your bedroom cool',
    description: `Keep your bedroom cool, around ${unitSystem === 'conventional' ? '64 to 68 °F' : '18 to 20 °C'}.` },
  { id: 'sleep-dark-room', category: 'sleep', priority: 'info', title: 'Keep your bedroom dark',
    description: 'Consider blackout curtains or an eye mask to block out light.' },
  { id: 'sleep-light-evening', category: 'sleep', priority: 'info', title: 'Morning light, calm evenings',
    description: 'Get at least 30 minutes of daylight a day, ideally in the morning. Limit screens before bed. Have no caffeine later than 3 to 4 hours after waking.' },
];

/** The fitness cards: weekly cardio, strength, then daily steps and movement. */
export const recordFitnessCards = (): Suggestion[] => [
  { id: 'exercise-cardio', category: 'exercise', priority: 'info', title: 'Weekly cardio',
    description: 'Aim for at least 150 minutes of moderate cardio a week, or 75 vigorous, or a mix (vigorous minutes count double).' },
  { id: 'exercise-strength', category: 'exercise', priority: 'info', title: 'Strength training',
    description: 'Do 2-3 resistance training sessions a week, working all major muscle groups.' },
  { id: 'exercise-movement', category: 'exercise', priority: 'info', title: 'Daily steps and movement',
    description: 'Walk more each day: take the stairs, or park further away and walk. Break up long spells of sitting.' },
];

const PALUCH_2022 = { label: 'Paluch 2022 – Daily steps & all-cause mortality: meta-analysis of 15 international cohorts (Lancet Public Health)', url: 'https://doi.org/10.1016/S2468-2667(21)00302-9' };
const WATSON_2015 = { label: 'Watson 2015 – Recommended amount of sleep for a healthy adult: AASM and SRS consensus (J Clin Sleep Med)', url: 'https://doi.org/10.5664/jcsm.4758' };
const { sleep: SLEEP, exercise: EXERCISE } = SCOPE_AND_LIFESTYLE_EVIDENCE;

/** The reasons for the record's sleep and fitness cards, each from a source the repo records. The cool, dark and
 *  light cards have none in the repo, so they carry no reason. */
export const RECORD_SLEEP_FITNESS_EVIDENCE: Record<string, SuggestionEvidence> = {
  'sleep-schedule': {
    reason: `${SLEEP.reason} The American Academy of Sleep Medicine and the Sleep Research Society advise adults aged 18 to 60 to sleep at least 7 hours a night on a regular basis.`,
    guidelines: [],
    references: [...SLEEP.references, WATSON_2015],
  },
  'exercise-cardio': EXERCISE,
  'exercise-strength': EXERCISE,
  'exercise-movement': {
    reason: 'In a meta-analysis of 15 studies of about 47,000 adults, people who took more steps a day had a lower risk of dying early. The lower risk of death levelled off at about 6,000 to 8,000 steps a day in people aged 60 and over, and 8,000 to 10,000 in younger adults.',
    guidelines: ['WHO 2020'],
    references: [PALUCH_2022, EXERCISE.references[0]],
  },
};
