import type { HealthInputs, HealthResults, SuggestionInputs, Suggestion, MedicationInputs, ScreeningInputs, UsProductCardId } from './types';
import { SUGGESTION_EVIDENCE } from './evidence';
import { BP_TIER_LABEL, bpTier, isBpAboveGoal, isBpRaised } from './bp-tier';
import { BMI_THRESHOLDS, BMI_WEIGHT_MEDICINE_ALONE } from './bmi-thresholds';
import { MAX_GLP1_DRUG } from './types';
import { fmtMetric, isBmiElevated, medicinesShown, type SuggestionContext } from './suggestions-context';
import { buildLipidSuggestions, lipidMarkerFor, type LipidMarker } from './suggestions-lipids';
import { buildScreeningSuggestions } from './suggestions-screening';
import { weightCascade, type WeightStep } from './medication-cascades';
import { EGFR_G3A, getEgfrStatus } from './calculations';
import { GLP1_INCREASE_TEXT, GLP1_SWITCH_TEXT, HBA1C_DIABETES_REASON, HBA1C_PREDIABETES_REASON, MULTIVITAMIN_VIEW, MULTIVITAMIN_VIEW_US, RETINOID_TEXT, bpStage1Goal,
  doseCardText, glp1CardText, metforminText, proteinText, sglt2iText, weightIntroText } from './card-wording';
import { LIMIT_NOT_GRADED, limitOf, limitSIText, type LimitField } from './lab-limits';
import {
  type UnitSystem, type MetricType, HBA1C_THRESHOLDS, LDL_THRESHOLDS, TRIGLYCERIDES_THRESHOLDS,
  NON_HDL_THRESHOLDS, BP_THRESHOLDS, APOB_RISK_ENHANCING, isWaistToHeightElevated, EGFR_THRESHOLDS,
} from './units';
import { formatGradedReading, getDisplayLabel } from './units-display';

// Names other code imports from here; they live in the split's builder files (untangle lead A2-2).
export { medicinesShown } from './suggestions-context';
export { LIPID_MEDS_IN_STEPS, lipidMarkerFor, lipidTargetSentence, type LipidMarker } from './suggestions-lipids';

/** The card whose Dismiss asks "Do you drink alcohol?" (US-60). */
export const REDUCE_ALCOHOL_ID = 'reduce-alcohol';

// Supplement card text, in pieces, so each US variant below is the card's own
// text minus what it drops, never a second copy (US-61 AC3). Each ends with the doctor line (US-07 AC17).
const discuss = (text: string) => `${text} Whether it suits you is worth discussing with your doctor or pharmacist.`;
const BASE_COSMOS = 'A meta-analysis of three COSMOS trial sub-studies (2024) found that a daily multivitamin improved global cognition and episodic memory in older adults. This suggests broad micronutrient support may benefit brain health alongside filling common dietary gaps.';
const BASE_WHO = 'The WHO\'s 2026 dementia guideline recommends against vitamin B, vitamin E, omega-3 and multivitamin-mineral supplements to reduce the risk of cognitive decline and dementia in people without a diagnosed deficiency, a strong recommendation based on moderate-certainty evidence. It kept its earlier recommendation without reassessing supplements, and did not cite the COSMOS trials.';
const BASE_K2 = 'If you take Warfarin (Coumadin, Marevan) or another vitamin K antagonist, check with your doctor or anticoagulation clinic before starting or stopping vitamin K2, because it can change your INR.';
const CREATINE_STRENGTH = 'One of the most-studied supplements: a meta-analysis found creatine (3–5 g/day) significantly increases muscle strength and lean mass with resistance training.';
const LUTEIN_PIGMENT = 'Lutein and zeaxanthin are the pigments of the macula, the part of the eye that sees fine detail. Trials show supplements raise macular pigment density.';
const LUTEIN_AREDS = 'In the AREDS trial, a formula containing beta-carotene slowed the progression of macular degeneration. In AREDS2, lutein and zeaxanthin worked as well as beta-carotene, without beta-carotene\'s lung cancer signal in former smokers.';

