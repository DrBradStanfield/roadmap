import type { HealthInputs, HealthResults, Suggestion } from './types';
import { isBpAboveGoal } from './bp-tier';
import { BMI_THRESHOLDS } from './bmi-thresholds';
import { STATIN_DRUGS, shouldSuggestSwitch } from './types';
import { ezetimibeStatus, lipidCascade } from './medication-cascades';
import { doseFrequency } from './chat-edit-dose';
import { LIPID_INHERITED, LIPID_VERY_HIGH_RISK, lipidBorderlineText, lipidStepCard, lipidTargetText, lpaLipidTargetNote } from './card-wording';
import { formatLimit, limitOf, type InputLimit } from './lab-limits';
import {
  type UnitSystem, type MetricType, HBA1C_THRESHOLDS, LDL_THRESHOLDS, HDL_THRESHOLDS, TRIGLYCERIDES_THRESHOLDS,
  TOTAL_CHOLESTEROL_THRESHOLDS, NON_HDL_THRESHOLDS, APOB_THRESHOLDS, LIPID_TREATMENT_TARGETS, bpTargetFor, LPA_THRESHOLDS,
} from './units';
import { formatDisplayValue, formatTargetLine, formatGradedValue, getDisplayLabel } from './units-display';
import { fmtMetric, isBmiElevated, medicinesShown, type SuggestionContext } from './suggestions-context';

const fmtHba1c = (v: number, us: UnitSystem) => fmtMetric('hba1c', v, us);
// "<X" uses the first display step the plan grades at or above the target.
const fmtLipidTarget = (metric: MetricType, target: number, us: UnitSystem) =>
  `${formatTargetLine(metric, target, us)} ${getDisplayLabel(metric, us)}`;

export interface LipidMarker {
  kind: 'apoB' | 'nonHdl' | 'ldl';
  label: string;
  value: number;
  target: number;
  // Dr Brad counts the target itself as elevated.
  elevated: boolean;
  // Show a limit by its bound.
  limit?: InputLimit;
}

function atOrAboveTarget(value: number | undefined, target: number): boolean {
  return value !== undefined && value >= target;
}

// Non-HDL shares LDL's units (mmol/L or mg/dL).
function lipidMarkerMetric(marker: LipidMarker): MetricType {
  return marker.kind === 'apoB' ? 'apob' : 'ldl';
}

// Keep the displayed value on the side of the target the plan grades it, in either unit.
function fmtMarkerValue(marker: LipidMarker, us: UnitSystem): string {
  const metric = lipidMarkerMetric(marker);
  const value = marker.limit ? formatLimit(metric, marker.limit, us) : formatGradedValue(metric, marker.value, us, marker.target);
  return `${value} ${getDisplayLabel(metric, us)}`;
}

// Use validated inputs and the results computed from them.
export function lipidMarkerFor(
  inputs: Pick<HealthInputs, 'apoB' | 'ldlC' | 'limits'>,
  results: Pick<HealthResults, 'nonHdlCholesterol'>,
): LipidMarker | null {
  const mk = (kind: LipidMarker['kind'], label: string, value: number, target: number, limit?: InputLimit): LipidMarker =>
    ({ kind, label, value, target, elevated: atOrAboveTarget(value, target), ...(limit ? { limit } : {}) });
  const T = LIPID_TREATMENT_TARGETS;
  if (inputs.apoB !== undefined) return mk('apoB', 'ApoB', inputs.apoB, T.apobGl, limitOf(inputs, 'apoB'));
  if (results.nonHdlCholesterol !== undefined) return mk('nonHdl', 'non-HDL cholesterol', results.nonHdlCholesterol, T.nonHdlMmol);
  if (inputs.ldlC !== undefined) return mk('ldl', 'LDL-c', inputs.ldlC, T.ldlMmol, limitOf(inputs, 'ldlC'));
  return null;
}

export function lipidTargetSentence(marker: LipidMarker, unitFor: (metric: MetricType) => UnitSystem): string {
  const metric = lipidMarkerMetric(marker);
  const u = unitFor(metric);
  return lipidTargetText(marker.kind, marker.label, fmtMarkerValue(marker, u), fmtLipidTarget(metric, marker.target, u));
}

export interface LipidSuggestions {
  labs: Suggestion[];
  medicines: Suggestion[];
}

