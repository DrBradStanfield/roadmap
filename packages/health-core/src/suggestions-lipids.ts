// The plan's lipid cards (untangle lead A2-2), moved verbatim from generateSuggestions (suggestions.ts):
// the plan's one lipid marker and its helpers, the ApoB, LDL, non-HDL, Lp(a), total cholesterol, HDL and
// very high triglyceride cards, and the lipid medicine cascade. The blood pressure cards sit between the
// lab cards and the cascade in the plan, so the builder returns the two groups apart.
import type { HealthInputs, HealthResults, Suggestion } from './types';
import { isBpAboveGoal } from './bp-tier';
import { BMI_THRESHOLDS } from './bmi-thresholds';
import { STATIN_DRUGS, shouldSuggestSwitch } from './types';
import { lipidCascade } from './medication-cascades';
import { LIPID_INHERITED, LIPID_VERY_HIGH_RISK, lipidBorderlineText, lipidStepCard, lipidTargetText, lpaLipidTargetNote } from './card-wording';
import { formatLimit, limitOf, type InputLimit } from './lab-limits';
import {
  type UnitSystem, type MetricType, HBA1C_THRESHOLDS, LDL_THRESHOLDS, HDL_THRESHOLDS, TRIGLYCERIDES_THRESHOLDS,
  TOTAL_CHOLESTEROL_THRESHOLDS, NON_HDL_THRESHOLDS, APOB_THRESHOLDS, LIPID_TREATMENT_TARGETS, bpTargetFor, LPA_THRESHOLDS,
} from './units';
import { formatDisplayValue, formatTargetLine, formatGradedValue, getDisplayLabel } from './units-display';
import { fmtMetric, isBmiElevated, medicinesShown, type SuggestionContext } from './suggestions-context';

const fmtHba1c = (v: number, us: UnitSystem) => fmtMetric('hba1c', v, us);
/** A lipid target as a "<X" statement prints it: the first value, at the
 *  display step, that the plan grades at or above it (US-07 AC5). */
const fmtLipidTarget = (metric: MetricType, target: number, us: UnitSystem) =>
  `${formatTargetLine(metric, target, us)} ${getDisplayLabel(metric, us)}`;

/** Resolved lipid marker from the ApoB > non-HDL > LDL-c hierarchy */
export interface LipidMarker {
  kind: 'apoB' | 'nonHdl' | 'ldl';
  label: string;
  value: number;
  /** The on-treatment target: the value should be below it. */
  target: number;
  /** At or above the target (Brad, 2026-09-28: the target itself is above target, US-07 AC5). */
  elevated: boolean;
  /** The marker was printed as a limit that decides (US-12 AC20): shown by its bound. */
  limit?: InputLimit;
}

/** A lipid value at or above its on-treatment target: the target itself is
 *  above target (US-07 AC5). The plan's one marker reads it; the lipid-diet card,
 *  the medicine cascade and the Lp(a) checklist read that marker (US-07 AC28). */
function atOrAboveTarget(value: number | undefined, target: number): boolean {
  return value !== undefined && value >= target;
}

/** Map lipid marker kind to its MetricType for unit resolution and display
 *  (non-HDL shares LDL's units) */
function lipidMarkerMetric(marker: LipidMarker): MetricType {
  return marker.kind === 'apoB' ? 'apob' : 'ldl';
}

/** The marker's value as it prints beside its "<X" target: on the side of X
 *  the plan grades it, whatever unit it was entered in (US-07 AC5). */
function fmtMarkerValue(marker: LipidMarker, us: UnitSystem): string {
  const metric = lipidMarkerMetric(marker);
  const value = marker.limit ? formatLimit(metric, marker.limit, us) : formatGradedValue(metric, marker.value, us, marker.target);
  return `${value} ${getDisplayLabel(metric, us)}`;
}

/** The plan's one lipid marker (ApoB, else non-HDL, else LDL), judged
 *  against its on-treatment target, from the validated inputs and the results
 *  the plan was computed from. Null with no lipid on record. */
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

