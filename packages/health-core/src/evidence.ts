/**
 * Evidence data for health suggestions.
 *
 * Maps suggestion IDs to:
 * - reason: Patient-facing explanation of WHY this recommendation is made
 * - guidelines: Short labels for always-visible guideline tags
 * - references: Clickable study/guideline links (DOI or stable URLs)
 *
 * SCREENING VARIANTS: Suggestions with dynamic suffixes (-overdue, -upcoming, -followup)
 * share evidence with their base ID. The attachment code in suggestions.ts handles
 * prefix matching for these.
 *
 * DOI STATUS:
 * - All DOIs verified via web lookup against roadmap_text.html citations
 */
import { SCREENING_EVIDENCE } from './evidence-screening';
import { BMI_THRESHOLDS } from './bmi-thresholds';
import { BP_MEASURE_EVIDENCE, REFS_PROTEIN, SCOPE_AND_LIFESTYLE_EVIDENCE, SUPPLEMENT_AND_SKIN_EVIDENCE, WAIST_EVIDENCE } from './evidence-general';
import { BLOOD_RESULT_EVIDENCE, BP_RESULT_EVIDENCE, REFS_LIPID_EVIDENCE, REFS_LIPID_GUIDELINES, REFS_LPA } from './evidence-flags';
import { CHOLESTEROL_MEDICINE_EVIDENCE, WEIGHT_MEDICINE_EVIDENCE } from './evidence-medicines';

export { US_SUPPLEMENT_REFERENCES } from './evidence-general';

export interface SuggestionReference {
  label: string;
  url: string;
}

export interface SuggestionEvidence {
  reason: string;
  guidelines: string[];
  references: SuggestionReference[];
  /** Use when the card cites a subset of the evidence. */
  cardReferences?: SuggestionReference[];
}

// ============================================================
// Evidence map
// ============================================================

// One map per card family (evidence-general.ts, -flags.ts, -medicines.ts, -screening.ts),
// joined in this order so the key order stays what it was before the split (US-07 AC33).
export const SUGGESTION_EVIDENCE: Record<string, SuggestionEvidence> = {
  ...SCOPE_AND_LIFESTYLE_EVIDENCE,
  ...WEIGHT_MEDICINE_EVIDENCE,
  ...WAIST_EVIDENCE,
  ...BLOOD_RESULT_EVIDENCE,
  ...BP_MEASURE_EVIDENCE,
  ...BP_RESULT_EVIDENCE,
  ...CHOLESTEROL_MEDICINE_EVIDENCE,
  // ── Cancer Screening (evidence-screening.ts) ───────────────
  ...SCREENING_EVIDENCE,
  ...SUPPLEMENT_AND_SKIN_EVIDENCE,
};

// ============================================================
// Stat card evidence (expandable detail for health snapshot cards)
// ============================================================

const REFS_BMI: SuggestionReference[] = [
  { label: 'Global BMI Mortality Collaboration 2016 – BMI & all-cause mortality (Lancet)', url: 'https://doi.org/10.1016/S0140-6736(16)30175-1' },
  { label: 'Ashwell 2012 – WHtR better than BMI for cardiometabolic risk (Obes Rev)', url: 'https://doi.org/10.1111/j.1467-789X.2011.00952.x' },
];

const REFS_EGFR: SuggestionReference[] = [
  { label: 'Inker 2021 – CKD-EPI 2021 race-free eGFR equation (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2102953' },
  { label: 'KDIGO 2024 – Clinical practice guideline for CKD: GFR categories (Kidney Int)', url: 'https://doi.org/10.1016/j.kint.2023.10.018' },
];

const REFS_IBW: SuggestionReference[] = [
  { label: 'Peterson 2016 – Universal equation for ideal body weight (Am J Clin Nutr)', url: 'https://doi.org/10.3945/ajcn.115.121178' },
];

const REFS_WHTR: SuggestionReference[] = [
  { label: 'Ashwell 2012 – WHtR better than BMI for cardiometabolic risk (Obes Rev)', url: 'https://doi.org/10.1111/j.1467-789X.2011.00952.x' },
  { label: 'Browning 2010 – WHtR boundary values: 0.5 as a possible global boundary (Nutr Res Rev)', url: 'https://doi.org/10.1017/S0954422410000144' },
  { label: 'Ashwell 2005 – Six reasons to use waist-to-height ratio (Int J Food Sci Nutr)', url: 'https://doi.org/10.1080/09637480500195066' },
];

