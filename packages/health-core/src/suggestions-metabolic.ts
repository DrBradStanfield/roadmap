// The plan's weight, HbA1c and blood pressure cards (untangle lead A2-2), moved verbatim from
// generateSuggestions (suggestions.ts), with the weight medicine trigger the form also reads. The lipid lab
// cards sit between the HbA1c and blood pressure cards in the plan, so the builder returns the two groups apart.
import type { HealthInputs, HealthResults, Suggestion } from './types';
import { MAX_GLP1_DRUG } from './types';
import { BP_TIER_LABEL, bpTier, isBpRaised } from './bp-tier';
import { BMI_THRESHOLDS, BMI_WEIGHT_MEDICINE_ALONE } from './bmi-thresholds';
import { weightCascade, type WeightStep } from './medication-cascades';
import { GLP1_INCREASE_TEXT, GLP1_SWITCH_TEXT, HBA1C_DIABETES_REASON, HBA1C_PREDIABETES_REASON, bpStage1Goal,
  doseCardText, glp1CardText, metforminText, sglt2iText, weightIntroText } from './card-wording';
import {
  HBA1C_THRESHOLDS, LDL_THRESHOLDS, TRIGLYCERIDES_THRESHOLDS, NON_HDL_THRESHOLDS, BP_THRESHOLDS, APOB_RISK_ENHANCING, isWaistToHeightElevated,
} from './units';
import { isBmiElevated, joinWithAnd, medicinesShown, type SuggestionContext } from './suggestions-context';
import { lipidMarkerFor, type LipidMarker } from './suggestions-lipids';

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

/** The metabolic cards, in two groups: `weightAndHba1c` stand after the lifestyle cards, `bloodPressure` after the lipid lab cards. */
export interface MetabolicSuggestions {
  weightAndHba1c: Suggestion[];
  bloodPressure: Suggestion[];
}

export function buildMetabolicSuggestions(ctx: SuggestionContext): MetabolicSuggestions {
  return { weightAndHba1c: weightAndHba1cCards(ctx), bloodPressure: bloodPressureCards(ctx) };
}

/** The weight medicine cards (the cascade, or one card without tracked medicines), then the HbA1c cards. */
function weightAndHba1cCards({ inputs, results, medications, weightMeds, shown }: SuggestionContext): Suggestion[] {
  const suggestions: Suggestion[] = [];

  // GLP-1 weight management: the cascade when medications are tracked,
  // one standalone suggestion when they are not. Both read one trigger.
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

  return suggestions;
}

/** The blood pressure tier cards. */
function bloodPressureCards({ inputs, results, potassiumSafe, weightMeds, bare }: SuggestionContext): Suggestion[] {
  const suggestions: Suggestion[] = [];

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

  return suggestions;
}