/**
 * US variants of three supplement cards' text (US-61 AC3), keyed by card id.
 * Only the US product overlay (us-products.ts) reads them: generateSuggestions
 * never emits them, so the plan, chat, agents and the CLI stay the same in
 * every country. No product name here; the product line lives in us-products.ts.
 */
export const US_SUPPLEMENT_DESCRIPTIONS: Readonly<Partial<Record<UsProductCardId, string>>> = {
  // No WHO dementia sentences (a disease outcome beside a named product).
  'supplement-micronutrient-base': discuss(`${BASE_COSMOS} ${MULTIVITAMIN_VIEW_US} ${BASE_K2}`),
  // Strength and lean mass only: no memory sentence.
  'supplement-creatine': discuss(CREATINE_STRENGTH),
  // Macular pigment only: no macular degeneration outcome.
  'supplement-lutein-zeaxanthin': discuss(LUTEIN_PIGMENT),
};

/** Dietary advice for elevated lipids: the lipid-diet card's text. */
const LIPID_DIET_ADVICE = 'Specific foods can lower LDL cholesterol: oats, walnuts, almonds, ground flaxseed, edamame, and replacing butter with extra-virgin olive oil. If you don\'t have IBS or IBD, beans, lentils, chickpeas, and mixed vegetables are also great options. Psyllium husk is a soluble fibre that is well-tolerated even with IBS or IBD; discuss with your doctor whether it fits your routine.';

// Metric-specific aliases for readability
const fmtWeight = (v: number, us: UnitSystem) => fmtMetric('weight', v, us);

