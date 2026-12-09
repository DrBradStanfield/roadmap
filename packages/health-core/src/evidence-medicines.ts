/**
 * Evidence for the medicine cards: the weight and cholesterol medicine steps.
 * evidence.ts joins these maps into SUGGESTION_EVIDENCE in its key order.
 */
import type { SuggestionEvidence, SuggestionReference } from './evidence';
import { GUIDELINES_LIPIDS, REFS_LDL_SAFETY, REFS_LIPID_GUIDELINES, REFS_PESA, REF_ESC_EAS_2019 } from './evidence-flags';

/** The FDA and NICE on statins in pregnancy: med-statin, and every card that carries the on-a-statin
 *  pregnancy sentence (suggestions.ts `onStatinPregnancy`, US-07 AC14). */
const REFS_STATIN_PREGNANCY: SuggestionReference[] = [
  { label: 'FDA 2021 – Statins in pregnancy: strongest warning removed, most patients should still stop', url: 'https://www.fda.gov/drugs/drug-safety-and-availability/fda-requests-removal-strongest-warning-against-using-cholesterol-lowering-statins-during-pregnancy' },
  { label: 'NICE NG238 – Cardiovascular disease: risk assessment and reduction, including lipid modification', url: 'https://www.nice.org.uk/guidance/ng238/chapter/Recommendations' },
];

const REFS_GLP1: SuggestionReference[] = [
  { label: 'Wilding 2021 – Semaglutide for overweight/obesity: STEP 1 trial (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2032183' },
  { label: 'Wilding 2022 – Weight regain after semaglutide withdrawal (Diabetes Obes Metab)', url: 'https://doi.org/10.1111/dom.14725' },
];

/** Where the weight-medication trigger's cholesterol lines come from (Table 6, risk-enhancing factors). */
const REF_CHOLESTEROL_2018: SuggestionReference = {
  label: 'Grundy 2018 – AHA/ACC cholesterol guideline: risk-enhancing factors (Circulation)',
  url: 'https://doi.org/10.1161/CIR.0000000000000625',
};

/** When the plan suggests a weight medication, and how that differs from the guidelines (US-06 AC6). */
const WEIGHT_MED_TRIGGER_NOTE = '\n\nWeight medicines are licensed at a BMI of 30 or more, or 27 or more with a weight-related condition. The Endocrine Society guideline (2015) uses the same lines, names high blood pressure, dyslipidaemia, type 2 diabetes and obstructive sleep apnea as examples, and pairs the medicine with diet, exercise and behaviour change. This plan suggests discussing them at a BMI of 30 or more, above 28 unless your waist is in the healthy range, and from 25 when a marker is raised: HbA1c, blood pressure, triglycerides, cholesterol or waist size. The plan cannot see diagnoses such as sleep apnea, and one raised blood pressure reading is not a diagnosis. The Endocrine Society guideline does not support a BMI below 27, or 27 to 30 without a qualifying condition, and a doctor may not agree to prescribe below the licensed ones. The cholesterol lines (ApoB 130 mg/dL, LDL-C 160 mg/dL, non-HDL-C 190 mg/dL or more) are the risk-enhancing levels in the 2018 AHA/ACC cholesterol guideline, which uses them to guide statin decisions, not weight medication.';

const REFS_SGLT2I: SuggestionReference[] = [
  { label: 'Zinman 2015 – EMPA-REG OUTCOME: empagliflozin CV outcomes (NEJM)', url: 'https://doi.org/10.1056/NEJMoa1504720' },
  { label: 'McMurray 2019 – DAPA-HF: dapagliflozin in heart failure (NEJM)', url: 'https://doi.org/10.1056/NEJMoa1911303' },
  { label: 'Heerspink 2020 – DAPA-CKD: dapagliflozin in chronic kidney disease (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2024816' },
  { label: 'Vaduganathan 2022 – SGLT2 inhibitors in heart failure: meta-analysis of five trials (Lancet)', url: 'https://doi.org/10.1016/S0140-6736(22)01429-5' },
  { label: 'Neuen 2025 – SMART-C: SGLT2 inhibitors and kidney outcomes by GFR and albuminuria (JAMA)', url: 'https://doi.org/10.1001/jama.2025.20834' },
];