/** "Your LDL-c is 3.0 mmol/L. Guidelines set goals by heart risk. Dr Brad aims for below 1.4 mmol/L, ..."
 *  The plan's cholesterol cards and the form's cholesterol intro both say it (US-07 AC23). */
export function lipidTargetSentence(marker: LipidMarker, unitFor: (metric: MetricType) => UnitSystem): string {
  const metric = lipidMarkerMetric(marker);
  const u = unitFor(metric);
  return lipidTargetText(marker.kind, marker.label, fmtMarkerValue(marker, u), fmtLipidTarget(metric, marker.target, u));
}

/** The form's cholesterol intro says it after lipidTargetSentence (US-73 AC6, Brad 2026-11-05). */
export const LIPID_MEDS_IN_STEPS = 'In addition to a great diet, cholesterol-lowering medications can be added in steps, each one to discuss with your doctor.';

/** The lipid cards, in two groups: `labs` stand after the HbA1c cards, `medicines` after the blood pressure cards. */
export interface LipidSuggestions {
  labs: Suggestion[];
  medicines: Suggestion[];
}

export function buildLipidSuggestions(ctx: SuggestionContext): LipidSuggestions {
  return { labs: lipidLabCards(ctx), medicines: lipidMedicineCards(ctx) };
}

/** The ApoB, LDL, non-HDL, Lp(a), total cholesterol, HDL and very high triglyceride cards. */
function lipidLabCards({ inputs, results, medications, lipidMarker, us, shown, limitLine, bare }: SuggestionContext): Suggestion[] {
  const suggestions: Suggestion[] = [];

  // === Atherogenic marker hierarchy: ApoB > non-HDL > LDL-c ===
  // Only show the best available marker. ApoB is the gold standard for
  // atherogenic particle burden; non-HDL is next best; LDL-c is fallback.
  const apoB = inputs.apoB, hasApoBData = apoB !== undefined; // locals, so the checks below narrow them
  const nonHdl = results.nonHdlCholesterol, hasNonHdlData = nonHdl !== undefined;

  // Track whether medication cascade will absorb lipid context,
  // so we can suppress standalone atherogenic marker cards and total cholesterol.
  // Only suppress when user has engaged with medication questions (statin status recorded).
  // When medications is {} (no statin decision), show both standalone cards and cascade.
  // With no birth year the cascade is withheld (US-07 AC6), so nothing is absorbed.
  const statinStatusRecorded = medications?.statin?.drug !== undefined;
  const lipidMedCascadeActive = medicinesShown(results) && statinStatusRecorded && (lipidMarker?.elevated ?? false);
  let hasElevatedAtherogenicSuggestion = false;

  // ApoB (top of hierarchy — always shown when available)
  // Suppressed when medication cascade is active (cascade descriptions include specific values)
  // With no birth year (US-07 AC6) the very-high cards suggest no medicine in
  // their own text; their "why" reasons explain the guideline and stay.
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

  // LDL cholesterol — only when ApoB and non-HDL are both unavailable
  if (!hasApoBData && !hasNonHdlData && inputs.ldlC !== undefined && !lipidMedCascadeActive) {
    if (inputs.ldlC >= LDL_THRESHOLDS.veryHigh) {
      hasElevatedAtherogenicSuggestion = true;
      suggestions.push({
        id: 'ldl-very-high',
        category: 'bloodwork',
        priority: 'urgent',
        title: 'Very high LDL cholesterol',
        description: `Your LDL-c of ${shown('ldlC', 'ldl', inputs.ldlC)} is significantly elevated. ${LIPID_INHERITED} ${medicinesShown(results) ? 'Guidelines typically recommend statin therapy at this level. Discuss it with your doctor.' : 'Discuss treatment with your doctor.'}`,
      });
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

  // Non-HDL cholesterol — only when ApoB is unavailable
  // Uses 'ldl' for formatDisplayValue/getDisplayLabel since non-HDL shares the same units (mmol/L / mg/dL)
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

  // === Lp(a) — personalized risk context card ===
  // Lp(a) is genetic and unmodifiable. When elevated, show a personalized
  // checklist of modifiable risk factors showing which are on/off target.
  // A normal Lp(a) gets no card: its result row says so (Brad 2026-11-23, US-07 AC18).
  if (inputs.lpa !== undefined) {
    if (inputs.lpa >= LPA_THRESHOLDS.elevated) {
      const checklist: string[] = [];

      // Lipids (ApoB > non-HDL > LDL hierarchy, using on-treatment targets)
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
        checklist.push(...(limited.length ? limited : ['\u2753 Lipids \u2014 not tested (consider getting ApoB or a lipid panel)']));
      }

      // Blood pressure, against the plan's age-dependent target
      if (inputs.systolicBp !== undefined && inputs.diastolicBp !== undefined) {
        const sysTarget = bpTargetFor(results.age);
        const onTarget = !isBpAboveGoal(inputs.systolicBp, inputs.diastolicBp, results.age);
        checklist.push(`${onTarget ? '\u2705' : '\u26A0\uFE0F'} Blood pressure: ${bare('systolicBp', inputs.systolicBp)}/${bare('diastolicBp', inputs.diastolicBp)} mmHg \u2014 target <${sysTarget}/80`);
      } else {
        // A half saved as a limit shows with its limit, and an exact other half beside it (US-12 AC20).
        const halves = ([['Systolic blood pressure', 'systolicBp', 'systolic_bp'], ['Diastolic blood pressure', 'diastolicBp', 'diastolic_bp']] as const)
          .map(([label, field, metric]) => {
            const value = inputs[field];
            return { limited: !!limitOf(inputs, field), line: value !== undefined ? [`\u2753 ${label}: ${shown(field, metric, value)}`] : limitLine(label, field, metric) };
          });
        checklist.push(...(halves.some((h) => h.limited) ? halves.flatMap((h) => h.line) : ['\u2753 Blood pressure \u2014 not entered']));
      }

      // BMI — consider healthy if <25 or if 25-29.9 with healthy waist-to-height ratio
      if (results.bmi !== undefined) {
        const onTarget = !isBmiElevated(results.bmiCategory);
        checklist.push(`${onTarget ? '\u2705' : '\u26A0\uFE0F'} BMI: ${results.bmi} \u2014 target <${BMI_THRESHOLDS.overweight}, or <${BMI_THRESHOLDS.obese} with a healthy waist-to-height ratio`);
      }

      // HbA1c
      if (inputs.hba1c !== undefined) {
        const onTarget = inputs.hba1c < HBA1C_THRESHOLDS.prediabetes;
        checklist.push(`${onTarget ? '\u2705' : '\u26A0\uFE0F'} HbA1c: ${shown('hba1c', 'hba1c', inputs.hba1c)} \u2014 target <${fmtHba1c(HBA1C_THRESHOLDS.prediabetes, us('hba1c'))}`);
      } else {
        const limited = limitLine('HbA1c', 'hba1c', 'hba1c');
        checklist.push(...(limited.length ? limited : ['\u2753 HbA1c \u2014 not tested']));
      }

      // Medication status (only when medications are tracked). With no birth
      // year (US-07 AC6) the "not started" lines go: they suggest a medicine.
      // What the user takes or did not tolerate stays. The doctor line shows only when
      // a medicine named is not taken (its line is not ✅), US-07 AC32.
      const notStarted = (line: string) => { if (medicinesShown(results)) checklist.push(line); };
      const medsFrom = checklist.length; if (medications) {
        const statinDrug = medications.statin?.drug;
        if (statinDrug && statinDrug !== 'none' && statinDrug !== 'not_tolerated') {
          const name = statinDrug.charAt(0).toUpperCase() + statinDrug.slice(1);
          const doseStr = medications.statin?.dose ? ` ${medications.statin.dose}mg` : '';
          checklist.push(`\u2705 Statin: ${name}${doseStr}`);
        } else if (statinDrug === 'not_tolerated') {
          checklist.push('\u26A0\uFE0F Statin: not tolerated');
        } else {
          notStarted('\u26A0\uFE0F Statin: not started');
        }

        if (medications.ezetimibe === 'yes') {
          checklist.push('\u2705 Ezetimibe: taking');
        } else if (medications.ezetimibe === 'not_tolerated') {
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

  // Total cholesterol — suppress when elevated atherogenic marker or medication cascade
  // provides actionable cholesterol suggestions (avoids redundant info in Foundation)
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

  // HDL cholesterol (thresholds in mmol/L). The line is sex-specific, so no sex, no card (US-07 AC8).
  if (inputs.hdlC !== undefined && inputs.sex) {
    const lowThreshold = inputs.sex === 'male' ? HDL_THRESHOLDS.lowMale : HDL_THRESHOLDS.lowFemale;
    if (inputs.hdlC < lowThreshold) {
      suggestions.push({
        id: 'hdl-low',
        category: 'bloodwork',
        priority: 'attention',
        title: 'Low HDL cholesterol',
        description: `Your HDL of ${shown('hdlC', 'hdl', inputs.hdlC)} is below optimal (${us('hdl') === 'si' ? lowThreshold.toFixed(2) : formatDisplayValue('hdl', lowThreshold, us('hdl'))} ${getDisplayLabel('hdl', us('hdl'))} for ${inputs.sex === 'male' ? 'men' : 'women'}). Exercise and healthy fats can help raise HDL.`,
      });
    }
  }

  // Triglycerides — only show urgent warning for very high (pancreatitis risk)
  // Lower thresholds handled by trig-nutrition suggestion above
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

/** The lipid medicine cascade's cards. */
function lipidMedicineCards({ medications, lipidMarker, us }: SuggestionContext): Suggestion[] {
  const suggestions: Suggestion[] = [];

  // === Medication cascade suggestions ===
  // Only when lipids are at or above on-treatment targets (using resolved hierarchy marker)
  if (medications && lipidMarker?.elevated) {
    const lipidReason = lipidTargetSentence(lipidMarker, us);

    const statinDrug = medications.statin?.drug ?? '';
    const statinDoses = STATIN_DRUGS[statinDrug]?.doses;
    const switchesAtTop = !!statinDoses && shouldSuggestSwitch(statinDrug, statinDoses[statinDoses.length - 1]);
    // Statins and pregnancy (US-07 AC14): the start card says not to start one, and every card for
    // someone already on a statin says when to stop (FDA, NICE NG238 1.5.10), the ezetimibe and
    // PCSK9 inhibitor cards after their own line.
    const onStatinPregnancy = 'The FDA advises most people to stop a statin once they know they are pregnant, and NICE advises stopping 3 months before trying to conceive. Talk to your doctor.';
    // The US labels: bempedoic acid is to be stopped in pregnancy; ezetimibe and the PCSK9 inhibitors lack data
    // (on a statin, the statin line follows).
    const pregnancyUnstudied = 'Not studied enough in pregnancy: talk to your doctor if you are pregnant or planning to be.'
      + (statinDoses ? ` ${onStatinPregnancy}` : '');
    const pregnancy = { onStatin: onStatinPregnancy, unstudied: pregnancyUnstudied };
    // On a statin: statin → ezetimibe → the statin's dose if not recorded, a step up or a PCSK9 inhibitor.
    // Statin not tolerated: PCSK9 inhibitor → ezetimibe → bempedoic acid (US-06 AC20).
    for (const step of lipidCascade(medications).suggest) {
      const [title, text] = lipidStepCard(step, statinDrug, switchesAtTop, pregnancy);
      suggestions.push({ id: `med-${step}`, category: 'medication', priority: 'attention', title, description: `${lipidReason} ${text}` });
    }
  }

  return suggestions;
}