/** Join a list the way the plan writes it: "a, b and c". */
export function joinWithAnd(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** A lipid marker at its 2018 AHA/ACC risk-enhancing line (Table 6): ApoB
 *  ≥130 mg/dL, LDL-C ≥160 mg/dL, non-HDL-C ≥190 mg/dL. */
const LIPID_RISK_ENHANCING: Record<LipidMarker['kind'], { line: number; reason: string }> = {
  apoB: { line: APOB_RISK_ENHANCING, reason: 'elevated ApoB' },
  nonHdl: { line: NON_HDL_THRESHOLDS.high, reason: 'elevated non-HDL cholesterol' },
  ldl: { line: LDL_THRESHOLDS.high, reason: 'elevated LDL cholesterol' },
};

/** Whether the weight and diabetes medication cascade is on, and why. */
export interface WeightMedicationTrigger {
  on: boolean;
  /** The raised markers beside the BMI, in the plan's words. Empty when off. */
  reasons: string[];
}

/**
 * The cascade's trigger (US-06 AC6): BMI 25 or more with a raised marker, or
 * an elevated BMI category with a BMI over 28. A healthy waist does not block
 * a raised marker. The plan and the input form both read it, so the form never
 * recommends what the plan does not (US-06 AC5). Pass the validated inputs
 * and the results the plan was computed from.
 */
export function weightMedicationTrigger(inputs: HealthInputs, results: HealthResults): WeightMedicationTrigger {
  const { bmi, waistToHeightRatio: whr } = results;
  if (bmi === undefined || bmi < BMI_THRESHOLDS.overweight) return { on: false, reasons: [] };
  const reasons: string[] = [];
  // A diabetic-range HbA1c is named as such, matching its urgent card (Brad 2026-11-06, US-06 AC6).
  if (inputs.hba1c !== undefined && inputs.hba1c >= HBA1C_THRESHOLDS.prediabetes) {
    reasons.push(inputs.hba1c >= HBA1C_THRESHOLDS.diabetes ? HBA1C_DIABETES_REASON : HBA1C_PREDIABETES_REASON);
  }
  if (inputs.triglycerides !== undefined && inputs.triglycerides >= TRIGLYCERIDES_THRESHOLDS.borderline) reasons.push('elevated triglycerides');
  if (isBpRaised(inputs.systolicBp, inputs.diastolicBp)) reasons.push('elevated blood pressure');
  const lipid = lipidMarkerFor(inputs, results);
  if (lipid && lipid.value >= LIPID_RISK_ENHANCING[lipid.kind].line) reasons.push(LIPID_RISK_ENHANCING[lipid.kind].reason);
  if (whr !== undefined && isWaistToHeightElevated(whr)) reasons.push('elevated waist-to-height ratio');
  return { on: reasons.length > 0 || (isBmiElevated(results.bmiCategory) && bmi > BMI_WEIGHT_MEDICINE_ALONE), reasons };
}

/** "a BMI of {bmi}{ and {reasons}}": the GLP-1 card and the form intro name the trigger's reasons. */
const weightWho = (bmi: number, reasons: string[]) => `a BMI of ${bmi}${reasons.length > 0 ? ` and ${joinWithAnd(reasons)}` : ''}`;

/** The form's weight-medication intro, in the plan's words: the BMI and the
 *  trigger's reasons, as the GLP-1 card names them (US-06 AC5). */
export function weightMedIntro(bmi: number, reasons: string[]): string {
  return weightIntroText(bmi, reasons, weightWho(bmi, reasons));
}

/**
 * Generate personalized health suggestions based on inputs and calculated results.
 *
 * All input values and thresholds are in SI canonical units.
 * The `unitSystem` parameter controls how values are formatted in suggestion text.
 * `now` is the moment screening due dates are measured against (US-31 AC11).
 */
export function generateSuggestions(
  inputs: SuggestionInputs,
  results: HealthResults,
  unitSystem: UnitSystem = 'si',
  medications?: MedicationInputs,
  screenings?: ScreeningInputs,
  unitOverrides?: Partial<Record<MetricType, UnitSystem>>,
  now = new Date(),
): Suggestion[] {
  // Who the plan is for (US-07 AC6): its suggestions, medicines among them,
  // are built for adults. A known age under 18 gets this one card instead.
  if (results.knownMinor) {
    return withEvidence([{
      id: 'adults-only',
      category: 'general',
      priority: 'info',
      title: 'This plan is built for adults',
      description: 'The suggestions here, including medicines to discuss with a doctor, are designed for people aged 18 and over. For anyone younger, talk with their doctor.',
    }]);
  }

  const suggestions: Suggestion[] = [];
  /** Resolve effective unit system for a given metric (per-field override or global default) */
  const us = (metric: MetricType): UnitSystem => unitOverrides?.[metric] ?? unitSystem;
  // An input read from a result printed as a limit shows its bound, never the
  // value the plan graded it with (US-12 AC20).
  const shown = (field: LimitField, metric: MetricType, value: number): string => {
    const limit = limitOf(inputs, field);
    // HbA1c reads on the side of its grade lines (US-07 AC15); any other metric prints as formatValue does.
    return limit ? fmtMetric(metric, limit.bound, us(metric), limit.comparator)
      : `${formatGradedReading(metric, value, us(metric))} ${getDisplayLabel(metric, us(metric))}`;
  };
  /** A checklist line for a test saved as a limit with no graded value: held, not missing (US-12 AC20). */
  const limitLine = (label: string, field: LimitField, metric: MetricType): string[] => {
    const limit = limitOf(inputs, field);
    return limit ? [`\u2753 ${label}: ${shown(field, metric, limit.bound)} \u2014 ${LIMIT_NOT_GRADED}`] : [];
  };
  const bare = (field: LimitField, value: number): string => {
    const limit = limitOf(inputs, field);
    // Lp(a) reads on the side of its grade lines (US-07 AC15).
    return limit ? limitSIText(field, limit) : field === 'lpa' ? formatGradedReading('lpa', value, 'si') : String(Math.round(value));
  };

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
        : { title: 'Measure your blood pressure', description: 'High blood pressure usually causes no symptoms, yet it raises the risk of stroke, heart attack and kidney disease. A simple automated upper-arm cuff at home is all you need. Sit quietly for a few minutes, then add your reading. Dr Brad aims for below 120/80 (130/80 if you\'re frail).' }),
    });
  }

  // === Always-show lifestyle suggestions ===

  // Protein target (core recommendation, adjusted for CKD). Needs sex, as ideal body weight does (US-07 AC8).
  const isCkd = results.eGFR !== undefined && results.eGFR < EGFR_THRESHOLDS.mildlyDecreased;
  if (results.idealBodyWeight !== undefined && results.proteinTarget !== undefined) {
    suggestions.push({
      id: 'protein-target',
      category: 'nutrition',
      priority: 'info',
      title: `Daily protein target: ${results.proteinTarget}g`,
      description: proteinText(isCkd ? 'low' : results.eGFR !== undefined && !limitOf(inputs, 'labEgfr') && getEgfrStatus(results.eGFR) === EGFR_G3A ? 'reduced' : 'standard', results.proteinTarget, fmtWeight(results.idealBodyWeight, us('weight'))),
    });
  }

  // Potassium advice needs a current eGFR of 45 or more: the high-potassium card and the
  // salt substitute line both read this (US-07 AC8, AC13). Damaged kidneys may not clear
  // the extra potassium.
  const potassiumSafe = results.eGFR !== undefined && results.eGFR >= EGFR_THRESHOLDS.mildlyDecreased && !inputs.labEgfrOutdated;

  // Low salt — above the age-dependent BP goal (US-07 AC28); the salt substitute line only when potassiumSafe.
  if (isBpAboveGoal(inputs.systolicBp, inputs.diastolicBp, results.age)) {
    suggestions.push({
      id: 'low-salt',
      category: 'nutrition',
      priority: 'info',
      title: 'Reduce sodium intake',
      description: 'Aim for less than 1,500mg of sodium daily. Most excess sodium comes from processed foods. Reducing sodium can help lower blood pressure.'
        + (potassiumSafe ? ' A potassium-enriched salt substitute can also help cut sodium, but not if you are pregnant, have kidney disease or diabetes, have been told to limit potassium, or take a potassium-sparing diuretic, a potassium supplement, an ACE inhibitor or an ARB, unless your doctor agrees.' : ''),
    });
  }

  // The plan's one lipid marker (ApoB > non-HDL > LDL-c): lipid-diet, the medicine cascade and the
  // Lp(a) checklist all read whether it is at or above its target (US-07 AC5, AC28)
  const lipidMarker = lipidMarkerFor(inputs, results);

  // What every card builder reads, built once; the builders return their cards in today's order.
  const ctx: SuggestionContext = { inputs, results, medications, screenings, now, us, shown, limitLine, bare, lipidMarker };
  const lipids = buildLipidSuggestions(ctx);

  // Fiber — shown to everyone, lipid-diet or not (Brad 2026-11-05)
  suggestions.push({
    id: 'fiber',
    category: 'nutrition',
    priority: 'info',
    title: 'Maximize fiber intake',
    description: 'Aim for 25-35g of fiber daily from whole grains, fruits, and vegetables. Increase gradually to avoid discomfort. If you have IBS or IBD, discuss appropriate fiber levels with your doctor.',
  });

  // High-potassium diet — only when eGFR ≥ 45 (safe kidney function), from an eGFR no newer
  // creatinine has outdated (US-07 AC8): potassium advice errs on the cautious side.
  if (potassiumSafe) {
    suggestions.push({
      id: 'high-potassium',
      category: 'nutrition',
      priority: 'info',
      title: 'Increase potassium-rich foods',
      description: 'Aim for 3,500–5,000mg of potassium daily from fruits, vegetables, and legumes. High potassium intake supports healthy blood pressure and cardiovascular function.',
    });
  }

  // Lipid-lowering diet — specific foods when the plan's lipid marker is at or above its target
  if (lipidMarker?.elevated) {
    suggestions.push({
      id: 'lipid-diet',
      category: 'nutrition',
      priority: 'info',
      title: 'Foods that lower cholesterol',
      description: LIPID_DIET_ADVICE,
    });
  }

  // Triglycerides nutrition advice — diet is first-line treatment for elevated trigs
  if (inputs.triglycerides !== undefined && inputs.triglycerides >= TRIGLYCERIDES_THRESHOLDS.borderline) {
    suggestions.push({
      id: 'trig-nutrition',
      category: 'nutrition',
      priority: 'attention',
      title: 'Reduce triglycerides with diet',
      // US-60: no "limit alcohol" for someone who has said they don't drink.
      description: `Blood triglycerides are very diet-sensitive—improvements can be seen within 2-3 weeks. Key measures: ${inputs.alcohol === 'none' ? '' : 'limit alcohol, '}reduce sugar intake, and reduce total fat and calorie intake.`,
    });
  }

  // Reduce alcohol — when weight is a concern (US-07 AC28) or triglycerides are elevated,
  // unless the person has said they don't drink (US-60)
  if (inputs.alcohol !== 'none' && (
    isBmiElevated(results.bmiCategory) ||
    (inputs.triglycerides !== undefined && inputs.triglycerides >= TRIGLYCERIDES_THRESHOLDS.borderline)
  )) {
    suggestions.push({
      id: REDUCE_ALCOHOL_ID,
      category: 'nutrition',
      priority: 'attention',
      title: 'Reduce alcohol intake',
      description: 'Reduce and ideally completely stop alcohol intake. Alcohol contributes to weight gain, elevated triglycerides, and increased blood pressure.',
    });
  }

  // Exercise — always show
  suggestions.push({
    id: 'exercise',
    category: 'exercise',
    priority: 'info',
    title: 'Regular cardio and resistance training',
    description: 'Aim for at least 150 minutes of moderate cardio, or 75 vigorous, or a mix (vigorous minutes count double), plus 2-3 resistance training sessions per week. This combination supports cardiovascular health, muscle mass, and metabolic function.',
  });

  // Sleep — always show
  suggestions.push({
    id: 'sleep',
    category: 'sleep',
    priority: 'info',
    title: 'Prioritize quality sleep',
    description: 'Aim for 7-9 hours of sleep per night. Maintain a consistent sleep schedule, limit screens before bed, and keep your bedroom cool and dark.',
  });

  // GLP-1 weight management: the cascade when medications are tracked,
  // one standalone suggestion when they are not. Both read one trigger.
  const weightMeds = weightMedicationTrigger(inputs, results);
  if (weightMeds.on) {
    // One text for the cascade's first step and the standalone card.
    const glp1Text = glp1CardText(results.bmi!, weightMeds.reasons, weightWho(results.bmi!, weightMeds.reasons));
    if (!medications) {
      suggestions.push({ id: 'weight-glp1', category: 'medication', priority: 'attention', title: 'Consider discussing a weight management medication with your doctor', description: glp1Text });
    } else {
      // Weight & diabetes medication cascade (GLP-1 → its dose if not recorded → escalate → SGLT2i → Metformin)
      const stepCards: Record<WeightStep, [priority: Suggestion['priority'], title: string, text: string]> = {
        glp1: ['attention', 'Consider discussing a GLP-1 medication with your doctor', glp1Text],
        'glp1-dose': ['attention', 'Add your GLP-1 dose', doseCardText('GLP-1', medications.glp1?.drug === MAX_GLP1_DRUG ? null : 'Tirzepatide')],
        'glp1-increase': ['attention', 'Consider discussing your GLP-1 dose with your doctor', GLP1_INCREASE_TEXT],
        'glp1-switch': ['attention', 'Consider discussing Tirzepatide with your doctor', GLP1_SWITCH_TEXT],
        sglt2i: ['attention', 'Consider discussing an SGLT2 inhibitor with your doctor', sglt2iText(weightMeds.reasons)],
        metformin: ['info', 'Consider discussing Metformin with your doctor', metforminText(weightMeds.reasons)],
      };
      for (const step of weightCascade(medications).suggest) {
        const [priority, title, description] = stepCards[step];
        suggestions.push({ id: `weight-med-${step}`, category: 'medication', priority, title, description });
      }
    }
  }

  // HbA1c suggestions (thresholds in mmol/mol IFCC). A normal HbA1c gets no
  // card: its result row says so (Brad 2026-11-23, US-07 AC18).
  if (inputs.hba1c !== undefined) {
    if (inputs.hba1c >= HBA1C_THRESHOLDS.diabetes) {
      suggestions.push({
        id: 'hba1c-diabetic',
        category: 'bloodwork',
        priority: 'urgent',
        title: 'HbA1c in the diabetes range',
        description: `Your HbA1c of ${shown('hba1c', 'hba1c', inputs.hba1c)} is in the range the ADA calls diabetes. See your doctor to confirm and plan care, including lifestyle changes.`,
      });
    } else if (inputs.hba1c >= HBA1C_THRESHOLDS.prediabetes) {
      suggestions.push({
        id: 'hba1c-prediabetic',
        category: 'bloodwork',
        priority: 'attention',
        title: 'HbA1c in the prediabetes range',
        description: `Your HbA1c of ${shown('hba1c', 'hba1c', inputs.hba1c)} is in the range the ADA calls prediabetes. Consider discussing it with your doctor. Lifestyle changes now can prevent progression to diabetes.`,
      });
    }
  }

  // === Lipid cards: suggestions-lipids.ts ===
  suggestions.push(...lipids.labs);

  // Blood pressure (mmHg — same in both systems)
  if (inputs.systolicBp !== undefined && inputs.diastolicBp !== undefined) {
    const sys = inputs.systolicBp;
    const dia = inputs.diastolicBp;

    // Build conditional lifestyle paragraphs for stage 1 & 2
    const bpExtraParagraphs: string[] = [];
    if (potassiumSafe) {
      bpExtraParagraphs.push('Increase potassium-rich foods (3,500–5,000mg/day).');
    }
    if (weightMeds.on) {
      // The GLP-1 sentence names medicines, so it needs a known adult age (US-07 AC6).
      bpExtraParagraphs.push(`Weight loss is one of the most effective ways to lower blood pressure. Even a 5% reduction can make a meaningful difference.${medicinesShown(results) ? ' GLP-1 medications (Tirzepatide, Semaglutide) can assist with both weight loss and blood pressure reduction.' : ''}`);
    }
    const bpExtra = bpExtraParagraphs.length > 0 ? '\n\n' + bpExtraParagraphs.join('\n\n') : '';

    const tier = bpTier(sys, dia);
    if (tier === 'crisis') {
      suggestions.push({
        id: 'bp-crisis',
        category: 'blood_pressure',
        priority: 'urgent',
        title: BP_TIER_LABEL.crisis,
        description: `Your BP of ${bare('systolicBp', sys)}/${bare('diastolicBp', dia)} mmHg is dangerously high. If you have no symptoms, rest and recheck it after 5 minutes; if it is still ${BP_THRESHOLDS.crisisSys}/${BP_THRESHOLDS.crisisDia} or higher (either number), call your doctor. If you have chest, back or belly pain, shortness of breath, numbness or weakness, a change in vision, difficulty speaking or a sudden severe headache, call your local emergency number (111 in NZ, 000 in Australia, 911 in the US, 999 in the UK).`,
      });
    } else if (tier === 'stage2') {
      suggestions.push({
        id: 'bp-stage2',
        category: 'blood_pressure',
        priority: 'urgent',
        title: BP_TIER_LABEL.stage2,
        description: `Your BP of ${bare('systolicBp', sys)}/${bare('diastolicBp', dia)} mmHg is in the range the ACC/AHA guideline calls stage 2 hypertension. ${medicinesShown(results) ? 'Guidelines typically recommend medication at this level. Discuss it with your doctor.' : 'Discuss treatment with your doctor.'}\n\nLifestyle measures that also help: reduce sodium intake (<1,500mg/day), exercise regularly, and prioritize quality sleep.${bpExtra}`,
      });
    } else if (tier === 'stage1') {
      suggestions.push({
        id: 'bp-stage1',
        category: 'blood_pressure',
        priority: 'attention',
        title: BP_TIER_LABEL.stage1,
        description: `Your BP of ${bare('systolicBp', sys)}/${bare('diastolicBp', dia)} mmHg is in the range the ACC/AHA guideline calls stage 1 hypertension. Consider discussing it with your doctor. ${bpStage1Goal(results.age)}\n\nKey lifestyle measures: reduce sodium intake (<1,500mg/day), exercise regularly (150+ min/week), and prioritize quality sleep (7-9 hours).${bpExtra}`,
      });
    }
  }

  // === Lipid medicine cascade: suggestions-lipids.ts ===
  suggestions.push(...lipids.medicines);

  // === Cancer screening and bone density (DEXA) suggestions: suggestions-screening.ts ===
  suggestions.push(...buildScreeningSuggestions(ctx));

  // === Supplement suggestions (always shown) ===
  // Generic, evidence-based ingredient profiles — no product names, no links.
  // The US product overlay (US-61) adds its blocks on screen, never here.
  suggestions.push(...([
    {
      id: 'supplement-micronutrient-base',
      category: 'supplements',
      priority: 'info',
      title: 'Micronutrient base',
      description: `${BASE_COSMOS} ${BASE_WHO} ${BASE_K2} ${MULTIVITAMIN_VIEW}`,
      ingredients: [
        'Methylated B-complex',
        'Vitamin D3 with K2',
        'Magnesium taurate',
        'Trace minerals in glycinate form',
        'Lutein and zeaxanthin',
        'TMG (trimethylglycine)',
        'Lycopene',
      ],
    },
    {
      id: 'supplement-creatine',
      category: 'supplements',
      priority: 'info',
      title: 'Creatine',
      description: `${CREATINE_STRENGTH} There is also an interesting signal that it may help memory, another possible benefit; formal reviews are mixed, with the clearest benefit in older adults.`,
    },
    {
      id: 'supplement-collagen',
      category: 'supplements',
      priority: 'info',
      title: 'Collagen peptides',
      description: 'Collagen peptides may improve skin hydration and elasticity (Batool 2026).',
    },
    {
      id: 'supplement-lutein-zeaxanthin',
      category: 'supplements',
      priority: 'info',
      title: 'Lutein and zeaxanthin',
      description: `${LUTEIN_PIGMENT} ${LUTEIN_AREDS}`,
    },
    {
      id: 'supplement-tmg',
      category: 'supplements',
      priority: 'info',
      title: 'TMG (trimethylglycine)',
      description: 'TMG lowers blood homocysteine, according to a meta-analysis of randomized trials. Small trials suggest it may improve strength and power.',
    },
    {
      id: 'supplement-omega3',
      category: 'supplements',
      priority: 'info',
      title: 'Omega-3',
      description: 'A meta-analysis found omega-3 (EPA/DHA) reduces cardiovascular events and cardiac death. Dr Brad thinks it is reasonable for adults to consider up to 1 g a day of EPA and DHA combined; atrial fibrillation risk rises slightly at that dose and more above it. If you have atrial fibrillation or take a blood thinner, check with your doctor first. In one trial (VITACOG), B vitamins slowed brain atrophy only with good omega-3 levels; another (FACIT) found the reverse. WHO\'s 2026 guideline recommends against omega-3 supplements to reduce the risk of cognitive decline and dementia in people without a diagnosed deficiency, a strong recommendation based on moderate-certainty evidence. It did not consider the omega-3 analyses of VITACOG or FACIT. It does not address omega-3 for heart health.',
    },
    {
      id: 'supplement-sleep',
      category: 'supplements',
      priority: 'info',
      title: 'Sleep support',
      description: 'An umbrella review of meta-analyses found melatonin may reduce the time taken to fall asleep and may improve sleep quality, with a good safety profile — useful as part of a good sleep-hygiene routine.',
      ingredients: [
        'Low-dose melatonin',
        'Glycine',
        'Magnesium glycinate',
      ],
    },
  ] satisfies Suggestion[]).map((card) => ({ ...card, description: discuss(card.description) })));

  // === Skin health suggestions (adults, like the whole plan) ===
  suggestions.push(
    {
      id: 'skin-moisturizer',
      category: 'skin',
      priority: 'info',
      title: 'Daily moisturizer with ceramides',
      description: 'Use a moisturizer containing ceramides and nicotinamide (vitamin B3) daily. Ceramides restore the skin barrier and reduce wrinkles, while nicotinamide improves hydration and reduces pigmentation.',
      link: 'https://amzn.to/47pGGmj',
    },
    {
      id: 'skin-sunscreen',
      category: 'skin',
      priority: 'info',
      title: 'Daily broad-spectrum sunscreen',
      description: unitSystem === 'conventional'
        ? 'Apply broad-spectrum SPF 50+ sunscreen daily to exposed skin. In the US, CeraVe 100% Mineral Sunscreen SPF 50 is a good option — mineral filters (zinc oxide, titanium dioxide) are FDA-recognized as safe and effective with no systemic absorption.'
        : 'Apply broad-spectrum SPF 50+ sunscreen daily to exposed skin. Beauty of Joseon Relief Sun SPF50+ PA++++ uses newer-generation chemical filters (Tinosorb S, Uvinul A Plus) that are photostable and do not absorb into the bloodstream.',
      link: unitSystem === 'conventional'
        ? 'https://www.amazon.com/Mineral-Sunscreen-Titanium-Dioxide-Sensitive/dp/B07KLY4RYG'
        : 'https://beautyofjoseon.com/products/relief-sun-rice-probiotics',
    },
    {
      id: 'skin-retinoid',
      category: 'skin',
      priority: 'info',
      title: 'Topical retinoid',
      description: RETINOID_TEXT,
    },
    {
      id: 'skin-advanced',
      category: 'skin',
      priority: 'info',
      title: 'Advanced skin treatments',
      description: 'Options for further skin rejuvenation include red light therapy (LED, 630–850nm), fractional laser resurfacing, intense pulsed light (IPL) for pigmentation, and microneedling for collagen induction. Discuss them with your doctor.',
    },
  );

  return withEvidence(applyUnknownAgeMedicineGate(suggestions, results));
}

