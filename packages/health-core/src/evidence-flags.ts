/**
 * Evidence for the result cards: HbA1c, lipids, Lp(a) and blood pressure readings,
 * and the lipid references the medicine cards share. evidence.ts joins these maps
 * into SUGGESTION_EVIDENCE in its key order.
 */
import type { SuggestionEvidence, SuggestionReference } from './evidence';
import { GUIDELINES_BP, REFS_BP_LIFESTYLE, REFS_BP_TRIALS, REFS_SODIUM } from './evidence-general';

export const REF_ESC_EAS_2019: SuggestionReference = { label: 'Mach 2020 – ESC/EAS Dyslipidaemia Guidelines (Eur Heart J)', url: 'https://doi.org/10.1093/eurheartj/ehz455' };

export const REFS_LIPID_GUIDELINES: SuggestionReference[] = [
  { label: '2026 ACC/AHA Dyslipidemia Guideline (JACC)', url: 'https://doi.org/10.1016/j.jacc.2025.11.016' },
  REF_ESC_EAS_2019,
];

export const REFS_LIPID_EVIDENCE: SuggestionReference[] = [
  ...REFS_LIPID_GUIDELINES,
  { label: 'Borén 2020 – LDL causes atherosclerosis: EAS consensus (Eur Heart J)', url: 'https://doi.org/10.1093/eurheartj/ehz962' },
  { label: 'Sniderman 2019 – ApoB & cardiovascular disease (JAMA Cardiol)', url: 'https://doi.org/10.1001/jamacardio.2019.3780' },
];

export const REFS_PESA: SuggestionReference[] = [
  { label: 'Ibanez 2021 – PESA study: subclinical atherosclerosis progression (JACC)', url: 'https://doi.org/10.1016/j.jacc.2021.05.011' },
];

const REF_EZ_PAVE: SuggestionReference = { label: 'Lee 2026 – Ez-PAVE: LDL target <55 vs <70 mg/dL (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2600283' };

export const REFS_LDL_SAFETY: SuggestionReference[] = [
  { label: 'Karagiannis 2021 – Safety of very low LDL (<30 mg/dL) (Eur Heart J)', url: 'https://doi.org/10.1093/eurheartj/ehaa1080' },
  { label: 'Patti 2023 – Very low LDL intensive lowering: safety & efficacy', url: 'https://doi.org/10.1093/ehjcvp/pvac049' },
  { label: 'Navarese 2018 – LDL lowering & cardiovascular mortality (JAMA)', url: 'https://doi.org/10.1001/jama.2018.2525' },
];

export const REFS_LPA: SuggestionReference[] = [
  { label: '2026 ACC/AHA Dyslipidemia Guideline (JACC)', url: 'https://doi.org/10.1016/j.jacc.2025.11.016' },
  { label: 'Kronenberg 2022 – Lp(a) in cardiovascular disease: EAS consensus (Eur Heart J)', url: 'https://doi.org/10.1093/eurheartj/ehac361' },
];

export const GUIDELINES_LIPIDS = ['ACC/AHA 2026', 'ESC/EAS 2019'];