/**
 * References roadmap_text.html cites that no suggestion or card uses yet: the metric
 * guides cite them (metric-guides.ts, US-58). Titles as roadmap_text.html gives them.
 * Every DOI here was checked against Crossref (title, journal, first author, year) on 2026-10-26.
 * The DPP prevention and mortality papers support the Metformin guide.
 */
export const GUIDE_REFERENCES: SuggestionReference[] = [
  { label: 'Cannon 2015 – IMPROVE-IT: ezetimibe added to statin therapy after acute coronary syndromes (NEJM)', url: 'https://doi.org/10.1056/NEJMoa1410489' },
  { label: 'He 2022 – GLP-1 receptor agonist use & risk of gallbladder and biliary diseases (JAMA Intern Med)', url: 'https://doi.org/10.1001/jamainternmed.2022.0338' },
  { label: 'Konopka 2019 – Metformin inhibits mitochondrial adaptations to aerobic exercise training in older adults (Aging Cell)', url: 'https://doi.org/10.1111/acel.12880' },
  { label: 'Moreno-Cabanas 2022 – Chronic metformin treatment & training adaptations with hyperglycemia (Obesity)', url: 'https://doi.org/10.1002/oby.23410' },
  { label: 'Knowler 2002 – Diabetes Prevention Program: lifestyle or metformin & incidence of type 2 diabetes (NEJM)', url: 'https://doi.org/10.1056/NEJMoa012512' },
  { label: 'Lee 2021 – Metformin & mortality in Diabetes Prevention Program (Diabetes Care)', url: 'https://doi.org/10.2337/dc21-1046' },
  // The Apple Health guides (US-58 AC7; docs/drafts/live-metric-guides.md, Brad 2026-10-31).
  // DOIs checked against Crossref on 2026-10-30 and 2026-10-31. Apple's pages back only how
  // its devices measure, never a clinical claim (Brad's decision 2).
  { label: 'Zhang 2016 – Resting heart rate & all-cause and cardiovascular mortality: meta-analysis (CMAJ)', url: 'https://doi.org/10.1503/cmaj.150535' },
  { label: 'Aune 2017 – Resting heart rate & cardiovascular disease, cancer and mortality: dose-response meta-analysis (Nutr Metab Cardiovasc Dis)', url: 'https://doi.org/10.1016/j.numecd.2017.04.004' },
  { label: 'Reimers 2018 – Effects of exercise on resting heart rate: meta-analysis of interventional studies (J Clin Med)', url: 'https://doi.org/10.3390/jcm7120503' },
  { label: 'Paluch 2022 – Daily steps & all-cause mortality: meta-analysis of 15 international cohorts (Lancet Public Health)', url: 'https://doi.org/10.1016/S2468-2667(21)00302-9' },
  { label: 'Watson 2015 – Recommended amount of sleep for a healthy adult: AASM and SRS consensus (J Clin Sleep Med)', url: 'https://doi.org/10.5664/jcsm.4758' },
  { label: 'Milanović 2015 – Interval versus continuous training for VO2 max: meta-analysis (Sports Med)', url: 'https://doi.org/10.1007/s40279-015-0365-0' },
  { label: 'Apple 2026 – HealthKit documentation: restingHeartRate (Apple Developer; how the estimate is made)', url: 'https://developer.apple.com/documentation/healthkit/hkquantitytypeidentifier/restingheartrate' },
  { label: 'Apple 2025 – Estimating Sleep Stages from Apple Watch (white paper; how the watch measures)', url: 'https://www.apple.com/health/pdf/Estimating_Sleep_Stages_from_Apple_Watch_Oct_2025.pdf' },
  { label: 'Apple 2026 – Track your cardio fitness levels (Apple Support; what feeds the estimate)', url: 'https://support.apple.com/en-us/108790' },
];

