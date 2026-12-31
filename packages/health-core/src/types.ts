import type { InputLimits } from './lab-limits';
import { LUNG_PACK_YEARS, screeningMinAge } from './screening-rules';
import type { AlcoholAnswer } from './profile-codes';
import type { CardFigure } from './library/figures/cards';

export interface HealthInputs {
  heightCm: number;
  weightKg?: number;
  waistCm?: number;
  // Until the person answers, leave out every sex-dependent output.
  sex?: 'male' | 'female';
  birthYear?: number;
  birthMonth?: number;
  hba1c?: number;       // mmol/mol (IFCC)
  ldlC?: number;        // mmol/L
  totalCholesterol?: number; // mmol/L
  hdlC?: number;        // mmol/L
  triglycerides?: number; // mmol/L
  apoB?: number;          // g/L
  creatinine?: number;  // µmol/L
  psa?: number;         // ng/mL (no unit conversion)
  lpa?: number;         // nmol/L (US units display mg/dL)
  systolicBp?: number;  // mmHg
  diastolicBp?: number; // mmHg
  // The lab's printed creatinine eGFR (mL/min/1.73m²). Set only when newer than creatinine or same day.
  labEgfr?: number;
  labEgfrDate?: string; // YYYY-MM-DD
  // A newer creatinine cannot be read yet without sex or age.
  // The lab eGFR still sets the protein target but opens no potassium advice.
  labEgfrOutdated?: true;
  // The newest saved potassium rules out potassium advice.
  highPotassium?: true;
  // Stored as 1=si, 2=conventional in DB.
  unitSystem?: 'si' | 'conventional';
  alcohol?: AlcoholAnswer;
  // Fields printed as limits hold the plan's representative when the limit decides, else nothing.
  limits?: InputLimits;
}

// The calculated eGFR uses the age on the creatinine day (YYYY-MM-DD).
// The day must never travel in a chat context.
export type CreatinineDay = { creatinineDay?: string };

// `pressureOrder` means the newest pair was the wrong way up and both halves were left out.
// Never stored or sent.
export type SuggestionInputs = HealthInputs & CreatinineDay & {
  pressureOrder?: true;
  potassium?: { value: number; recordedAt: string; comparator?: import('./lab-limits').Comparator };
};

export {
  ALCOHOL_ANSWERS, isAlcoholAnswer, SEX_DB, UNIT_SYSTEM_DB, SEXES, isSex, encodeSex, decodeSex, encodeUnitSystem, decodeUnitSystem,
  type AlcoholAnswer,
} from './profile-codes';

export interface HealthResults {
  heightCm: number;
  // Both need sex.
  idealBodyWeight?: number;
  proteinTarget?: number;
  bmi?: number;
  bmiCategory?: string;
  waistToHeightRatio?: number;
  nonHdlCholesterol?: number; // mmol/L
  apoB?: number;              // g/L
  ldlC?: number;              // mmol/L
  eGFR?: number;              // mL/min/1.73m² (CKD-EPI 2021 or the lab's own)
  // Show a limit's bound, never the representative.
  limits?: InputLimits;
  eGFRFromLab?: true;
  lpa?: number;               // nmol/L
  hba1c?: number;             // mmol/mol IFCC
  age?: number;
  // Known age under 18. Every surface withholds adult readings.
  knownMinor?: true;
  suggestions: Suggestion[];
}

// Keys for the US text and references. No product names.
export type UsVariantCardId = 'supplement-micronutrient-base' | 'supplement-creatine' | 'supplement-vitamin-d3-k2'
  | 'supplement-lutein-zeaxanthin' | 'supplement-tmg' | 'supplement-taurine' | 'supplement-lycopene' | 'supplement-omega3';

export interface SuggestionReference {
  label: string;
  url: string;
}

export interface Suggestion {
  readingDate?: string;
  overdueScreening?: { id: string; date: number };
  id: string;
  category: 'nutrition' | 'exercise' | 'bloodwork' | 'blood_pressure' | 'general' | 'sleep' | 'medication' | 'screening' | 'supplements' | 'skin';
  priority: 'info' | 'attention' | 'urgent';
  title: string;
  description: string;
  ingredients?: string[];
  link?: string;
  reason?: string;
  guidelines?: string[];
  references?: SuggestionReference[];
  figure?: CardFigure;
}

