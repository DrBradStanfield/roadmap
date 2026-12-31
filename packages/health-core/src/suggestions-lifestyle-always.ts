import type { HealthInputs, Suggestion } from './types';
import type { SuggestionEvidence } from './evidence';
import { BP_MEASURE_EVIDENCE, exerciseReason, GUIDELINES_BP, REFS_BP_LIFESTYLE, REFS_STRENGTH, SCOPE_AND_LIFESTYLE_EVIDENCE } from './evidence-general';
import { getProteinKidneyStatus } from './kidney';
import { proteinText, recordProteinText } from './card-wording-general';
import { limitOf } from './lab-limits';
import { EGFR_THRESHOLDS, type UnitSystem } from './units';
import { fmtMetric, type SuggestionContext } from './suggestions-context';

const fmtWeight = (v: number, us: UnitSystem) => fmtMetric('weight', v, us);

type MeasureContext = Pick<SuggestionContext, 'inputs'> & { results: Pick<SuggestionContext['results'], 'waistToHeightRatio'> };

export const measurementPrompts = (ctx: MeasureContext): Suggestion[] =>
  prompts(ctx, `${MEASURE_BP_TEXT} Dr Brad aims for below 120/80 (130/80 if you're frail).`);
export const recordMeasurementPrompts = (ctx: MeasureContext): Suggestion[] => prompts(ctx, MEASURE_BP_TEXT);

