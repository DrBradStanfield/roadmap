import type { LipidStep } from './medication-cascades';
import { BMI_THRESHOLDS } from './bmi-thresholds';
import { bpTargetFor } from './units';
export { RETINOID_TEXT, proteinText } from './card-wording-general';

type LipidKind = 'apoB' | 'nonHdl' | 'ldl';

// Dr Brad's LDL-c target of 1.4 mmol/L equals the very-high-risk guideline goal.
const lipidTargetVsGuideline = (kind: LipidKind) =>
  kind === 'ldl' ? 'the guideline goal for very high risk' : 'lower than guideline goals';

export const lipidTargetText = (kind: LipidKind, label: string, value: string, target: string) =>
  `Your ${label} is ${value}. Guidelines set goals by heart risk. Dr Brad aims for below ${target}, ${lipidTargetVsGuideline(kind)}.`;

export const lpaLipidTargetNote = (kind: LipidKind, label: string) =>
  `The ${label} target is Dr Brad's, ${lipidTargetVsGuideline(kind)}.`;

export const LIPID_VERY_HIGH_RISK = 'Levels like this carry a much higher heart risk.';
export const LIPID_INHERITED = 'Levels this high can be inherited (familial hypercholesterolemia); your doctor can check.';

export function lipidBorderlineText(kind: LipidKind, value: string, target: string): string {
  switch (kind) {
    case 'apoB': return `Your ApoB of ${value} is borderline against Dr Brad's target of below ${target}, which is lower than guideline goals.`;
    case 'ldl': return `Your LDL-c of ${value} is borderline high. Dr Brad aims for below ${target}, the guideline goal for very high risk.`;
    case 'nonHdl': return `Your non-HDL cholesterol is ${value}. That is well above Dr Brad's goal of below ${target}, which is lower than standard guidelines.`;
  }
}

// `switchTo` names the next option at the highest dose. Null means moving on to the next medicine.
export function doseCardText(kind: string, switchTo: string | null): string {
  return `Your ${kind} dose isn't recorded. ${switchTo
    ? `The next option to discuss with your doctor, a higher dose or ${switchTo}, depends on it. Add your dose to see which.`
    : 'Add it to see whether a higher dose is an option to discuss with your doctor.'}`;
}

/** For a dose saved in words that are not a known every-day dose (Brad, 2026-12-30). */
export const notDailyDoseText = (medicine: string) =>
  `Your ${medicine} isn't recorded as a daily dose, so this plan can't tell which step comes next. Consider discussing it with your doctor.`;
export const GLP1_DOSE_TITLE = 'Consider discussing your GLP-1 dose with your doctor';
const STATIN_DOSE_TITLE = 'Consider discussing your statin dose with your doctor';

const capitalised = (drug: string) => drug.charAt(0).toUpperCase() + drug.slice(1);

export function lipidStepCard(step: LipidStep, statinDrug: string, switchesAtTop: boolean, frequency: 'multiple' | 'unknown' | 'daily',
  pregnancy: { onStatin: string; unstudied: string }): [title: string, text: string] {
  const { onStatin, unstudied } = pregnancy;
  switch (step) {
    case 'statin': return ['Consider discussing a statin with your doctor',
      'Guidelines name a statin first. Dr Brad suggests a low-dose statin, such as Rosuvastatin. Consider discussing a statin with your doctor. If you are pregnant or planning a pregnancy, talk to your doctor before starting a statin.'];
    case 'ezetimibe': return ['Consider discussing Ezetimibe with your doctor', statinDrug === 'not_tolerated'
      ? `When a statin causes side effects, this order is Dr Brad's: a PCSK9 inhibitor first, then Ezetimibe. Consider discussing Ezetimibe with your doctor. ${unstudied}`
      : `Guidelines usually raise a statin dose first. Dr Brad suggests adding Ezetimibe earlier to reach his lower target. Consider discussing Ezetimibe with your doctor. ${unstudied}`];
    case 'bempedoic-acid': return ['Consider discussing Bempedoic acid with your doctor',
      'Bempedoic acid lowers cholesterol by a different pathway than statins. Consider discussing it with your doctor. Not recommended in pregnancy; talk to your doctor if you are pregnant or planning to be.'];
    case 'statin-dose':
      if (frequency === 'multiple') return [STATIN_DOSE_TITLE, `Your statin is saved as more than one dose a day. Add the total for one day to see this suggestion. ${onStatin}`];
      return frequency === 'unknown' ? [STATIN_DOSE_TITLE, `${notDailyDoseText('statin')} ${onStatin}`]
        : ['Add your statin dose', `${doseCardText('statin', switchesAtTop ? 'a more potent statin' : null)} ${onStatin}`];
    case 'statin-increase': return [STATIN_DOSE_TITLE, `Consider discussing a higher statin dose with your doctor. ${onStatin}`];
    case 'statin-switch': return ['Consider discussing a more potent statin with your doctor',
      `You take the highest dose of ${capitalised(statinDrug)} this plan lists, or close to it. Consider discussing a more potent statin, such as Rosuvastatin, with your doctor. ${onStatin}`];
    case 'pcsk9i': return ['Consider discussing a PCSK9 inhibitor with your doctor', statinDrug === 'not_tolerated'
      ? `When a statin causes side effects, Dr Brad suggests a PCSK9 inhibitor before Ezetimibe. This order is Dr Brad's view. Consider discussing a PCSK9 inhibitor with your doctor. ${unstudied}`
      : `Consider discussing a PCSK9 inhibitor with your doctor. ${unstudied}`];
  }
}