export {
  STATIN_DRUGS, STATIN_NAMES, STATIN_POTENCY, MAX_STATIN_POTENCY, getStatinDoses, getCurrentPotency, gradedDose,
  canIncreaseDose, shouldSuggestSwitch, EZETIMIBE_OPTIONS, BEMPEDOIC_ACID_OPTIONS, PCSK9I_OPTIONS,
  GLP1_DRUGS, GLP1_NAMES, MAX_GLP1_DRUG, canIncreaseGlp1Dose, shouldSuggestGlp1Switch,
  SGLT2I_DRUGS, SGLT2I_NAMES, METFORMIN_OPTIONS,
} from './medication-options';
export type {
  EzetimibeValue, BempedoicAcidValue, Pcsk9iValue, MetforminValue,
  StatinInput, Glp1Input, Sglt2iInput, MedicationInputs,
} from './medication-options';

export type ScreeningResult = 'normal' | 'abnormal' | 'awaiting';

export type ScreeningFollowupStatus = 'not_organized' | 'scheduled' | 'completed' | 'agreed_not_having';

// Date fields use YYYY-MM (month precision).
export interface ScreeningInputs {
  colorectalMethod?: 'fit_annual' | 'colonoscopy_10yr' | 'other' | 'not_yet_started';
  colorectalLastDate?: string;
  colorectalResult?: ScreeningResult;
  colorectalFollowupStatus?: ScreeningFollowupStatus;
  colorectalFollowupDate?: string; // YYYY-MM
  // The colonoscopy report's follow-up time in whole years, 1 to 10.
  // Read only while abnormal and completed.
  colorectalFollowupIntervalYears?: number;

  breastFrequency?: 'annual' | 'biennial' | 'not_yet_started';
  breastLastDate?: string;
  breastResult?: ScreeningResult;
  breastFollowupStatus?: ScreeningFollowupStatus;
  breastFollowupDate?: string;

  cervicalMethod?: 'hpv_every_5yr' | 'pap_every_3yr' | 'other' | 'not_yet_started';
  cervicalLastDate?: string;
  cervicalResult?: ScreeningResult;
  cervicalFollowupStatus?: ScreeningFollowupStatus;
  cervicalFollowupDate?: string;

  lungSmokingHistory?: 'never_smoked' | 'former_smoker' | 'current_smoker';
  lungPackYears?: number;
  lungScreening?: 'annual_ldct' | 'not_yet_started';
  lungLastDate?: string;
  lungResult?: ScreeningResult;
  lungFollowupStatus?: ScreeningFollowupStatus;
  lungFollowupDate?: string;

  prostateDiscussion?: 'not_yet' | 'elected_not_to' | 'will_screen';
  prostatePsaValue?: number;
  // Show the printed limit, never `prostatePsaValue`. Derived, never stored.
  prostatePsaLimit?: { comparator: import('./lab-limits').Comparator; bound: number };
  prostatePsaBand?: import('./psa-band').PsaBand;
  prostateLastDate?: string;

  endometrialDiscussion?: 'not_yet' | 'discussed';
  endometrialAbnormalBleeding?: 'no' | 'yes_reported' | 'yes_need_to_report';

  dexaScreening?: 'dexa_scan' | 'not_yet_started';
  dexaLastDate?: string;
  dexaResult?: 'normal' | 'osteopenia' | 'osteoporosis' | 'awaiting';
  dexaFollowupStatus?: ScreeningFollowupStatus;
  dexaFollowupDate?: string;
}

export { SCREENING_INTERVALS, getScreeningNextDueDate } from './followup-due';

// Upload review allows saving a male DEXA scan at 50. The plan suggests it at 70+.
export const SCREENING_MIN_AGE: Record<string, { age: number; sex?: 'male' | 'female' }> = screeningMinAge();

export { LUNG_PACK_YEARS };