export function buildLipidSuggestions(ctx: SuggestionContext): LipidSuggestions {
  return { labs: lipidLabCards(ctx), medicines: lipidMedicineCards(ctx) };
}

function lipidLabCards({ newerLdl, inputs, results, medications, lipidMarker, us, shown, limitLine, bare }: SuggestionContext): Suggestion[] {
  const suggestions: Suggestion[] = [];

  const apoB = inputs.apoB, hasApoBData = apoB !== undefined;
  const nonHdl = results.nonHdlCholesterol, hasNonHdlData = nonHdl !== undefined;

  const statinDrug = medications?.statin?.drug;
  const takingStatin = statinDrug && statinDrug !== 'none' && statinDrug !== 'not_tolerated';
  const lipidMedCascadeActive = medicinesShown(results) && statinDrug !== undefined && (lipidMarker?.elevated ?? false);
  let hasElevatedAtherogenicSuggestion = false;

  // With no birth year, very-high cards must suggest no medicine in their own text.
  if (hasApoBData && !lipidMedCascadeActive) {
    if (apoB >= APOB_THRESHOLDS.veryHigh) {
      hasElevatedAtherogenicSuggestion = true;
      suggestions.push({
        id: 'apob-very-high',
        category: 'bloodwork',
        priority: 'urgent',
        title: 'Very high ApoB',
        description: `Your ApoB of ${shown('apoB', 'apob', apoB)} is very high. ${LIPID_VERY_HIGH_RISK} ${medicinesShown(results) ? 'Statin therapy and lifestyle changes are typically recommended at this level. Discuss it with your doctor.' : 'Discuss treatment, including lifestyle changes, with your doctor.'}`,
      });
    } else if (apoB >= APOB_THRESHOLDS.high) {
      hasElevatedAtherogenicSuggestion = true;
      suggestions.push({
        id: 'apob-high',
        category: 'bloodwork',
        priority: 'attention',
        title: 'High ApoB',
        description: `Your ApoB of ${shown('apoB', 'apob', apoB)} is elevated. Lifestyle changes and treatment options to reduce cardiovascular risk are typically discussed at this level. Discuss them with your doctor.`,
      });
    } else if (apoB >= APOB_THRESHOLDS.borderline) {
      suggestions.push({
        id: 'apob-borderline',
        category: 'bloodwork',
        priority: 'info',
        title: 'Borderline high ApoB',
        description: lipidBorderlineText('apoB', shown('apoB', 'apob', apoB), fmtLipidTarget('apob', APOB_THRESHOLDS.borderline, us('apob'))),
      });
    }
  }

  const urgentLdl: Suggestion[] = inputs.ldlC === undefined || inputs.ldlC < LDL_THRESHOLDS.veryHigh ? [] : [{
    id: 'ldl-very-high',
    category: 'bloodwork',
    priority: 'urgent',
    title: 'Very high LDL cholesterol',
    description: `Your LDL-c of ${shown('ldlC', 'ldl', inputs.ldlC)} is significantly elevated. ${LIPID_INHERITED} ${medicinesShown(results) && !takingStatin ? 'Guidelines typically recommend statin therapy at this level. Discuss it with your doctor.' : 'Discuss treatment with your doctor.'}`,
  }];
  if (!hasApoBData && !hasNonHdlData && inputs.ldlC !== undefined && !lipidMedCascadeActive) {
    if (urgentLdl.length) {
      hasElevatedAtherogenicSuggestion = true;
      suggestions.push(...urgentLdl);
    } else if (inputs.ldlC >= LDL_THRESHOLDS.high) {
      hasElevatedAtherogenicSuggestion = true;
      suggestions.push({
        id: 'ldl-high',
        category: 'bloodwork',
        priority: 'attention',
        title: 'High LDL cholesterol',
        description: `Your LDL-c of ${shown('ldlC', 'ldl', inputs.ldlC)} is high. Lifestyle changes and medication options are typically discussed at this level. Discuss them with your doctor.`,
      });
    } else if (inputs.ldlC >= LDL_THRESHOLDS.borderline) {
      suggestions.push({
        id: 'ldl-borderline',
        category: 'bloodwork',
        priority: 'info',
        title: 'Borderline high LDL cholesterol',
        description: lipidBorderlineText('ldl', shown('ldlC', 'ldl', inputs.ldlC), fmtLipidTarget('ldl', LIPID_TREATMENT_TARGETS.ldlMmol, us('ldl'))),
      });
    }
  }

  // This extra warning must not suppress the total cholesterol card.
  if (newerLdl) suggestions.push(...urgentLdl);

  if (!hasApoBData && hasNonHdlData && !lipidMedCascadeActive) {
    if (nonHdl >= NON_HDL_THRESHOLDS.veryHigh) {
      hasElevatedAtherogenicSuggestion = true;
      suggestions.push({
        id: 'non-hdl-very-high',
        category: 'bloodwork',
        priority: 'urgent',
        title: 'Very high non-HDL cholesterol',
        description: `Your non-HDL cholesterol of ${formatDisplayValue('ldl', nonHdl, us('ldl'))} ${getDisplayLabel('ldl', us('ldl'))} is very high. This reflects total atherogenic particle burden. ${LIPID_VERY_HIGH_RISK}`,
      });
    } else if (nonHdl >= NON_HDL_THRESHOLDS.high) {
      hasElevatedAtherogenicSuggestion = true;
      suggestions.push({
        id: 'non-hdl-high',
        category: 'bloodwork',
        priority: 'attention',
        title: 'High non-HDL cholesterol',
        description: `Your non-HDL cholesterol of ${formatDisplayValue('ldl', nonHdl, us('ldl'))} ${getDisplayLabel('ldl', us('ldl'))} is high. Lifestyle changes to reduce cardiovascular risk are typically discussed at this level. Discuss them with your doctor.`,
      });
    } else if (nonHdl >= NON_HDL_THRESHOLDS.borderline) {
      suggestions.push({
        id: 'non-hdl-borderline',
        category: 'bloodwork',
        priority: 'info',
        title: 'Borderline high non-HDL cholesterol',
        description: lipidBorderlineText('nonHdl', `${formatDisplayValue('ldl', nonHdl, us('ldl'))} ${getDisplayLabel('ldl', us('ldl'))}`, fmtLipidTarget('ldl', LIPID_TREATMENT_TARGETS.nonHdlMmol, us('ldl'))),
      });
    }
  }

  if (inputs.lpa !== undefined) {
    if (inputs.lpa >= LPA_THRESHOLDS.elevated) {
      const checklist: string[] = [];

      if (lipidMarker) {
        const icon = lipidMarker.elevated ? '\u26A0\uFE0F' : '\u2705';
        const metric = lipidMarkerMetric(lipidMarker);
        const u = us(metric);
        checklist.push(`${icon} ${lipidMarker.label}: ${fmtMarkerValue(lipidMarker, u)} \u2014 target <${fmtLipidTarget(metric, lipidMarker.target, u)}`);
      } else {
        const limited = [
          ...limitLine('ApoB', 'apoB', 'apob'), ...limitLine('LDL-c', 'ldlC', 'ldl'),
          ...limitLine('Total cholesterol', 'totalCholesterol', 'total_cholesterol'), ...limitLine('HDL', 'hdlC', 'hdl'),
        ];
        if (limited.length) checklist.push(...limited);
        else if (inputs.totalCholesterol === undefined || inputs.hdlC === undefined) {
          checklist.push('\u2753 Lipids \u2014 not tested (consider getting ApoB or a lipid panel)');
        }
      }

      if (inputs.systolicBp !== undefined && inputs.diastolicBp !== undefined) {
        const sysTarget = bpTargetFor(results.age);
        const onTarget = !isBpAboveGoal(inputs.systolicBp, inputs.diastolicBp, results.age);
        checklist.push(`${onTarget ? '\u2705' : '\u26A0\uFE0F'} Blood pressure: ${bare('systolicBp', inputs.systolicBp)}/${bare('diastolicBp', inputs.diastolicBp)} mmHg \u2014 target <${sysTarget}/80`);
      } else {
        const halves = ([['Systolic blood pressure', 'systolicBp', 'systolic_bp'], ['Diastolic blood pressure', 'diastolicBp', 'diastolic_bp']] as const)
          .map(([label, field, metric]) => {
            const value = inputs[field];
            return { limited: !!limitOf(inputs, field), line: value !== undefined ? [`\u2753 ${label}: ${shown(field, metric, value)}`] : limitLine(label, field, metric) };
          });
        checklist.push(...(halves.some((h) => h.limited) ? halves.flatMap((h) => h.line) : ['\u2753 Blood pressure \u2014 not entered']));
      }

      if (results.bmi !== undefined) {
        const onTarget = !isBmiElevated(results.bmiCategory);
        checklist.push(`${onTarget ? '\u2705' : '\u26A0\uFE0F'} BMI: ${results.bmi} \u2014 target <${BMI_THRESHOLDS.overweight}, or <${BMI_THRESHOLDS.obese} with a healthy waist-to-height ratio`);
      }

      if (inputs.hba1c !== undefined) {
        const onTarget = inputs.hba1c < HBA1C_THRESHOLDS.prediabetes;
        checklist.push(`${onTarget ? '\u2705' : '\u26A0\uFE0F'} HbA1c: ${shown('hba1c', 'hba1c', inputs.hba1c)} \u2014 target <${fmtHba1c(HBA1C_THRESHOLDS.prediabetes, us('hba1c'))}`);
      } else {
        const limited = limitLine('HbA1c', 'hba1c', 'hba1c');
        checklist.push(...(limited.length ? limited : ['\u2753 HbA1c \u2014 not tested']));
      }

      // With no birth year, omit "not started" lines because they suggest a medicine.
      // What the user takes or did not tolerate stays.
      const notStarted = (line: string) => { if (medicinesShown(results)) checklist.push(line); };
      const medsFrom = checklist.length; if (medications) {
        if (takingStatin) {
          const name = statinDrug.charAt(0).toUpperCase() + statinDrug.slice(1);
          const doseStr = medications.statin?.dose ? ` ${medications.statin.dose}mg` : '';
          checklist.push(`\u2705 Statin: ${name}${doseStr}`);
        } else if (statinDrug === 'not_tolerated') {
          checklist.push('\u26A0\uFE0F Statin: not tolerated');
        } else {
          notStarted('\u26A0\uFE0F Statin: not started');
        }

        const ezetimibe = ezetimibeStatus(medications);
        if (ezetimibe === 'yes') {
          checklist.push('\u2705 Ezetimibe: taking');
        } else if (ezetimibe === 'not_tolerated') {
          checklist.push('\u26A0\uFE0F Ezetimibe: not tolerated');
        } else {
          notStarted('\u26A0\uFE0F Ezetimibe: not started');
        }

        if (medications.pcsk9i === 'yes') {
          checklist.push('\u2705 PCSK9 inhibitor: taking (also lowers Lp(a) ~25\u201330%)');
        } else if (medications.pcsk9i === 'not_tolerated') {
          checklist.push('\u26A0\uFE0F PCSK9 inhibitor: not tolerated');
        } else {
          notStarted('\u26A0\uFE0F PCSK9 inhibitor: not started \u2014 can lower Lp(a) ~25\u201330%');
        }
      }

      suggestions.push({
        id: 'lpa-elevated',
        category: 'bloodwork',
        priority: 'attention',
        title: `Elevated Lp(a): ${bare('lpa', inputs.lpa)} nmol/L`,
        description: `Lp(a) is genetically determined and cannot be changed by diet or lifestyle. With an elevated Lp(a), reducing all other modifiable cardiovascular risk factors is especially important.\n\nYour modifiable risk factors:\n${checklist.join('\n')}${lipidMarker ? `\n\n${lpaLipidTargetNote(lipidMarker.kind, lipidMarker.label)}` : ''}${checklist.slice(medsFrom).some((line) => !line.startsWith('✅')) ? '\n\nConsider discussing these medicines with your doctor.' : ''}`,
      });
    } else if (inputs.lpa >= LPA_THRESHOLDS.normal) {
      suggestions.push({
        id: 'lpa-borderline',
        category: 'bloodwork',
        priority: 'info',
        title: `Borderline Lp(a): ${bare('lpa', inputs.lpa)} nmol/L`,
        description: 'Your Lp(a) is in the borderline range (75\u2013125 nmol/L). Lp(a) is genetically determined and does not change with lifestyle. Continue to optimize other cardiovascular risk factors.',
      });
    }
  }

  if (inputs.totalCholesterol !== undefined && !hasElevatedAtherogenicSuggestion && !lipidMedCascadeActive) {
    if (inputs.totalCholesterol >= TOTAL_CHOLESTEROL_THRESHOLDS.high) {
      suggestions.push({
        id: 'total-chol-high',
        category: 'bloodwork',
        priority: 'attention',
        title: 'High total cholesterol',
        description: `Your total cholesterol of ${shown('totalCholesterol', 'total_cholesterol', inputs.totalCholesterol)} is high. Desirable is <${formatDisplayValue('total_cholesterol', TOTAL_CHOLESTEROL_THRESHOLDS.borderline, us('total_cholesterol'))} ${getDisplayLabel('total_cholesterol', us('total_cholesterol'))}.`,
      });
    } else if (inputs.totalCholesterol >= TOTAL_CHOLESTEROL_THRESHOLDS.borderline) {
      suggestions.push({
        id: 'total-chol-borderline',
        category: 'bloodwork',
        priority: 'info',
        title: 'Borderline high total cholesterol',
        description: `Your total cholesterol of ${shown('totalCholesterol', 'total_cholesterol', inputs.totalCholesterol)} is borderline high. Desirable is <${formatDisplayValue('total_cholesterol', TOTAL_CHOLESTEROL_THRESHOLDS.borderline, us('total_cholesterol'))} ${getDisplayLabel('total_cholesterol', us('total_cholesterol'))}.`,
      });
    }
  }

  // HDL thresholds are in mmol/L.
  if (inputs.hdlC !== undefined && inputs.sex) {
    const lowThreshold = inputs.sex === 'male' ? HDL_THRESHOLDS.lowMale : HDL_THRESHOLDS.lowFemale;
    if (inputs.hdlC < lowThreshold) {
      const value = shown('hdlC', 'hdl', inputs.hdlC);
      // The women's line is 1.2930: beside an HDL that prints as 1.29 it needs one more digit.
      const digits = parseFloat(value) === Number(lowThreshold.toFixed(2)) ? 3 : 2;
      suggestions.push({
        id: 'hdl-low',
        category: 'bloodwork',
        priority: 'attention',
        title: 'Low HDL cholesterol',
        description: `Your HDL of ${value} is below optimal (${us('hdl') === 'si' ? lowThreshold.toFixed(digits) : formatDisplayValue('hdl', lowThreshold, us('hdl'))} ${getDisplayLabel('hdl', us('hdl'))} for ${inputs.sex === 'male' ? 'men' : 'women'}). Exercise and healthy fats can help raise HDL.`,
      });
    }
  }

  if (inputs.triglycerides !== undefined && inputs.triglycerides >= TRIGLYCERIDES_THRESHOLDS.veryHigh) {
    suggestions.push({
      id: 'trig-very-high',
      category: 'bloodwork',
      priority: 'urgent',
      title: 'Very high triglycerides',
      description: `Your triglycerides of ${shown('triglycerides', 'triglycerides', inputs.triglycerides)} are very high, increasing risk of pancreatitis. Guidelines recommend immediate treatment at this level. See your doctor as soon as you can.`,
    });
  }

  return suggestions;
}