/** Medicine cards need a known age of 18 or over (US-07 AC6). With no birth
 *  year they give way to one card, where the first of them stood. */
function applyUnknownAgeMedicineGate(suggestions: Suggestion[], results: HealthResults): Suggestion[] {
  const firstMedicine = medicinesShown(results) ? -1 : suggestions.findIndex((s) => s.category === 'medication');
  if (firstMedicine === -1) return suggestions;
  const kept = suggestions.filter((s) => s.category !== 'medication');
  kept.splice(firstMedicine, 0, {
    id: 'add-birth-year',
    category: 'general',
    priority: 'info',
    title: 'Add your birth year',
    description: 'Suggestions about medicines to discuss with your doctor need your age. Add your birth year to see them.',
  });
  return kept;
}

/** Attach clinical evidence (reason, guidelines, references) from evidence.ts. */
function withEvidence(suggestions: Suggestion[]): Suggestion[] {
  for (const s of suggestions) {
    // Direct match first, then prefix match for screening variants (-overdue, -upcoming, -followup); -repeat reads -elevated's (US-06 AC21)
    const evidence = SUGGESTION_EVIDENCE[s.id]
      || SUGGESTION_EVIDENCE[s.id.replace(/-(?:overdue|upcoming|followup)$/, '').replace(/-repeat$/, '-elevated')];
    if (evidence) {
      // Supplement cards already surface the trial summary in their visible
      // `description`, so the "Why this suggestion?" expansion shows only the
      // study citations (references) — no duplicated reason prose. Clinical
      // cards keep the full reason + guidelines + references.
      if (s.category !== 'supplements') {
        s.reason = evidence.reason;
        s.guidelines = evidence.guidelines;
      }
      s.references = evidence.references;
    }
  }

  return suggestions;
}
