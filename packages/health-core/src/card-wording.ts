/**
 * Card words that state the published guideline first and label where Dr Brad's
 * view goes further (US-07 AC23 to AC27). Doses, strengths and brand names leave
 * the faces of the cards this file words. Each text is chosen by a predicate the
 * plan already uses, never by a new rule. Card faces stay short and plain; the
 * guideline's detail lives in the card's Sources (evidence.ts).
 */
import type { LipidStep } from './medication-cascades';
import { BMI_THRESHOLDS } from './bmi-thresholds';
import { bpTargetFor } from './units';

// ---------------------------------------------------------------- Lipids (L1, L10, L11)

type LipidKind = 'apoB' | 'nonHdl' | 'ldl';

/** How Dr Brad's lipid target compares with guideline goals: LDL-c's 1.4 mmol/L
 *  equals the very-high-risk goal; ApoB's and non-HDL's are lower than any. */
const lipidTargetVsGuideline = (kind: LipidKind) =>
  kind === 'ldl' ? 'the guideline goal for very high risk' : 'lower than guideline goals';

/** L1: the sentence that opens every cholesterol medicine card and the form's intro. */
export const lipidTargetText = (kind: LipidKind, label: string, value: string, target: string) =>
  `Your ${label} is ${value}. Guidelines set goals by heart risk. Dr Brad aims for below ${target}, ${lipidTargetVsGuideline(kind)}.`;

/** L11: the Lp(a) checklist's note on whose lipid target it shows. */
export const lpaLipidTargetNote = (kind: LipidKind, label: string) =>
  `The ${label} target is Dr Brad's, ${lipidTargetVsGuideline(kind)}.`;

/** L10: the very high lipid cards. */
export const LIPID_VERY_HIGH_RISK = 'Levels like this carry a much higher heart risk.';
export const LIPID_INHERITED = 'Levels this high can be inherited (familial hypercholesterolemia); your doctor can check.';

/** L9: the borderline lipid cards. Non-HDL's band sits far above Dr Brad's target, so it says so. */
export function lipidBorderlineText(kind: LipidKind, value: string, target: string): string {
  switch (kind) {
    case 'apoB': return `Your ApoB of ${value} is borderline against Dr Brad's target of below ${target}, which is lower than guideline goals.`;
    case 'ldl': return `Your LDL-c of ${value} is borderline high. Dr Brad aims for below ${target}, the guideline goal for very high risk.`;
    case 'nonHdl': return `Your non-HDL cholesterol is ${value}. That is well above Dr Brad's goal of below ${target}, which is lower than standard guidelines.`;
  }
}

// ---------------------------------------------------------------- Dose cards (L5)

/** A dose card's text (US-06 AC8): `switchTo` names the next option at the
 *  highest dose; null when the highest dose moves on to the next medicine. */
export function doseCardText(kind: string, switchTo: string | null): string {
  return `Your ${kind} dose isn't recorded. ${switchTo
    ? `The next option to discuss with your doctor, a higher dose or ${switchTo}, depends on it. Add your dose to see which.`
    : 'Add it to see whether a higher dose is an option to discuss with your doctor.'}`;
}

// ---------------------------------------------------------------- Cholesterol medicines (L2 to L4, L6 to L8)

const capitalised = (drug: string) => drug.charAt(0).toUpperCase() + drug.slice(1);

/** Each cholesterol medicine card's title and text, after the L1 sentence. The
 *  pregnancy sentences are ruled words (US-07 AC14), passed in unchanged. The
 *  Ezetimibe card has one text for any statin dose and one for a statin not tolerated. */