export const BLOOD_RESULT_EVIDENCE: Record<string, SuggestionEvidence> = {
  // ── Blood Work: HbA1c ─────────────────────────────────────

  'hba1c-diabetic': {
    reason: 'An HbA1c in the range the ADA calls diabetes (≥6.5% / ≥47.5 mmol/mol) indicates sustained high blood sugar levels over the past 2–3 months. Guidelines advise medical management at this level to prevent complications including cardiovascular disease, kidney damage, nerve damage, and vision loss.',
    guidelines: ['ADA Standards of Care'],
    references: [
      { label: 'ADA – Standards of Medical Care in Diabetes', url: 'https://diabetesjournals.org/care/issue/47/Supplement_1' },
    ],
  },

  'hba1c-prediabetic': {
    reason: 'An HbA1c in the range the ADA calls prediabetes (5.7–6.4% / 38.8–47.4 mmol/mol) means your blood sugar is higher than normal but below the diabetes range. This is a critical window — lifestyle changes at this stage can prevent or significantly delay progression to type 2 diabetes.',
    guidelines: ['ADA Standards of Care'],
    references: [
      { label: 'ADA – Standards of Medical Care in Diabetes', url: 'https://diabetesjournals.org/care/issue/47/Supplement_1' },
    ],
  },

  // ── Blood Work: Atherogenic Lipids ─────────────────────────

  'apob-very-high': {
    reason: 'ApoB directly measures the number of atherogenic (artery-clogging) particles in your blood and is considered the most accurate predictor of cardiovascular risk by the European Atherosclerosis Society. Each LDL, VLDL, and Lp(a) particle carries exactly one ApoB molecule, making it a superior marker to LDL cholesterol, which only estimates particle concentration. A very high ApoB indicates significantly elevated cardiovascular risk, and statin therapy is typically recommended. Discuss it with your doctor.\n\nESC/EAS 2019 recommends ApoB below 65 mg/dL for very high risk; based on the Ez-PAVE trial of LDL-C targets and the PESA study, this tool aims lower, for ApoB below 50 mg/dL (0.5 g/L). PESA demonstrated that subclinical atherosclerosis progression is driven by cumulative LDL/ApoB exposure over time, even in young, apparently healthy adults.',
    guidelines: [...GUIDELINES_LIPIDS, 'EAS Consensus'],
    references: [...REFS_LIPID_EVIDENCE, REF_EZ_PAVE, ...REFS_PESA, ...REFS_LDL_SAFETY],
  },

  'apob-high': {
    reason: 'ApoB directly measures the number of atherogenic (artery-clogging) particles in your blood. It is considered a more accurate predictor of cardiovascular risk than LDL cholesterol by the European Atherosclerosis Society. Your level is elevated and lifestyle modifications and/or medication should be discussed with your doctor.\n\nESC/EAS 2019 recommends ApoB below 65 mg/dL for very high risk; based on the Ez-PAVE trial of LDL-C targets and the PESA study, this tool aims lower, for ApoB below 50 mg/dL (0.5 g/L). PESA showed that early ApoB/LDL exposure drives atherosclerosis even in young, healthy adults.',
    guidelines: [...GUIDELINES_LIPIDS, 'EAS Consensus'],
    references: [...REFS_LIPID_EVIDENCE, REF_EZ_PAVE, ...REFS_PESA, ...REFS_LDL_SAFETY],
  },

  'apob-borderline': {
    reason: 'ApoB measures the total number of atherogenic particles in your blood. Guidelines set ApoB goals by heart risk. Dr Brad uses a lower target than those goals, based on the Ez-PAVE trial of LDL-C targets and the PESA study, which showed that cumulative LDL/ApoB exposure drives atherosclerosis even in young, apparently healthy adults. This is why your result shows as borderline rather than normal.',
    guidelines: [...GUIDELINES_LIPIDS, 'EAS Consensus'],
    references: [...REFS_LIPID_EVIDENCE, REF_EZ_PAVE, ...REFS_PESA],
  },

  'ldl-very-high': {
    reason: 'Very high LDL cholesterol may indicate familial hypercholesterolaemia, a genetic condition causing elevated LDL from birth. The AHA/ACC and ESC/EAS guidelines recommend statin therapy at this level. Discuss it with your doctor. A causal relationship between LDL particles and atherosclerosis is well-established through Mendelian randomisation studies and decades of clinical trials.\n\nNote: ApoB is a more accurate marker than LDL cholesterol for cardiovascular risk. If available, ask your doctor about testing ApoB.',
    guidelines: [...GUIDELINES_LIPIDS],
    references: [...REFS_LIPID_EVIDENCE, ...REFS_LDL_SAFETY],
  },

  'ldl-high': {
    reason: 'High LDL cholesterol is a well-established driver of atherosclerosis. The AHA/ACC and ESC/EAS guidelines recommend lifestyle modification and discussion of statin therapy at this level.\n\nNote: ApoB is a more accurate marker than LDL cholesterol for cardiovascular risk. If available, ask your doctor about testing ApoB.',
    guidelines: [...GUIDELINES_LIPIDS],
    references: [...REFS_LIPID_EVIDENCE, ...REFS_LDL_SAFETY],
  },

  'ldl-borderline': {
    reason: 'This level is above the goals guidelines set for people at high and very high heart risk. Some doctors, Dr Brad among them, use lower targets based on the PESA study, which showed that cumulative LDL exposure drives atherosclerosis even in young, apparently healthy adults. LDL is a causal factor in atherosclerosis — the lower, the better over a lifetime of exposure.\n\nNote: ApoB is a more accurate marker than LDL cholesterol. If available, ask your doctor about testing ApoB.',
    guidelines: [...GUIDELINES_LIPIDS],
    references: [...REFS_LIPID_EVIDENCE, ...REFS_PESA],
  },

  'non-hdl-very-high': {
    reason: 'Non-HDL cholesterol captures all atherogenic particles (LDL + VLDL + remnants) and is a better predictor of cardiovascular risk than LDL cholesterol alone. Your level is very high, indicating significantly elevated risk. Guidelines typically recommend treatment with statins and lifestyle modification. Discuss it with your doctor.\n\nNote: ApoB is the most accurate single marker. If available, ask your doctor about testing ApoB.',
    guidelines: [...GUIDELINES_LIPIDS],
    references: REFS_LIPID_EVIDENCE,
  },

  'non-hdl-high': {
    reason: 'Non-HDL cholesterol captures all atherogenic particles (LDL + VLDL + remnants). Your level is high, indicating elevated cardiovascular risk.\n\nNote: ApoB is the most accurate single marker. If available, ask your doctor about testing ApoB.',
    guidelines: [...GUIDELINES_LIPIDS],
    references: REFS_LIPID_EVIDENCE,
  },

  'non-hdl-borderline': {
    reason: 'Non-HDL cholesterol captures all atherogenic particles (LDL + VLDL + remnants). This level is above the goals guidelines set for people at high and very high heart risk. Some doctors, Dr Brad among them, use lower targets based on the PESA study, which showed that cumulative exposure to atherogenic lipids drives atherosclerosis even in young, apparently healthy adults.\n\nNote: ApoB is the most accurate single marker. If available, ask your doctor about testing ApoB.',
    guidelines: [...GUIDELINES_LIPIDS],
    references: [...REFS_LIPID_EVIDENCE, ...REFS_PESA],
  },

  // ── Blood Work: Lp(a) ─────────────────────────────────────

  'lpa-elevated': {
    reason: 'Lp(a) is genetically determined — you are born with a set level that cannot be changed through diet or lifestyle. The 2026 ACC/AHA Dyslipidemia Guideline recommends measuring Lp(a) at least once in all adults (Class I). Elevated Lp(a) is an independent cardiovascular risk factor. Since Lp(a) itself cannot be lowered (yet), the strategy is to aggressively reduce all other modifiable risk factors: lipids, blood pressure, blood sugar, weight, and medications where indicated.',
    guidelines: ['ACC/AHA 2026', 'EAS 2022'],
    references: REFS_LPA,
  },

  'lpa-borderline': {
    reason: 'Your Lp(a) is in the borderline range. Lp(a) is genetically determined and does not change with lifestyle. The 2026 ACC/AHA guideline recommends measuring Lp(a) at least once in all adults. Borderline levels still warrant attention to other cardiovascular risk factors.',
    guidelines: ['ACC/AHA 2026', 'EAS 2022'],
    references: REFS_LPA,
  },

  // ── Blood Work: Other ──────────────────────────────────────

  'total-chol-high': {
    reason: 'Total cholesterol is a broad measure that includes both harmful (LDL, VLDL) and protective (HDL) cholesterol. A high level warrants further investigation with a full lipid panel, ideally including ApoB, to determine which components are elevated.',
    guidelines: [...GUIDELINES_LIPIDS],
    references: REFS_LIPID_GUIDELINES,
  },

  'total-chol-borderline': {
    reason: 'Total cholesterol is a broad measure that includes both harmful and protective cholesterol. A borderline level is worth monitoring. A full lipid panel, ideally including ApoB, provides a more accurate cardiovascular risk picture.',
    guidelines: [...GUIDELINES_LIPIDS],
    references: REFS_LIPID_GUIDELINES,
  },

  'hdl-low': {
    reason: 'Low HDL cholesterol is associated with increased cardiovascular risk. Unlike LDL, HDL is generally considered protective — it helps remove cholesterol from arteries. Regular exercise and healthy fats (olive oil, nuts, avocado) can help raise HDL levels. Weight loss also improves HDL.',
    guidelines: [...GUIDELINES_LIPIDS],
    references: REFS_LIPID_GUIDELINES,
  },

  'trig-very-high': {
    reason: 'Very high triglycerides (≥500 mg/dL / ≥5.65 mmol/L) carry an acute risk of pancreatitis — inflammation of the pancreas that can be life-threatening. This requires immediate medical attention and aggressive dietary intervention (strict alcohol and sugar avoidance, calorie reduction).',
    guidelines: [...GUIDELINES_LIPIDS],
    references: REFS_LIPID_GUIDELINES,
  },
};