function prompts({ inputs, results }: MeasureContext, measureBpText: string): Suggestion[] {
  const suggestions: Suggestion[] = [];

  if (results.waistToHeightRatio === undefined) {
    suggestions.push({
      id: 'measure-waist',
      category: 'general',
      priority: 'attention',
      title: 'Measure your waist circumference',
      description: 'Fat around the middle raises heart and metabolic risk, even at a healthy weight. Aim for a waist under half your height. Add your waist measurement.',
    });
  }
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

export const proteinTargetCards = (ctx: ProteinContext): Suggestion[] => proteinCards(ctx, (g) => `Daily protein target: ${g}g`, proteinText);

export const recordProteinCards = (ctx: ProteinContext): Suggestion[] => proteinCards(ctx, (g) => `Daily protein: ${g}g`, recordProteinText);

function proteinCards({ inputs, results, us }: ProteinContext, title: (grams: number) => string, text: typeof proteinText): Suggestion[] {
  const suggestions: Suggestion[] = [];
  if (results.idealBodyWeight !== undefined && results.proteinTarget !== undefined) {
    suggestions.push({
      id: 'protein-target',
      category: 'nutrition',
      priority: 'info',
      title: title(results.proteinTarget),
      description: text(getProteinKidneyStatus(results.eGFR, !!limitOf(inputs, 'labEgfr')), results.proteinTarget, fmtWeight(results.idealBodyWeight, us('weight'))),
    });
  }
  return suggestions;
}

export const fiberCard = (): Suggestion => ({
  id: 'fiber',
  category: 'nutrition',
  priority: 'info',
  title: 'Maximize fiber intake',
  description: 'Aim for 25-35g of fiber daily from whole grains, fruits, and vegetables. Increase gradually to avoid discomfort. If you have IBS or IBD, discuss appropriate fiber levels with your doctor.',
});

// Base text only. Adding the salt-substitute line needs a current eGFR of 45 or more.
export const LOW_SALT_TEXT = 'Aim for less than 1,500mg of sodium daily. Most excess sodium comes from processed foods. Reducing sodium can help lower blood pressure.';

export const HIGH_POTASSIUM_TEXT = 'Aim for 3,500–5,000mg of potassium daily from fruits, vegetables, and legumes. High potassium intake supports healthy blood pressure and cardiovascular function.';

export const LIPID_DIET_ADVICE = 'Specific foods can lower LDL cholesterol: oats, walnuts, almonds, ground flaxseed, edamame, and replacing butter with extra-virgin olive oil. If you don\'t have IBS or IBD, beans, lentils, chickpeas, and mixed vegetables are also great options. Psyllium husk is a soluble fiber that is well-tolerated even with IBS or IBD; discuss with your doctor whether it fits your routine.';

export const recordLowSaltCard = (): Suggestion => ({ id: 'low-salt', category: 'nutrition', priority: 'info', title: 'Reduce sodium intake', description: LOW_SALT_TEXT });
// Potassium advice and salt substitutes need a current eGFR of 45 or more, because damaged kidneys may not clear the
// extra potassium, and no high potassium on record.
export const potassiumAdviceSafe = (eGFR: number | undefined, inputs: Pick<HealthInputs, 'labEgfrOutdated' | 'highPotassium'>): boolean =>
  eGFR !== undefined && eGFR >= EGFR_THRESHOLDS.mildlyDecreased && !inputs.labEgfrOutdated && !inputs.highPotassium;
export const recordPotassiumCards = (eGFR: number | undefined, inputs: Pick<HealthInputs, 'labEgfrOutdated' | 'highPotassium'>): Suggestion[] =>
  potassiumAdviceSafe(eGFR, inputs)
    ? [{ id: 'high-potassium', category: 'nutrition', priority: 'info', title: 'Increase potassium-rich foods', description: HIGH_POTASSIUM_TEXT }]
    : [];
export const recordLipidDietCard = (): Suggestion => ({ id: 'lipid-diet', category: 'nutrition', priority: 'info', title: 'Foods that lower cholesterol', description: LIPID_DIET_ADVICE });

// Drop only tags and references cited exclusively by the dropped paragraph.
// References match the start of the label.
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

// Dismissing this card asks "Do you drink alcohol?" in both plans.
export const REDUCE_ALCOHOL_ID = 'reduce-alcohol';

export const recordAlcoholCards = (alcohol: string | undefined): Suggestion[] => (alcohol === 'none' ? [] : [{
  id: REDUCE_ALCOHOL_ID,
  category: 'nutrition',
  priority: 'info',
  title: 'Reduce alcohol intake',
  description: 'Reduce and ideally completely stop alcohol intake.',
}]);

export const RECORD_ALCOHOL_EVIDENCE: Record<string, SuggestionEvidence> = {
  'reduce-alcohol': {
    reason: 'The International Society of Hypertension recommends reducing or eliminating alcohol intake for blood pressure management and metabolic health.',
    guidelines: [...GUIDELINES_BP],
    references: REFS_BP_LIFESTYLE,
  },
};

export const exerciseCard = (): Suggestion => ({
  id: 'exercise',
  category: 'exercise',
  priority: 'info',
  title: 'Regular cardio and resistance training',
  description: 'Aim for at least 150 minutes of moderate cardio, or 75 vigorous, or a mix (vigorous minutes count double), plus 2-3 resistance training sessions per week. This combination supports cardiovascular health, muscle mass, and metabolic function.',
});

export const sleepCard = (): Suggestion => ({
  id: 'sleep',
  category: 'sleep',
  priority: 'info',
  title: 'Prioritize quality sleep',
  description: 'Aim for 7-9 hours of sleep per night. Maintain a consistent sleep schedule, limit screens before bed, and keep your bedroom cool and dark.',
});


export const recordSleepCards = (unitSystem: UnitSystem): Suggestion[] => [
  { id: 'sleep-schedule', category: 'sleep', priority: 'info', title: 'Keep a steady sleep schedule',
    description: 'Aim for 7-9 hours of sleep per night. Go to bed and get up at the same times every day, weekends included.' },
  { id: 'sleep-cool-room', category: 'sleep', priority: 'info', title: 'Keep your bedroom cool',
    description: `Around ${unitSystem === 'conventional' ? '64 to 68 °F' : '18 to 20 °C'}.` },
  { id: 'sleep-dark-room', category: 'sleep', priority: 'info', title: 'Keep your bedroom dark',
    description: 'Consider blackout curtains or an eye mask to block out light.' },
  { id: 'sleep-light-evening', category: 'sleep', priority: 'info', title: 'Morning light, calm evenings',
    description: 'Get at least 30 minutes of daylight a day, ideally in the morning. Limit screens before bed. Have no caffeine later than 3 to 4 hours after waking.' },
];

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

export const RECORD_SLEEP_FITNESS_EVIDENCE: Record<string, SuggestionEvidence> = {
  'sleep-schedule': {
    reason: `${SLEEP.reason} The American Academy of Sleep Medicine and the Sleep Research Society advise adults aged 18 to 60 to sleep at least 7 hours a night on a regular basis.`,
    guidelines: [],
    references: [...SLEEP.references, WATSON_2015],
  },
  'exercise-cardio': { ...EXERCISE, reason: exerciseReason(false) },
  'exercise-strength': {
    reason: "The World Health Organization (2020) and the Physical Activity Guidelines for Americans (2018) recommend muscle-strengthening activity on 2 or more days a week, as well as cardio.\n\nYou don't need one perfect program. A 2023 review pooled 178 trials in healthy adults, and almost every type of lifting program tested built more strength than no exercise. Heavier weights built the most strength, but lighter weights built about as much muscle.\n\nIt works later in life too. In a Cochrane review of 121 trials in older people, most trained 2 to 3 times a week. They got stronger, and they were better at walking and at getting out of a chair.\n\nIn a 2022 review of 16 long-term studies, people who did strength training had a 10 to 17% lower risk of dying early, and of heart disease, cancer and diabetes, whatever cardio they did. These studies can't prove that the training was the cause, because people who lift weights may be healthier to begin with. The lowest risk of dying early was at about 30 to 60 minutes a week, and it's unclear whether the benefit holds at much higher amounts.",
    guidelines: EXERCISE.guidelines,
    references: REFS_STRENGTH,
  },
  'exercise-movement': {
    reason: 'In a meta-analysis of 15 studies of about 47,000 adults, people who took more steps a day had a lower risk of dying early. The lower risk of death levelled off at about 6,000 to 8,000 steps a day in people aged 60 and over, and 8,000 to 10,000 in younger adults.',
    guidelines: ['WHO 2020'],
    references: [PALUCH_2022, EXERCISE.references[0]],
  },
};