/** L2, L3: the 2019 European order and Dr Brad's (US-07 AC23). */
const EZETIMIBE_ORDER = 'The 2019 European guideline adds a non-statin medicine, such as Ezetimibe, when the goal for a person\'s heart risk is not reached on a maximally tolerated statin. Dr Brad suggests Ezetimibe at any statin dose, until the level is below his target.';

/** The weight-medicine guideline: licence lines, examples of weight-related conditions, Rec 3.1 (US-07 AC24). */
const REF_ENDOCRINE_2015: SuggestionReference = { label: 'Apovian 2015 – Pharmacological management of obesity: Endocrine Society guideline (JCEM)', url: 'https://academic.oup.com/jcem/article/100/2/342/2813109' };
/** The statin's own steps: its dose, a higher dose, a more potent statin. */
const GUIDELINES_STATIN_STEPS = ['ESC/EAS 2019', 'BPAC 2021'];

export const WEIGHT_MEDICINE_EVIDENCE: Record<string, SuggestionEvidence> = {
  // ── Weight & Diabetes Medications ──────────────────────────

  'weight-med-glp1': {
    reason: 'GLP-1 receptor agonists like Tirzepatide and Semaglutide have been shown in large randomised trials to produce significant, sustained weight loss alongside improvements in blood sugar, blood pressure, and triglycerides. This plan lists Tirzepatide first because of its dual GIP/GLP-1 mechanism, which may provide greater weight loss. These medications work best alongside diet, exercise, and sleep optimisation.' + WEIGHT_MED_TRIGGER_NOTE,
    guidelines: ['Endocrine Society 2015'],
    references: [...REFS_GLP1, REF_CHOLESTEROL_2018, REF_ENDOCRINE_2015],
  },

  'weight-med-glp1-dose': {
    reason: 'GLP-1 medications are started at a low dose and stepped up gradually; clinical trials used this dose escalation to improve tolerability. Which option to discuss with your doctor next depends on the dose you take now.',
    guidelines: [],
    references: REFS_GLP1,
  },

  'weight-med-glp1-increase': {
    reason: 'GLP-1 medications show a dose-dependent response — higher doses generally produce greater weight loss and metabolic improvement. Clinical trials used a gradual dose-escalation approach to improve tolerability.',
    guidelines: [],
    references: REFS_GLP1,
  },

  'weight-med-glp1-switch': {
    reason: 'Tirzepatide (Mounjaro/Zepbound) works on both GIP and GLP-1 receptors, which may provide greater weight loss than GLP-1-only medications. In clinical trials, Tirzepatide achieved up to 22% body weight loss. In SURMOUNT-5, a head-to-head trial in adults with obesity without diabetes, weight fell by 20.2% on Tirzepatide and 13.7% on Semaglutide over 72 weeks; the trial was open-label and funded by the maker of Tirzepatide.',
    guidelines: [],
    references: [...REFS_GLP1, { label: 'Aronne 2025 – SURMOUNT-5: tirzepatide vs semaglutide for obesity (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2416394' }],
  },

  'weight-med-sglt2i': {
    reason: 'SGLT2 inhibitors (Empagliflozin, Dapagliflozin) work by a different mechanism to GLP-1 medications — they cause the kidneys to excrete excess glucose. Beyond modest weight loss, they provide proven cardiovascular and kidney protection in some populations, making them a valuable addition for metabolic health. The Endocrine Society guideline (2015) suggests against using medicines licensed for other conditions only to lose weight; for weight alone, this step is Dr Brad\'s.',
    guidelines: ['Endocrine Society 2015'],
    references: [...REFS_SGLT2I, REF_ENDOCRINE_2015],
  },

  'weight-med-metformin': {
    reason: 'Metformin has been used for decades to improve blood sugar control. The Diabetes Prevention Program (DPP) trial showed that Metformin reduced the move from prediabetes to diabetes by about a third versus placebo; lifestyle change did more. Extended-release formulations cause fewer gastrointestinal side effects. The Endocrine Society guideline (2015) suggests against using medicines licensed for other conditions only to lose weight; for weight alone, this step is Dr Brad\'s.',
    guidelines: ['ADA Standards of Care', 'Endocrine Society 2015'],
    references: [
      { label: 'ADA – Standards of Medical Care in Diabetes', url: 'https://diabetesjournals.org/care/issue/47/Supplement_1' },
      REF_ENDOCRINE_2015,
      { label: 'Knowler 2002 – Diabetes Prevention Program: lifestyle or metformin & incidence of type 2 diabetes (NEJM)', url: 'https://doi.org/10.1056/NEJMoa012512' },
      { label: 'Lee 2021 – Metformin & mortality in Diabetes Prevention Program (Diabetes Care)', url: 'https://doi.org/10.2337/dc21-1046' },
    ],
  },

  'weight-glp1': {
    reason: 'GLP-1 receptor agonists like Tirzepatide and Semaglutide have been shown in large randomised trials to produce significant weight loss alongside improvements in metabolic health. These medications work best as part of a comprehensive approach including diet, exercise, and sleep.' + WEIGHT_MED_TRIGGER_NOTE,
    guidelines: ['Endocrine Society 2015'],
    references: [...REFS_GLP1, REF_CHOLESTEROL_2018, REF_ENDOCRINE_2015],
  },
};