export const BP_RESULT_EVIDENCE: Record<string, SuggestionEvidence> = {
  'bp-crisis': {
    reason: 'A blood pressure reading this high (180/120 mmHg or more, on either number) is classified as a hypertensive crisis. The US National Heart, Lung, and Blood Institute advises: with no symptoms, wait 5 minutes and check again, and if it is still this high, call your doctor, who may start or change a medicine. With symptoms such as chest, back or belly pain, shortness of breath, numbness or weakness, a change in vision, trouble speaking or a sudden severe headache, it is an emergency: call your local emergency number. Do not wait to see if it comes down on its own.',
    guidelines: [...GUIDELINES_BP],
    references: [
      { label: 'NHLBI – High blood pressure: symptoms (what to do at 180/120)', url: 'https://www.nhlbi.nih.gov/health/high-blood-pressure/symptoms' },
      ...REFS_BP_LIFESTYLE, ...REFS_BP_TRIALS,
    ],
  },

  'bp-stage2': {
    reason: 'Blood pressure in the stage 2 range (≥140/90 mmHg) significantly increases the risk of heart attack, stroke, kidney disease, and heart failure. At this level, guidelines typically recommend medication alongside lifestyle measures. Discuss it with your doctor.\n\nSome doctors target <120/80 mmHg for adults under 65, based on the SPRINT trial (9,300 participants), which showed that intensive blood pressure lowering to <120 mmHg significantly reduced cardiovascular events and mortality compared to the standard <140 mmHg target. The ESPRIT trial (11,255 participants) confirmed these benefits extend to patients with diabetes and prior stroke.',
    guidelines: [...GUIDELINES_BP, 'SPRINT 2015', 'ESPRIT 2024'],
    references: [...REFS_BP_LIFESTYLE, ...REFS_SODIUM, ...REFS_BP_TRIALS],
  },

  'bp-stage1': {
    reason: 'Blood pressure in the stage 1 range (130–139 systolic or 80–89 diastolic mmHg) is the point at which blood pressure starts to cause meaningful cardiovascular damage over time. Lifestyle measures are the first-line treatment: reduce sodium, increase potassium-rich foods, exercise regularly, prioritise sleep, and manage weight.\n\nSome doctors target <120/80 mmHg for adults under 65. The SPRINT trial showed that targeting <120 mmHg (vs <140 mmHg) reduced cardiovascular events by 25% and all-cause mortality by 27%. The ESPRIT trial extended these findings to a broader population including those with diabetes.',
    guidelines: [...GUIDELINES_BP, 'SPRINT 2015', 'ESPRIT 2024'],
    references: [...REFS_BP_LIFESTYLE, ...REFS_SODIUM, ...REFS_BP_TRIALS],
  },
};