export function isScreeningEligible(
  screeningType: string,
  userAge?: number,
  userSex?: 'male' | 'female',
): boolean {
  const rule = SCREENING_MIN_AGE[screeningType];
  if (!rule) return true;
  if (rule.sex && userSex && rule.sex !== userSex) return false;
  if (userAge !== undefined && userAge < rule.age) return false;
  return true;
}


export { POST_FOLLOWUP_INTERVALS, getPostFollowupDueDate } from './followup-due';

export { SCREENING_FOLLOWUP_INFO } from './screening-followup-info';

export interface SupplementOption {
  key: string;
  name: string;
  category: 'featured' | 'cardiovascular' | 'metabolic' | 'bone_health' | 'general';
  defaultDose?: number;
  defaultUnit?: string;
}

export const SUPPLEMENT_OPTIONS: SupplementOption[] = [
  // Keep keys stable to avoid orphaning tracked data in RoadmapFiles.
  // `sleep` tracks a serving of the blend, separate from the three plan cards.
  { key: 'microvitamin', name: 'Daily multivitamin-mineral', category: 'featured', defaultDose: 1, defaultUnit: 'serving' },
  { key: 'creatine', name: 'Creatine', category: 'featured', defaultDose: 5, defaultUnit: 'g' },
  { key: 'collagen', name: 'Collagen peptides', category: 'featured', defaultDose: 10, defaultUnit: 'g' },
  { key: 'omega3', name: 'Omega-3 (EPA/DHA)', category: 'featured', defaultUnit: 'mg' },
  { key: 'sleep', name: 'Sleep support', category: 'featured', defaultDose: 1, defaultUnit: 'serving' },
  { key: 'coq10', name: 'CoQ10', category: 'cardiovascular', defaultUnit: 'mg' },
  { key: 'plant_sterols', name: 'Plant sterols', category: 'cardiovascular', defaultUnit: 'mg' },
  { key: 'red_yeast_rice', name: 'Red yeast rice', category: 'cardiovascular', defaultUnit: 'mg' },
  { key: 'berberine', name: 'Berberine', category: 'cardiovascular', defaultUnit: 'mg' },
  { key: 'niacin', name: 'Niacin', category: 'cardiovascular', defaultUnit: 'mg' },
  { key: 'citrus_bergamot', name: 'Citrus bergamot', category: 'cardiovascular', defaultUnit: 'mg' },
  { key: 'vitamin_d', name: 'Vitamin D', category: 'metabolic', defaultUnit: 'IU' },
  { key: 'magnesium', name: 'Magnesium', category: 'metabolic', defaultUnit: 'mg' },
  { key: 'chromium', name: 'Chromium', category: 'metabolic', defaultUnit: 'mcg' },
  { key: 'alpha_lipoic_acid', name: 'Alpha-lipoic acid', category: 'metabolic', defaultUnit: 'mg' },
  { key: 'calcium', name: 'Calcium', category: 'bone_health', defaultUnit: 'mg' },
  { key: 'vitamin_k2', name: 'Vitamin K2', category: 'bone_health', defaultUnit: 'mcg' },
  { key: 'multivitamin', name: 'Multivitamin', category: 'general' },
  { key: 'iron', name: 'Iron', category: 'general', defaultUnit: 'mg' },
  { key: 'zinc', name: 'Zinc', category: 'general', defaultUnit: 'mg' },
  { key: 'b_complex', name: 'B-complex', category: 'general' },
  { key: 'probiotics', name: 'Probiotics', category: 'general' },
  { key: 'vitamin_d3_k2', name: 'Vitamin D3 and vitamin K2', category: 'general' },
  { key: 'hyaluronic_acid', name: 'Hyaluronic acid', category: 'general' },
  { key: 'lutein_zeaxanthin', name: 'Lutein and zeaxanthin', category: 'general' },
  { key: 'lycopene', name: 'Lycopene', category: 'general' },
  { key: 'tmg', name: 'TMG (trimethylglycine)', category: 'general' },
  { key: 'taurine', name: 'Taurine', category: 'general' },
  { key: 'melatonin', name: 'Melatonin', category: 'general' },
  { key: 'glycine', name: 'Glycine', category: 'general' },
  { key: 'fiber', name: 'Fiber', category: 'general' },
];