export const CHOLESTEROL_MEDICINE_EVIDENCE: Record<string, SuggestionEvidence> = {
  // ── Cholesterol Medication Cascade ─────────────────────────

  'med-statin': {
    reason: 'Statins are the cornerstone of cholesterol-lowering therapy. Both the AHA/ACC and ESC/EAS guidelines recommend statins as first-line treatment when lipid levels exceed targets. Statins reduce LDL/ApoB by inhibiting cholesterol synthesis in the liver, and large clinical trials consistently show they reduce cardiovascular events and mortality.\n\nSome doctors use more aggressive on-treatment lipid targets (ApoB below 50 mg/dL, LDL below 55 mg/dL) based on the PESA study, which showed that even young, healthy adults develop subclinical atherosclerosis when exposed to elevated lipids over time. Multiple studies confirm that very low LDL levels are safe.\n\n' + EZETIMIBE_ORDER + '\n\nThe FDA advises most people to stop a statin once they know they are pregnant, and NICE advises stopping 3 months before trying to conceive.',
    guidelines: [...GUIDELINES_LIPIDS],
    references: [
      ...REFS_LIPID_GUIDELINES, ...REFS_PESA, ...REFS_LDL_SAFETY,
      ...REFS_STATIN_PREGNANCY,
    ],
  },

  'med-ezetimibe': {
    reason: 'Ezetimibe works differently from statins — it blocks cholesterol absorption in the intestine. Adding Ezetimibe to a statin typically lowers LDL by an additional 15–20%. Recent evidence shows that starting Ezetimibe early alongside a statin produces better cardiovascular outcomes than adding it later.\n\n' + EZETIMIBE_ORDER + '\n\nIf a statin is not tolerated, this plan suggests discussing a PCSK9 inhibitor first, because the outcome evidence for Ezetimibe on its own is limited, and Ezetimibe after it if your level is still above target.\n\nIts US label says there are not enough data on Ezetimibe in pregnancy to judge the risk.',
    guidelines: [...GUIDELINES_LIPIDS],
    references: [
      ...REFS_LIPID_GUIDELINES,
      { label: 'Leosdottir 2025 – Early vs late ezetimibe initiation (JACC)', url: 'https://doi.org/10.1016/j.jacc.2025.02.007' },
      { label: 'FDA label – Zetia (ezetimibe), 8.1 Pregnancy: insufficient data to evaluate risk (DailyMed)', url: 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=174e45e0-45bb-48b7-9e60-8f6cfc1d22bb' },
      ...REFS_STATIN_PREGNANCY,
    ],
  },

  'med-bempedoic-acid': {
    reason: 'Bempedoic acid (Nexletol) inhibits ATP citrate lyase, lowering cholesterol production via a different pathway than statins. The CLEAR Outcomes trial showed a 13% reduction in major adverse cardiovascular events in statin-intolerant patients. This plan suggests discussing it only if you cannot take a statin and your level is still above target after the PCSK9 inhibitor and Ezetimibe steps (each taken, declined or not tolerated). The combination pill with Ezetimibe (Nexlizet) offers convenience.\n\nIts US label says to stop it when pregnancy is recognized, unless the benefits outweigh the possible risks to the baby.',
    guidelines: ['ACC/AHA 2026', 'ESC/EAS 2019'],
    references: [
      ...REFS_LIPID_GUIDELINES,
      { label: 'Nissen 2023 – CLEAR Outcomes: bempedoic acid in statin-intolerant patients (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2215024' },
      { label: 'FDA label – Nexletol (bempedoic acid), 8.1 Pregnancy: discontinue when pregnancy is recognized (DailyMed)', url: 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=88d06d89-a3da-40b4-b273-8f4f7d56c4c9' },
    ],
  },

  'med-statin-dose': {
    reason: 'Statin strength depends on both the drug and the dose. Doubling a statin dose typically lowers LDL by a further 6–7% (the "rule of 6"), and Rosuvastatin 40mg gives the largest reduction (~63%). Which option to discuss with your doctor next depends on the dose you take now.',
    guidelines: [...GUIDELINES_STATIN_STEPS],
    references: [REF_ESC_EAS_2019, ...REFS_STATIN_PREGNANCY],
  },

  'med-statin-increase': {
    reason: 'Doubling the statin dose typically provides an additional 6–7% LDL reduction (the "rule of 6"). While each dose increase has diminishing returns, the cumulative benefit of reaching lower lipid targets is supported by guidelines and the PESA study evidence.',
    guidelines: [...GUIDELINES_STATIN_STEPS],
    references: [REF_ESC_EAS_2019, ...REFS_STATIN_PREGNANCY],
  },

  'med-statin-switch': {
    reason: 'Different statins vary in potency. Rosuvastatin 40mg provides the highest LDL reduction (~63%), while some other statins max out at lower potencies, so a more potent statin can lower LDL further. The 2019 European guideline adds other medicines when the goal is not reached on a maximally tolerated statin. Suggesting the switch after Ezetimibe is Dr Brad\'s order.',
    guidelines: [...GUIDELINES_STATIN_STEPS],
    references: [REF_ESC_EAS_2019, ...REFS_STATIN_PREGNANCY],
  },

  'med-pcsk9i': {
    reason: 'PCSK9 inhibitors (Evolocumab, Alirocumab) are injectable medications that can lower LDL by an additional 50–60% beyond statins. They are recommended by AHA/ACC and ESC/EAS guidelines when lipid targets are not met with maximally tolerated statin plus Ezetimibe. They also lower Lp(a) by approximately 25–30%.\n\nStatin muscle damage is rare. If it happens, the statin is usually stopped, and a PCSK9 inhibitor is one option to discuss with your doctor. If a statin is not tolerated for any reason, this plan suggests discussing a PCSK9 inhibitor next. If your level is still above target after that step (taken, declined or not tolerated), Ezetimibe comes next; Bempedoic acid last.\n\nTheir US labels say there are not enough data on PCSK9 inhibitors in pregnancy to judge the risk.',
    guidelines: [...GUIDELINES_LIPIDS],
    references: [
      ...REFS_LIPID_GUIDELINES,
      { label: 'FDA label – Repatha (evolocumab), 8.1 Pregnancy: data insufficient to evaluate risk (DailyMed)', url: 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=cd61e902-166d-4aa6-9f3c-a18c1008d07e' },
      { label: 'FDA label – Praluent (alirocumab), 8.1 Pregnancy: data insufficient to evaluate risk (DailyMed)', url: 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=7bcfbac2-e8ac-4569-8edc-bcde3b1fd172' },
      ...REFS_STATIN_PREGNANCY,
    ],
  },
};