/** Static stat card evidence entries. */
export const STAT_CARD_EVIDENCE: Record<string, SuggestionEvidence> = {
  'apob': {
    reason: 'Apolipoprotein B (ApoB) counts the total number of atherogenic lipoprotein particles in your blood and is the most accurate single predictor of cardiovascular risk — more precise than LDL-cholesterol, which only measures cholesterol content. Each atherogenic particle carries exactly one ApoB molecule. The 2026 ACC/AHA Dyslipidemia Guideline recommends ApoB measurement to assess residual ASCVD risk, with treatment targets based on cardiovascular risk category: below 90 mg/dL for borderline-intermediate risk, below 70 mg/dL for high risk, and below 55 mg/dL for very high risk. ApoB is preferred over LDL-C because it captures all atherogenic particles including VLDL remnants and Lp(a). This tool calls ApoB optimal only below 0.5 g/L (50 mg/dL), Dr Brad\'s target, lower than the goals above.',
    guidelines: ['ACC/AHA 2026', 'ESC/EAS 2019'],
    references: [
      ...REFS_LIPID_GUIDELINES,
      { label: 'Borén 2020 – LDL causes atherosclerosis: EAS consensus (Eur Heart J)', url: 'https://doi.org/10.1093/eurheartj/ehz962' },
      { label: 'Sniderman 2019 – ApoB & cardiovascular disease (JAMA Cardiol)', url: 'https://doi.org/10.1001/jamacardio.2019.3780' },
    ],
  },

  'non-hdl': {
    reason: 'Non-HDL cholesterol (total cholesterol minus HDL) captures all atherogenic lipoproteins. It is the second-best predictor of cardiovascular risk after ApoB. The 2026 ACC/AHA guideline establishes non-HDL-C goals aligned with LDL-C targets (approximately 30 mg/dL higher). This tool calls non-HDL-C optimal only below its on-treatment target of 1.6 mmol/L (62 mg/dL); from there up to Borderline (160 mg/dL) the tile reads "Above optimal". Note: ApoB is the most accurate single marker — if available, ask your doctor about testing ApoB.',
    guidelines: ['ACC/AHA 2026', 'ESC/EAS 2019'],
    references: REFS_LIPID_EVIDENCE,
  },

  'ldl': {
    reason: 'LDL-cholesterol measures the cholesterol carried by low-density lipoproteins. The 2026 ACC/AHA Dyslipidemia Guideline reinstates explicit LDL-C treatment targets based on cardiovascular risk category: below 100 mg/dL for borderline-intermediate risk, below 70 mg/dL for high risk, and below 55 mg/dL for very high risk. This tool calls LDL-C optimal only below its on-treatment target of 1.4 mmol/L (55 mg/dL); from there up to Borderline (130 mg/dL) the tile reads "Above optimal". Note: LDL-C can underestimate risk in people with high triglycerides or metabolic syndrome. ApoB or Non-HDL are preferred when available.',
    guidelines: ['ACC/AHA 2026', 'ESC/EAS 2019'],
    references: REFS_LIPID_EVIDENCE,
  },

  'egfr': {
    reason: 'Estimated glomerular filtration rate (eGFR) measures kidney function. The plan uses the eGFR printed on your lab report when it is from your latest test; otherwise it calculates one with the CKD-EPI 2021 equation (race-free) from your creatinine, age, and sex. Bands: ≥70 Normal, 60-69 Low Normal, 45-59 Mildly to Moderately Decreased (KDIGO G3a), 30-44 Moderately to Severely Decreased (G3b), 15-29 Severely Decreased (G4), below 15 (G5, which KDIGO calls kidney failure). The two bands from 60 up are this tool\'s own: KDIGO 2024 calls 60-89 mildly decreased (G2). An eGFR below 60 sustained for 3+ months is consistent with chronic kidney disease.',
    guidelines: ['KDIGO'],
    references: REFS_EGFR,
  },

  'lpa': {
    reason: 'Lipoprotein(a) is genetically determined — your level is largely set by your DNA and not significantly modifiable by diet or lifestyle. The 2026 ACC/AHA Dyslipidemia Guideline recommends measuring Lp(a) at least once in all adults (Class I recommendation). Levels ≥125 nmol/L are associated with elevated cardiovascular risk. Since Lp(a) itself cannot currently be lowered, the strategy is to aggressively reduce all other modifiable risk factors. A single lifetime measurement is usually sufficient.',
    guidelines: ['ACC/AHA 2026', 'EAS 2022'],
    references: REFS_LPA,
  },

  'whtr': {
    reason: 'Waist-to-height ratio is a simple measure of central adiposity — a ratio ≥0.5 indicates elevated metabolic risk from visceral fat. It is more discriminative than BMI alone because it captures abdominal fat distribution, which is more strongly associated with cardiovascular disease, type 2 diabetes, and metabolic syndrome than overall body weight. The threshold of 0.5 applies regardless of sex, age, or ethnicity.',
    guidelines: ['NICE'],
    references: REFS_WHTR,
  },

  'hba1c': {
    reason: 'HbA1c (glycated haemoglobin) reflects average blood sugar over the past 2–3 months. ADA thresholds: <5.7% (<38.8 mmol/mol) Normal, 5.7–6.4% (38.8–47.4 mmol/mol) Prediabetes range, a critical window where lifestyle change can prevent type 2 diabetes; and ≥6.5% (≥47.5 mmol/mol) Diabetes range, where guidelines advise medical management to prevent cardiovascular, kidney, nerve, and vision complications.',
    guidelines: ['ADA'],
    references: [
      { label: 'ADA – Standards of Medical Care in Diabetes', url: 'https://diabetesjournals.org/care/issue/47/Supplement_1' },
    ],
  },

  // US-56 AC8: the iPhone app's VO2 max bands (display only; table in vo2max-bands.ts).
  'vo2max': {
    reason: 'VO2 max is the most oxygen your body can use during hard exercise, a measure of cardiorespiratory fitness. The bands compare your value with people of your age and sex in the FRIEND registry, cut at its 20th, 50th and 80th percentiles: Low is below the 20th, Below Average up to the 50th, Above Average up to the 80th, and High from the 80th. From age 60, Low uses Apple\'s Low Cardio Fitness alert line (below 18 mL/kg/min for men, 15 for women). Apple uses fixed lines from 60, which it ties to the fitness that independent living may need, so at older ages Low is a functional line rather than a percentile. Apple Watch estimates VO2 max from outdoor walks, runs and hikes; the FRIEND values come from lab treadmill tests.',
    guidelines: [],
    references: [
      { label: 'Kaminsky 2022 – Updated FRIEND reference standards for cardiorespiratory fitness (Mayo Clin Proc)', url: 'https://doi.org/10.1016/j.mayocp.2021.08.020' },
      { label: 'Apple 2021 – Using Apple Watch to Estimate Cardio Fitness with VO2 max (white paper)', url: 'https://www.apple.com/healthcare/docs/site/Using_Apple_Watch_to_Estimate_Cardio_Fitness_with_VO2_max.pdf' },
    ],
  },
};