export function lipidStepCard(step: LipidStep, statinDrug: string, switchesAtTop: boolean,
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
    case 'statin-dose': return ['Add your statin dose', `${doseCardText('statin', switchesAtTop ? 'a more potent statin' : null)} ${onStatin}`];
    case 'statin-increase': return ['Consider discussing your statin dose with your doctor', `Consider discussing a higher statin dose with your doctor. ${onStatin}`];
    case 'statin-switch': return ['Consider discussing a more potent statin with your doctor',
      `You take the highest dose of ${capitalised(statinDrug)} this plan lists, or close to it. Consider discussing a more potent statin, such as Rosuvastatin, with your doctor. ${onStatin}`];
    case 'pcsk9i': return ['Consider discussing a PCSK9 inhibitor with your doctor', statinDrug === 'not_tolerated'
      ? `When a statin causes side effects, Dr Brad suggests a PCSK9 inhibitor before Ezetimibe. This order is Dr Brad's view. Consider discussing a PCSK9 inhibitor with your doctor. ${unstudied}`
      : `Consider discussing a PCSK9 inhibitor with your doctor. ${unstudied}`];
  }
}

// ---------------------------------------------------------------- Weight medicines (W1, W2, W5, W6)

/** The weight trigger's HbA1c reasons, in the plan's words (US-06 AC6). */
export const HBA1C_DIABETES_REASON = 'an HbA1c in the diabetes range';
export const HBA1C_PREDIABETES_REASON = 'an HbA1c in the prediabetes range';
/** The licence and guideline line for weight medicines with a weight-related condition. */
const BMI_LICENSED_WITH_CONDITION = 27;

/** Which GLP-1 text shows: by BMI alone, unless the HbA1c is in the diabetes range. */
type WeightBand = 'diabetes' | 'from30' | 'from27' | 'from25';
const weightBand = (bmi: number, reasons: string[]): WeightBand =>
  reasons.includes(HBA1C_DIABETES_REASON) ? 'diabetes'
    : bmi >= BMI_THRESHOLDS.obese ? 'from30' : bmi >= BMI_LICENSED_WITH_CONDITION ? 'from27' : 'from25';

/** W1: the GLP-1 card. `who` reads "a BMI of {bmi}{ and {reasons}}". */
export function glp1CardText(bmi: number, reasons: string[], who: string): string {
  switch (weightBand(bmi, reasons)) {
    case 'diabetes': return `With ${who}: Tirzepatide and Semaglutide are approved for type 2 diabetes at any weight. Consider discussing them with your doctor, alongside diet, exercise and sleep.`;
    case 'from30': return `Guidelines consider weight medicines from BMI 30, or 27 with a health condition. With ${who}, consider discussing Tirzepatide or Semaglutide with your doctor, alongside diet, exercise and sleep.`;
    case 'from27': return 'Guidelines consider weight medicines at BMI 27 to 29.9 only with a diagnosed health condition. Dr Brad\'s plan raises them at this BMI, alongside diet, exercise and sleep. Consider discussing Tirzepatide or Semaglutide with your doctor.';
    case 'from25': return `Guidelines usually start weight medicines at BMI 30, or 27 with a health condition. With ${who}, Dr Brad's plan raises them earlier, alongside diet, exercise and sleep. A doctor may not prescribe at this BMI. Consider discussing Tirzepatide or Semaglutide with your doctor.`;
  }
}

/** W2: the form's weight-medicine intro, by the same bands. */
export function weightIntroText(bmi: number, reasons: string[], who: string): string {
  switch (weightBand(bmi, reasons)) {
    case 'diabetes': return `With ${who}, GLP-1 medicines are approved for type 2 diabetes. Ask your doctor.`;
    case 'from30': return `At ${who}, guidelines consider weight medicines. Ask your doctor.`;
    case 'from27': return `At ${who}, guidelines need a diagnosed health condition. Dr Brad raises weight medicines here. Ask your doctor.`;
    case 'from25': return `At ${who}, Dr Brad raises weight medicines earlier than guidelines do. Ask your doctor.`;
  }
}

/** W5: the SGLT2 inhibitor card, by today's HbA1c reason. */
export const sglt2iText = (reasons: string[]) => reasons.includes(HBA1C_DIABETES_REASON)
  ? 'For type 2 diabetes with extra weight, guidelines list SGLT2 medicines, which also help with weight. Consider discussing Empagliflozin or Dapagliflozin with your doctor.'
  : 'SGLT2 medicines are approved for diabetes, heart failure and kidney disease, not weight loss alone. Dr Brad includes them here for their heart and kidney benefits. Consider discussing Empagliflozin or Dapagliflozin with your doctor.';