export const HBA1C_DIABETES_REASON = 'an HbA1c in the diabetes range';
export const HBA1C_PREDIABETES_REASON = 'an HbA1c in the prediabetes range';
const BMI_LICENSED_WITH_CONDITION = 27;

type WeightBand = 'diabetes' | 'from30' | 'from27' | 'from25';
const weightBand = (bmi: number, reasons: string[]): WeightBand =>
  reasons.includes(HBA1C_DIABETES_REASON) ? 'diabetes'
    : bmi >= BMI_THRESHOLDS.obese ? 'from30' : bmi >= BMI_LICENSED_WITH_CONDITION ? 'from27' : 'from25';

export function glp1CardText(bmi: number, reasons: string[], who: string): string {
  switch (weightBand(bmi, reasons)) {
    case 'diabetes': return `With ${who}: Tirzepatide and Semaglutide are approved for type 2 diabetes at any weight. Consider discussing them with your doctor, alongside diet, exercise and sleep.`;
    case 'from30': return `Guidelines consider weight medicines from BMI 30, or 27 with a health condition. With ${who}, consider discussing Tirzepatide or Semaglutide with your doctor, alongside diet, exercise and sleep.`;
    case 'from27': return 'Guidelines consider weight medicines at BMI 27 to 29.9 only with a diagnosed health condition. Dr Brad\'s plan raises them at this BMI, alongside diet, exercise and sleep. Consider discussing Tirzepatide or Semaglutide with your doctor.';
    case 'from25': return `Guidelines usually start weight medicines at BMI 30, or 27 with a health condition. With ${who}, Dr Brad's plan raises them earlier, alongside diet, exercise and sleep. A doctor may not prescribe at this BMI. Consider discussing Tirzepatide or Semaglutide with your doctor.`;
  }
}

export const sglt2iText = (reasons: string[]) => reasons.includes(HBA1C_DIABETES_REASON)
  ? 'For type 2 diabetes with extra weight, guidelines list SGLT2 medicines, which also help with weight. Consider discussing Empagliflozin or Dapagliflozin with your doctor.'
  : 'SGLT2 medicines are approved for type 2 diabetes, heart failure and kidney disease, not weight loss alone. Dr Brad includes them here for their heart and kidney benefits. Consider discussing Empagliflozin or Dapagliflozin with your doctor.';

export const bpStage1Goal = (age: number | undefined) => age === undefined
  ? 'Dr Brad aims for below 120/80 under 65 and below 130/80 from 65. Add your birth year to see yours.'
  : `Dr Brad aims for below ${bpTargetFor(age)}/80. Ask your doctor what blood pressure goal is right for you.`;

export const GLP1_INCREASE_TEXT = 'Consider discussing a higher dose of your GLP-1 medicine with your doctor, including its pros and cons.';
/** SURMOUNT-5 tested Tirzepatide against Semaglutide only. */
export const GLP1_SWITCH_TEXT = 'In a head-to-head trial, people lost more weight on Tirzepatide than on Semaglutide. Consider discussing switching to Tirzepatide with your doctor.';