/** Build IBW stat card evidence with sex-specific detail. */
export function getIbwEvidence(sex: 'male' | 'female'): SuggestionEvidence {
  const bmiTarget = sex === 'male' ? 24 : 22;
  const range = sex === 'male' ? '23-26' : '20-23';
  return {
    reason: `Ideal Body Weight is calculated using the Peterson formula (2016): Ideal Body Weight = 2.2 × BMI_target + 3.5 × BMI_target × (height_m − 1.5). The target BMI is ${bmiTarget} for ${sex}s, derived from large mortality meta-analyses showing this BMI is associated with the lowest all-cause mortality (optimal range: ${range}). Unlike older formulas such as Devine (1974), which over- or underestimate at the short and tall ends, the Peterson formula follows BMI at every height. The app sets a different target BMI for men and women.`,
    guidelines: [],
    references: REFS_IBW,
  };
}

/** Build protein stat card evidence with eGFR-aware detail. */
export function getProteinEvidence(ibwKg: number, proteinRate: number, eGFR?: number): SuggestionEvidence {
  const ckdNote = eGFR !== undefined && eGFR < 45
    ? ' Your protein target is reduced to 1.0g/kg due to kidney function (eGFR < 45 mL/min). High protein intake may accelerate kidney decline in CKD Stage 3b+.'
    : '';
  return {
    reason: `Daily protein target is calculated as ${proteinRate.toFixed(1)}g per kg of ideal body weight (${ibwKg} kg). Higher protein intake (≥1.2g/kg/day) supports muscle protein synthesis and helps preserve lean mass, particularly important for adults over 40. A meta-analysis of 49 studies found that higher protein intake was associated with reduced all-cause mortality.${ckdNote}`,
    guidelines: ['ISSN 2017'],
    references: REFS_PROTEIN,
  };
}

/** Build BMI stat card evidence: at BMI 25–29.9 with no waist on record, it asks for one. */
export function getBmiEvidence(bmi: number, sex: 'male' | 'female', waistToHeightRatio?: number): SuggestionEvidence {
  const range = sex === 'male' ? '23-26' : '20-23';
  // BMI 25–29.9 is the band a healthy waist reclassifies as Normal (getBMICategory)
  const whtrNote = bmi >= BMI_THRESHOLDS.overweight && bmi < BMI_THRESHOLDS.obese && waistToHeightRatio === undefined
    ? '\n\nMeasuring your waist circumference would help refine this — a waist-to-height ratio <0.5 can reclassify Overweight BMI as Normal per AACE 2025.'
    : '';
  const guidelines = whtrNote ? ['AACE 2025'] : [];
  return {
    reason: `Body Mass Index = weight (kg) / height (m)². Sex-specific optimal BMI ranges based on mortality meta-analyses: males 23-26, females 20-23. Your optimal range is ${range}.${whtrNote}`,
    guidelines,
    references: REFS_BMI,
  };
}