/** W6: the Metformin card, by today's HbA1c reason. */
export const metforminText = (reasons: string[]) => reasons.includes(HBA1C_DIABETES_REASON)
  ? 'If type 2 diabetes is confirmed, Metformin is a long-used diabetes medicine. Extended-release forms may cause fewer stomach side effects. Consider discussing it with your doctor.'
  : reasons.includes(HBA1C_PREDIABETES_REASON)
    ? 'Guidelines consider Metformin for some people with prediabetes to help prevent type 2 diabetes, and it is also a standard diabetes medicine. Consider discussing Metformin with your doctor.'
    : 'Metformin is a diabetes medicine. For weight alone, including it here is Dr Brad\'s view. Extended-release forms may cause fewer stomach side effects. Consider discussing it with your doctor.';

// ---------------------------------------------------------------- Protein (P1 to P3)

/** The protein card: `kidney` is 'reduced' for an exact eGFR of 45 to 59 (a limit cannot
 *  pick that band), 'low' below 45, where the target drops to 1.0 g per kg. */
export function proteinText(kidney: 'standard' | 'reduced' | 'low', grams: number, weight: string): string {
  if (kidney === 'standard') return `Dr Brad suggests ${grams}g of protein a day, based on your ideal body weight of ${weight}, to support muscle.`;
  const target = kidney === 'low' ? 'Dr Brad lowers his target to' : 'Dr Brad\'s plan suggests';
  return `If you have chronic kidney disease, kidney guidelines suggest less protein. ${target} ${grams}g a day here, based on your ideal weight of ${weight}. Ask your doctor what amount is safe for your kidneys.`;
}

// ---------------------------------------------------------------- Blood pressure (B1, B2)

const BP_GOAL_BY_AGE = 'Dr Brad aims for below 120/80 under 65 and below 130/80 from 65.';
/** B1: the stage 1 card's goal sentence. */
export const bpStage1Goal = (age: number | undefined) => age === undefined
  ? `${BP_GOAL_BY_AGE} Add your birth year to see yours.`
  : `Dr Brad aims for below ${bpTargetFor(age)}/80. Ask your doctor what blood pressure goal is right for you.`;
/** B2: the measure card's goal sentence; from 65 only the 130 half applies. */
export const bpMeasureGoal = (age: number | undefined) => (bpTargetFor(age) === 130 ? 'Dr Brad aims for below 130/80 from 65.' : BP_GOAL_BY_AGE);

// ---------------------------------------------------------------- Multivitamin (K4)

export const MULTIVITAMIN_VIEW = 'Guidelines do not recommend a daily multivitamin for everyone. Taking one is Dr Brad\'s view.';
/** The US product card names neither Dr Brad nor a disease (US-61). */
export const MULTIVITAMIN_VIEW_US = 'This suggestion is not from a guideline.';

// ---------------------------------------------------------------- Weight medicines (W3, W4)

/** W4: the GLP-1 increase card. */
export const GLP1_INCREASE_TEXT = 'Consider discussing a higher dose of your GLP-1 medicine with your doctor, including its pros and cons.';
/** W3: the switch card (SURMOUNT-5 tested Tirzepatide against Semaglutide only). */
export const GLP1_SWITCH_TEXT = 'In a head-to-head trial, people lost more weight on Tirzepatide than on Semaglutide. Consider discussing switching to Tirzepatide with your doctor.';

// ---------------------------------------------------------------- Skin (K1)

export const RETINOID_TEXT = 'Consider discussing a topical retinoid, such as Adapalene or Tretinoin, with your doctor or pharmacist. Retinoids are well studied for skin texture and collagen, and are used at night with daily sunscreen. They must not be used during pregnancy. Tretinoin needs a prescription.';