function lipidMedicineCards({ medications, lipidMarker, us }: SuggestionContext): Suggestion[] {
  const suggestions: Suggestion[] = [];

  if (medications && lipidMarker?.elevated) {
    const lipidReason = lipidTargetSentence(lipidMarker, us);

    const statinDrug = medications.statin?.drug ?? '';
    const statinDoses = STATIN_DRUGS[statinDrug]?.doses;
    const switchesAtTop = !!statinDoses && shouldSuggestSwitch(statinDrug, statinDoses[statinDoses.length - 1]);
    // Every card for someone already on a statin must say when to stop in pregnancy
    // or before trying to conceive (FDA, NICE NG238 1.5.10).
    const onStatinPregnancy = 'The FDA advises most people to stop a statin once they know they are pregnant, and NICE advises stopping 3 months before trying to conceive. Talk to your doctor.';
    // US labels say to stop bempedoic acid in pregnancy.
    // Ezetimibe and the PCSK9 inhibitors lack pregnancy data.
    const pregnancyUnstudied = 'Not studied enough in pregnancy: talk to your doctor if you are pregnant or planning to be.'
      + (statinDoses ? ` ${onStatinPregnancy}` : '');
    const pregnancy = { onStatin: onStatinPregnancy, unstudied: pregnancyUnstudied };
    const frequency = doseFrequency(medications.dosesAsSaved?.statin);
    for (const step of lipidCascade(medications).suggest) {
      const [title, text] = lipidStepCard(step, statinDrug, switchesAtTop, frequency, pregnancy);
      suggestions.push({ id: `med-${step}`, category: 'medication', priority: 'attention', title, description: `${lipidReason} ${text}` });
    }
  }

  return suggestions;
}
