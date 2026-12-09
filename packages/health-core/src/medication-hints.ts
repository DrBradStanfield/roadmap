/**
 * The full form's medication intros and hints (US-06): the neutral intros, the dose and drug hints and the
 * step-up hints. Only the full form (medication-form.ts) reads them; the record profile's plain form shows no
 * intro and no hint (Brad 2026-12-09), so the iPhone's record bundle carries none of these words
 * (ios/engine/engine-inputs.mjs EXCLUDED_INPUTS). Moved out of medication-fields.ts word for word.
 */
export const MEDICATION_HINTS = {
  lipidNeutral: 'Are you currently taking any cholesterol medications? Recording these helps track your health over time. Discuss any you take with your doctor.',
  weightNeutral: 'Are you currently taking any weight or blood sugar medications? Recording these helps track your health over time. Discuss any you take with your doctor.',
  /** A drug field's hint while the plan asks for its dose (US-06 AC8). */
  doseHint: 'Add your dose: what to discuss with your doctor next depends on it.',
  statinHint: 'Guidelines name statins the first medicine to consider when cholesterol stays above target. They reduce cholesterol production in the liver.',
  ezetimibeHint: (lipid: string) => `Ezetimibe works differently — it blocks cholesterol absorption in the intestine, adding ~20% more ${lipid} reduction.`,
  bempedoicAcidHint: 'Bempedoic acid lowers cholesterol production via a different pathway than statins. It is an option when a statin is not tolerated.',
  pcsk9iHint: (lipid: string) => `PCSK9 inhibitors help your body clear ${lipid} from the blood. They can reduce ${lipid} by ~50%.`,
  statinEscalationHint: {
    increase: (lipid: string) => `A higher dose may lower your ${lipid} further. An option to discuss with your doctor.`,
    switch: (lipid: string) => `A more potent statin can provide greater ${lipid} reduction at the same or lower dose. An option to discuss with your doctor.`,
  },
  glp1Hint: 'GLP-1 medications reduce appetite and improve blood sugar control.',
  glp1EscalationHint: {
    increase: 'A higher dose may improve results. An option to discuss with your doctor.',
    switch: 'Tirzepatide targets two hormones (GIP + GLP-1) and may be more effective for weight loss. An option to discuss with your doctor.',
  },
  sglt2iHint: 'SGLT2 inhibitors help your kidneys remove excess glucose and offer additional heart and kidney protection.',
  metforminHint: 'Metformin improves insulin sensitivity. It is well-studied and inexpensive.',
} as const;
