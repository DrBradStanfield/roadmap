/**
 * US-07 AC23 to AC27: plan cards state the published guideline first and label
 * where Dr Brad's view goes further; doses, strengths and brand names leave the
 * faces of the cards this change words. Card faces are short and plain; the
 * guideline detail is in Sources. Each test reads the card text a caller sees.
 */
import { describe, it, expect } from 'vitest';
import { generateSuggestions, weightMedIntro } from './suggestions';
import { calculateHealthResults, getBMICategory } from './calculations';
import { screeningForm } from './input-form';
import { MEDICATION_TEXT, medicationForm } from './medication-form';
import { lipidMarkerFor, weightMedicationTrigger } from './suggestions';
import { SUGGESTION_EVIDENCE } from './evidence';
import { planSections } from './plan-sections';
import { usProductSections } from './us-products';
import { limitRepresentative } from './lab-limits';
import { toCanonicalValue, type UnitSystem } from './units';
import type { HealthInputs, HealthResults, MedicationInputs, ScreeningInputs, Suggestion } from './types';

const ldlMg = (mg: number) => toCanonicalValue('ldl', mg, 'conventional');
const ENDOCRINE_2015 = 'https://academic.oup.com/jcem/article/100/2/342/2813109';
const USPSTF_2022 = 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/vitamin-supplementation-to-prevent-cvd-and-cancer-preventive-medication';
/** The L1 sentence at LDL-c 3.0 mmol/L, and the ruled pregnancy sentences (US-07 AC14). */
const LDL_3 = 'Your LDL-c is 3.0 mmol/L. Guidelines set goals by heart risk. Dr Brad aims for below 1.4 mmol/L, the guideline goal for very high risk.';
const UNSTUDIED = 'Not studied enough in pregnancy: talk to your doctor if you are pregnant or planning to be.';
const ON_STATIN = 'The FDA advises most people to stop a statin once they know they are pregnant, and NICE advises stopping 3 months before trying to conceive. Talk to your doctor.';
const EZETIMIBE_ORDER = 'The 2019 European guideline adds a non-statin medicine, such as Ezetimibe, when the goal for a person\'s heart risk is not reached on a maximally tolerated statin. Dr Brad suggests Ezetimibe at any statin dose, until the level is below his target.';
const NOW = new Date(Date.UTC(2026, 6, 1, 12));

/** The plan for a 40-year-old man, 175 cm, from raw inputs, as the widget computes it. */
const plan = (inputs: Partial<HealthInputs>, meds?: MedicationInputs, us: UnitSystem = 'si', scr?: ScreeningInputs) =>
  calculateHealthResults({ heightCm: 175, sex: 'male', birthYear: 1986, ...inputs }, us, meds, scr, undefined, NOW).suggestions;
const card = (cards: Suggestion[], id: string) => {
  const found = cards.find((s) => s.id === id);
  if (!found) throw new Error(`no card ${id}; have ${cards.map((s) => s.id).join(', ')}`);
  return found;
};

/** Hand-built results, for exact BMI values. */
function weightPlan(bmi: number, inputs: Partial<HealthInputs> = {}, meds?: MedicationInputs) {
  const results: HealthResults = { heightCm: 175, idealBodyWeight: 73.8, proteinTarget: 89, age: 40, suggestions: [], bmi };
  results.bmiCategory = getBMICategory(bmi, results.waistToHeightRatio);
  return generateSuggestions({ heightCm: 175, sex: 'male', ...inputs }, results, 'si', meds);
}

describe('US-07 AC23: cholesterol cards', () => {
  it('L1: the target sentence labels Dr Brad\'s target, LDL-c as the very-high-risk goal, in both units', () => {
    const si = card(plan({ ldlC: 3.0 }, { statin: { drug: 'none', dose: null } }), 'med-statin').description;
    expect(si.startsWith('Your LDL-c is 3.0 mmol/L. Guidelines set goals by heart risk. Dr Brad aims for below 1.4 mmol/L, the guideline goal for very high risk.')).toBe(true);
    const us = card(plan({ ldlC: ldlMg(116) }, { statin: { drug: 'none', dose: null } }, 'conventional'), 'med-statin').description;
    expect(us.startsWith('Your LDL-c is 116 mg/dL. Guidelines set goals by heart risk. Dr Brad aims for below 55 mg/dL, the guideline goal for very high risk.')).toBe(true);
  });

  it('L1: ApoB and non-HDL targets read lower than guideline goals', () => {
    expect(card(plan({ apoB: 0.9 }, { statin: { drug: 'none', dose: null } }), 'med-statin').description)
      .toMatch(/^Your ApoB is 0\.90 g\/L\. Guidelines set goals by heart risk\. Dr Brad aims for below 0\.50 g\/L, lower than guideline goals\./);
    expect(card(plan({ totalCholesterol: 5.5, hdlC: 1.2 }, { statin: { drug: 'none', dose: null } }, 'conventional'), 'med-statin').description)
      .toMatch(/^Your non-HDL cholesterol is \d+ mg\/dL\. Guidelines set goals by heart risk\. Dr Brad aims for below 62 mg\/dL, lower than guideline goals\./);
  });

  it('L1: the form intro says the same sentence', () => {
    const inputs: HealthInputs = { heightCm: 175, sex: 'male', birthYear: 1986, ldlC: 3.0 };
    const results = calculateHealthResults(inputs, 'si', {});
    const [lipid] = medicationForm({ statin: { drug: 'none', dose: null } }, {
      lipidMarker: lipidMarkerFor(inputs, results), weightMedTrigger: weightMedicationTrigger(inputs, results), bmi: undefined,
      hasLipidInput: true, hasWeightInput: false, unitFor: () => 'si',
    });
    expect(lipid.intro).toMatch(/^Your LDL-c is 3\.0 mmol\/L\. Guidelines set goals by heart risk\. Dr Brad aims for below 1\.4 mmol\/L/);
  });

  it('L2: the statin card names the guideline first and drops the dose', () => {
    expect(card(plan({ ldlC: 3.0 }, { statin: { drug: 'none', dose: null } }), 'med-statin').description)
      .toContain('Guidelines name a statin first. Dr Brad suggests a low-dose statin, such as Rosuvastatin. Consider discussing a statin with your doctor. If you are pregnant or planning a pregnancy, talk to your doctor before starting a statin.');
  });

  it('L2: the statin card face names no other medicine when Ezetimibe is recorded taken or not tolerated', () => {
    for (const ezetimibe of ['yes', 'not_tolerated'] as const) {
      const text = card(plan({ ldlC: 3.0 }, { statin: { drug: 'none', dose: null }, ezetimibe }), 'med-statin').description;
      expect(text, ezetimibe).toContain('Dr Brad suggests a low-dose statin, such as Rosuvastatin. Consider discussing a statin with your doctor.');
      expect(text, ezetimibe).not.toMatch(/Ezetimibe/i);
    }
    expect(SUGGESTION_EVIDENCE['med-statin'].reason).toContain(EZETIMIBE_ORDER);
  });

  it('L4, L6, L7: Bempedoic acid without its brand and with the lipid guidelines; a higher dose; the switch card without "maximum"', () => {
    const bemp = card(plan({ ldlC: 3.0 }, { statin: { drug: 'not_tolerated', dose: null }, pcsk9i: 'no', ezetimibe: 'no' }), 'med-bempedoic-acid');
    expect(bemp.description).toContain('Bempedoic acid lowers cholesterol by a different pathway than statins. Consider discussing it with your doctor. Not recommended in pregnancy');
    expect(bemp.references!.map((r) => r.url)).toEqual(expect.arrayContaining(['https://doi.org/10.1016/j.jacc.2025.11.016', 'https://doi.org/10.1093/eurheartj/ehz455']));
    expect(card(plan({ ldlC: 3.0 }, { statin: { drug: 'rosuvastatin', dose: 10 }, ezetimibe: 'yes' }), 'med-statin-increase').description)
      .toContain('Consider discussing a higher statin dose with your doctor. The FDA advises');
    expect(card(plan({ ldlC: 3.0 }, { statin: { drug: 'atorvastatin', dose: 70 }, ezetimibe: 'yes' }), 'med-statin-switch').description)
      .toContain('You take the highest dose of Atorvastatin this plan lists, or close to it. Consider discussing a more potent statin, such as Rosuvastatin, with your doctor.');
  });

  it('L5: dose cards, both arms, statin and GLP-1 (the switch arm names Tirzepatide)', () => {
    expect(card(plan({ ldlC: 3.0 }, { statin: { drug: 'atorvastatin', dose: null }, ezetimibe: 'yes' }), 'med-statin-dose').description)
      .toContain('Your statin dose isn\'t recorded. The next option to discuss with your doctor, a higher dose or a more potent statin, depends on it. Add your dose to see which.');
    expect(card(plan({ ldlC: 3.0 }, { statin: { drug: 'rosuvastatin', dose: null }, ezetimibe: 'yes' }), 'med-statin-dose').description)
      .toContain('Your statin dose isn\'t recorded. Add it to see whether a higher dose is an option to discuss with your doctor.');
    expect(card(weightPlan(31, {}, { glp1: { drug: 'semaglutide_injection', dose: null } }), 'weight-med-glp1-dose').description)
      .toBe('Your GLP-1 dose isn\'t recorded. The next option to discuss with your doctor, a higher dose or Tirzepatide, depends on it. Add your dose to see which.');
    expect(card(weightPlan(31, {}, { glp1: { drug: 'tirzepatide', dose: null } }), 'weight-med-glp1-dose').description)
      .toBe('Your GLP-1 dose isn\'t recorded. Add it to see whether a higher dose is an option to discuss with your doctor.');
  });

  it('L8: the PCSK9 inhibitor card on a statin; with a statin not tolerated it labels the order as Dr Brad\'s', () => {
    expect(card(plan({ ldlC: 3.0 }, { statin: { drug: 'rosuvastatin', dose: 40 }, ezetimibe: 'yes' }), 'med-pcsk9i').description)
      .toMatch(/the guideline goal for very high risk\. Consider discussing a PCSK9 inhibitor with your doctor\. Not studied/);
    expect(card(plan({ ldlC: 3.0 }, { statin: { drug: 'not_tolerated', dose: null } }), 'med-pcsk9i').description)
      .toBe(`${LDL_3} When a statin causes side effects, Dr Brad suggests a PCSK9 inhibitor before Ezetimibe. This order is Dr Brad's view. Consider discussing a PCSK9 inhibitor with your doctor. ${UNSTUDIED}`);
  });

  it('L3: the Ezetimibe card, one text at any statin dose or none recorded, one with a statin not tolerated', () => {
    const onStatin = `${LDL_3} Guidelines usually raise a statin dose first. Dr Brad suggests adding Ezetimibe earlier to reach his lower target. Consider discussing Ezetimibe with your doctor. ${UNSTUDIED} ${ON_STATIN}`;
    for (const statin of [{ drug: 'rosuvastatin', dose: 5 }, { drug: 'rosuvastatin', dose: 40 }, { drug: 'simvastatin', dose: 40 }, { drug: 'atorvastatin', dose: null }]) {
      expect(card(plan({ ldlC: 3.0 }, { statin }), 'med-ezetimibe').description, statin.drug).toBe(onStatin);
    }
    expect(card(plan({ ldlC: 3.0 }, { statin: { drug: 'not_tolerated', dose: null }, pcsk9i: 'no' }), 'med-ezetimibe').description)
      .toBe(`${LDL_3} When a statin causes side effects, this order is Dr Brad's: a PCSK9 inhibitor first, then Ezetimibe. Consider discussing Ezetimibe with your doctor. ${UNSTUDIED}`);
    expect(SUGGESTION_EVIDENCE['med-ezetimibe'].reason).toContain(EZETIMIBE_ORDER);
  });

  it('L10: very high cards', () => {
    expect(card(plan({ apoB: 1.5 }), 'apob-very-high').description).toContain('is very high. Levels like this carry a much higher heart risk.');
    expect(card(plan({ ldlC: ldlMg(200) }, undefined, 'conventional'), 'ldl-very-high').description)
      .toContain('Levels this high can be inherited (familial hypercholesterolemia); your doctor can check.');
    expect(card(plan({ totalCholesterol: 7.5, hdlC: 1.0 }), 'non-hdl-very-high').description)
      .toContain('is very high. This reflects total atherogenic particle burden. Levels like this carry a much higher heart risk.');
  });

  it('L11: the Lp(a) checklist says whose lipid target it shows, by marker', () => {
    expect(card(plan({ ldlC: 2.0, lpa: 200 }), 'lpa-elevated').description).toContain('The LDL-c target is Dr Brad\'s, the guideline goal for very high risk.');
    expect(card(plan({ apoB: 0.6, lpa: 200 }), 'lpa-elevated').description).toContain('The ApoB target is Dr Brad\'s, lower than guideline goals.');
    expect(card(plan({ lpa: 200 }), 'lpa-elevated').description).not.toContain('target is Dr Brad\'s');
  });

  it('L9: the borderline cards', () => {
    expect(card(plan({ apoB: 0.6 }), 'apob-borderline').description)
      .toBe('Your ApoB of 0.60 g/L is borderline against Dr Brad\'s target of below 0.50 g/L, which is lower than guideline goals.');
    expect(card(plan({ ldlC: ldlMg(140) }, undefined, 'conventional'), 'ldl-borderline').description)
      .toBe('Your LDL-c of 140 mg/dL is borderline high. Dr Brad aims for below 55 mg/dL, the guideline goal for very high risk.');
    expect(card(plan({ totalCholesterol: 5.5, hdlC: 1.2 }), 'non-hdl-borderline').description)
      .toBe('Your non-HDL cholesterol is 4.3 mmol/L. That is well above Dr Brad\'s goal of below 1.6 mmol/L, which is lower than standard guidelines.');
  });

  it('L9, L12: Sources lines for the borderline cards, the switch card and the Ezetimibe order', () => {
    const above = 'This level is above the goals guidelines set for people at high and very high heart risk. Some doctors, Dr Brad among them, use lower targets based on the PESA study';
    expect(SUGGESTION_EVIDENCE['ldl-borderline'].reason.startsWith(above)).toBe(true);
    expect(SUGGESTION_EVIDENCE['non-hdl-borderline'].reason).toContain(above);
    for (const id of ['ldl-borderline', 'non-hdl-borderline']) expect(SUGGESTION_EVIDENCE[id].reason, id).not.toMatch(/as normal/);
    expect(SUGGESTION_EVIDENCE['apob-borderline'].reason).toBe('ApoB measures the total number of atherogenic particles in your blood. Guidelines set ApoB goals by heart risk. Dr Brad uses a lower target than those goals, based on the Ez-PAVE trial of LDL-C targets and the PESA study, which showed that cumulative LDL/ApoB exposure drives atherosclerosis even in young, apparently healthy adults. This is why your result shows as borderline rather than normal.');
    const borderlineLipids = Object.keys(SUGGESTION_EVIDENCE).filter(id => /^(apob|ldl|non-hdl|lpa|total-chol)-borderline$/.test(id));
    expect(borderlineLipids.sort()).toEqual(['apob-borderline', 'ldl-borderline', 'lpa-borderline', 'non-hdl-borderline', 'total-chol-borderline']);
    for (const id of borderlineLipids) expect(SUGGESTION_EVIDENCE[id].reason, id).not.toContain('classify this level as normal');
    expect(SUGGESTION_EVIDENCE['med-statin-switch'].reason).toBe('Different statins vary in potency. Rosuvastatin 40mg provides the highest LDL reduction (~63%), while some other statins max out at lower potencies, so a more potent statin can lower LDL further. The 2019 European guideline adds other medicines when the goal is not reached on a maximally tolerated statin. Suggesting the switch after Ezetimibe is Dr Brad\'s order.');
  });
});

describe('US-07 AC24: weight cards', () => {
  it('W3, W4: switch and increase cards, without brands', () => {
    expect(card(weightPlan(31, {}, { glp1: { drug: 'semaglutide_injection', dose: 2.4 } }), 'weight-med-glp1-switch').description)
      .toBe('In a head-to-head trial, people lost more weight on Tirzepatide than on Semaglutide. Consider discussing switching to Tirzepatide with your doctor.');
    expect(card(weightPlan(31, {}, { glp1: { drug: 'tirzepatide', dose: 5 } }), 'weight-med-glp1-increase').description)
      .toBe('Consider discussing a higher dose of your GLP-1 medicine with your doctor, including its pros and cons.');
  });

  it('W1, W2: the GLP-1 card and the form intro, banded by BMI alone unless the HbA1c is in the diabetes range', () => {
    const TG = { triglycerides: 2 };
    expect(card(weightPlan(30), 'weight-glp1').description)
      .toBe('Guidelines consider weight medicines from BMI 30, or 27 with a health condition. With a BMI of 30, consider discussing Tirzepatide or Semaglutide with your doctor, alongside diet, exercise and sleep.');
    expect(card(weightPlan(29.9, TG), 'weight-glp1').description)
      .toBe('Guidelines consider weight medicines at BMI 27 to 29.9 only with a diagnosed health condition. Dr Brad\'s plan raises them at this BMI, alongside diet, exercise and sleep. Consider discussing Tirzepatide or Semaglutide with your doctor.');
    expect(card(weightPlan(27, TG), 'weight-glp1').description).toMatch(/^Guidelines consider weight medicines at BMI 27 to 29\.9/);
    expect(card(weightPlan(26.9, TG), 'weight-glp1').description)
      .toBe('Guidelines usually start weight medicines at BMI 30, or 27 with a health condition. With a BMI of 26.9 and elevated triglycerides, Dr Brad\'s plan raises them earlier, alongside diet, exercise and sleep. A doctor may not prescribe at this BMI. Consider discussing Tirzepatide or Semaglutide with your doctor.');
    expect(card(weightPlan(31, { hba1c: 50 }, {}), 'weight-med-glp1').description)
      .toBe('With a BMI of 31 and an HbA1c in the diabetes range: Tirzepatide and Semaglutide are approved for type 2 diabetes at any weight. Consider discussing them with your doctor, alongside diet, exercise and sleep.');
    expect(weightMedIntro(26, ['an HbA1c in the diabetes range'])).toBe('With a BMI of 26 and an HbA1c in the diabetes range, GLP-1 medicines are approved for type 2 diabetes. Ask your doctor.');
    expect(weightMedIntro(30, [])).toBe('At a BMI of 30, guidelines consider weight medicines. Ask your doctor.');
    expect(weightMedIntro(28, ['elevated blood pressure'])).toBe('At a BMI of 28 and elevated blood pressure, guidelines need a diagnosed health condition. Dr Brad raises weight medicines here. Ask your doctor.');
    expect(weightMedIntro(25, ['elevated triglycerides'])).toBe('At a BMI of 25 and elevated triglycerides, Dr Brad raises weight medicines earlier than guidelines do. Ask your doctor.');
  });

  it('W5, W6: SGLT2 inhibitor and Metformin, by today\'s HbA1c reason', () => {
    const onGlp1 = { glp1: { drug: 'tirzepatide', dose: 15 } } as MedicationInputs;
    const onSglt2i = { ...onGlp1, sglt2i: { drug: 'empagliflozin' } } as MedicationInputs;
    const sglt2i = (inputs: Partial<HealthInputs>) => card(weightPlan(31, inputs, onGlp1), 'weight-med-sglt2i').description;
    const metformin = (inputs: Partial<HealthInputs>) => card(weightPlan(31, inputs, onSglt2i), 'weight-med-metformin').description;
    expect(sglt2i({ hba1c: 50 })).toBe('For type 2 diabetes with extra weight, guidelines list SGLT2 medicines, which also help with weight. Consider discussing Empagliflozin or Dapagliflozin with your doctor.');
    const sglt2iOther = 'SGLT2 medicines are approved for type 2 diabetes, heart failure and kidney disease, not weight loss alone. Dr Brad includes them here for their heart and kidney benefits. Consider discussing Empagliflozin or Dapagliflozin with your doctor.';
    expect(sglt2i({ hba1c: 40 })).toBe(sglt2iOther);
    expect(sglt2i({})).toBe(sglt2iOther);
    expect(metformin({ hba1c: 50 })).toBe('If type 2 diabetes is confirmed, Metformin is a long-used diabetes medicine. Extended-release forms may cause fewer stomach side effects. Consider discussing it with your doctor.');
    expect(metformin({ hba1c: 40 })).toBe('Guidelines consider Metformin for some people with prediabetes to help prevent type 2 diabetes, and it is also a standard diabetes medicine. Consider discussing Metformin with your doctor.');
    expect(metformin({})).toBe('Metformin is a diabetes medicine. For weight alone, including it here is Dr Brad\'s view. Extended-release forms may cause fewer stomach side effects. Consider discussing it with your doctor.');
    const offLabel = ' The Endocrine Society guideline (2015) suggests against using medicines licensed for other conditions only to lose weight; for weight alone, this step is Dr Brad\'s.';
    expect(SUGGESTION_EVIDENCE['weight-med-sglt2i'].reason.endsWith(offLabel)).toBe(true);
    expect(SUGGESTION_EVIDENCE['weight-med-metformin'].reason.endsWith(offLabel)).toBe(true);
  });

  it('W1, W5, W6: the weight medicine cards cite the Endocrine Society guideline; Metformin also the ADA Standards', () => {
    for (const id of ['weight-glp1', 'weight-med-glp1', 'weight-med-sglt2i', 'weight-med-metformin']) {
      expect(SUGGESTION_EVIDENCE[id].guidelines, id).toContain('Endocrine Society 2015');
      expect(SUGGESTION_EVIDENCE[id].references!.map((r) => r.url), id).toContain(ENDOCRINE_2015);
    }
    expect(SUGGESTION_EVIDENCE['weight-med-metformin'].guidelines).toContain('ADA Standards of Care');
  });

  it('W1: the Sources note gives the licence lines and what the plan cannot see', () => {
    for (const id of ['weight-glp1', 'weight-med-glp1']) {
      const reason = SUGGESTION_EVIDENCE[id].reason;
      expect(reason, id).toContain('Weight medicines are licensed at a BMI of 30 or more, or 27 or more with a weight-related condition. The Endocrine Society guideline (2015) uses the same lines,');
      expect(reason, id).toContain('The plan cannot see diagnoses such as sleep apnea, and one raised blood pressure reading is not a diagnosis. The Endocrine Society guideline does not support a BMI below 27, or 27 to 30 without a qualifying condition,');
      expect(reason, id).not.toMatch(/3–6 months|above 30/);
    }
  });
});

describe('US-07 AC25: blood pressure cards', () => {
  it('the stage 1 and measure cards say Dr Brad\'s goal; the stage 2 card is unchanged', () => {
    expect(card(plan({ weightKg: 95, systolicBp: 145, diastolicBp: 92 }), 'bp-stage2').description)
      .toContain('Even a 5% reduction can make a meaningful difference. GLP-1 medications (Tirzepatide, Semaglutide) can assist with both weight loss and blood pressure reduction.');
    expect(card(plan({ systolicBp: 135, diastolicBp: 82 }), 'bp-stage1').description)
      .toContain('Consider discussing it with your doctor. Dr Brad aims for below 120/80. Ask your doctor what blood pressure goal is right for you.\n\n');
    expect(card(plan({ systolicBp: 135, diastolicBp: 82, birthYear: 1950 }), 'bp-stage1').description).toContain('Dr Brad aims for below 130/80. Ask your doctor');
    expect(card(plan({ systolicBp: 135, diastolicBp: 82, birthYear: undefined }), 'bp-stage1').description)
      .toContain('Consider discussing it with your doctor. Dr Brad aims for below 120/80 under 65 and below 130/80 from 65. Add your birth year to see yours.\n\n');
    // B2 (Brad 2026-11-30): one goal sentence at every age, frailty named.
    for (const birthYear of [1986, 1950, undefined]) {
      expect(card(plan({ birthYear }), 'measure-bp').description, `born ${birthYear}`).toMatch(/ Dr Brad aims for below 120\/80 \(130\/80 if you're frail\)\.$/);
    }
  });
});

describe('US-07 AC26: protein card', () => {
  const protein = (inputs: Partial<HealthInputs>) => card(plan(inputs), 'protein-target').description;
  const egfr = (labEgfr: number) => protein({ labEgfr, labEgfrDate: '2026-06-01' });
  /** A lab eGFR printed as a limit, graded as the plan grades it (US-12 AC20). */
  const egfrLimit = (comparator: '<' | '>', bound: number, labEgfr: number) =>
    protein({ labEgfr, labEgfrDate: '2026-06-01', limits: { labEgfr: { comparator, bound, graded: true } } });
  it('a lab limit never picks the 45 to 59 text; one below 45 keeps the lower target and kidney text', () => {
    const below = limitRepresentative('labEgfr', '<', 45)!, above = limitRepresentative('labEgfr', '>', 45)!;
    // 175 cm man: ideal body weight 73.8 kg; 1.0 g per kg below 45 is 74 g, 1.2 g per kg otherwise is 89 g.
    expect(egfrLimit('<', 45, below)).toBe('If you have chronic kidney disease, kidney guidelines suggest less protein. Dr Brad lowers his target to 74g a day here, based on your ideal weight of 73.8 kg. Ask your doctor what amount is safe for your kidneys.');
    const standard = 'Dr Brad suggests 89g of protein a day, based on your ideal body weight of 73.8 kg, to support muscle.';
    expect(egfrLimit('>', 45, above)).toBe(standard);
    // Even a limit whose value lands in 45 to 59 gets the standard text.
    expect(egfrLimit('>', 45, 50)).toBe(standard);
  });
  it('P1 at eGFR 60 or unknown, P2 at an exact eGFR of 45 to 59, P3 below 45', () => {
    expect(protein({})).toMatch(/^Dr Brad suggests \d+g of protein a day, based on your ideal body weight of [\d.]+ kg, to support muscle\.$/);
    expect(egfr(60)).toBe(protein({}));
    for (const e of [45, 59]) expect(egfr(e), `eGFR ${e}`).toMatch(/^If you have chronic kidney disease, kidney guidelines suggest less protein\. Dr Brad's plan suggests \d+g a day here, based on your ideal weight of [\d.]+ kg\. Ask your doctor what amount is safe for your kidneys\.$/);
    expect(egfr(44)).toMatch(/^If you have chronic kidney disease, kidney guidelines suggest less protein\. Dr Brad lowers his target to \d+g a day here, based on your ideal weight of [\d.]+ kg\. Ask your doctor what amount is safe for your kidneys\.$/);
    expect(SUGGESTION_EVIDENCE['protein-target'].guidelines).toContain('KDIGO 2024');
    expect(card(plan({ labEgfr: 50, labEgfrDate: '2026-06-01' }), 'protein-target').references!.map((r) => r.url))
      .toContain('https://kdigo.org/wp-content/uploads/2024/03/KDIGO-2024-CKD-Guideline.pdf');
    expect(SUGGESTION_EVIDENCE['protein-target'].reason).toContain('Dr Brad lowers the target to 1.0 g/kg of ideal body weight; KDIGO 2024 suggests 0.8 g/kg of body weight for adults with chronic kidney disease, stages 3 to 5, who are not on dialysis.');
  });
});

describe('US-07 AC27: colorectal order, skin, supplements, form', () => {
  it('S1, S2: the guideline\'s 45 comes before Dr Brad\'s 35', () => {
    expect(card(plan({}, undefined, 'si', {}), 'screening-colorectal').description)
      .toBe('The American Cancer Society starts colorectal screening at 45. Dr Brad recommends starting at 35, because colorectal cancer has become more common in younger adults. He suggests a FIT test every year until 55, then a colonoscopy every 10 years. Discuss with your doctor.');
    const note = screeningForm(40, 'male', {}).flatMap((s) => s.groups).find((g) => g.id === 'colorectal')!.notes[0];
    expect(note).toBe('The American Cancer Society starts screening at 45 for people at average risk. Starting at 35 is Dr Brad\'s recommendation, because colorectal cancer has become more common in younger adults. Discuss timing with your doctor.');
  });

  it('K1, K2: the retinoid card and its Sources line', () => {
    expect(card(plan({}), 'skin-retinoid').description).toBe('Consider discussing a topical retinoid, such as Adapalene or Tretinoin, with your doctor or pharmacist. Retinoids are well studied for skin texture and collagen, and are used at night with daily sunscreen. They must not be used during pregnancy. Tretinoin needs a prescription.');
    expect(SUGGESTION_EVIDENCE['skin-retinoid'].reason).toMatch(/^Retinoids \(vitamin A derivatives\) are a well-studied topical treatment for skin ageing\./);
  });

  it('K3, K4: only omega-3 names Dr Brad; beside a product the US multivitamin keeps the trial, the warfarin line and USPSTF (US-80 AC9)', () => {
    const results = calculateHealthResults({ heightCm: 175, sex: 'male', birthYear: 1986 }, 'si', undefined, undefined, undefined, NOW);
    const cards = results.suggestions;
    expect(card(cards, 'supplement-omega3').description).toContain('Dr Brad thinks it is reasonable for adults to consider up to 1 g a day');
    const general = card(cards, 'supplement-micronutrient-base');
    expect(general.description).toMatch(/compared with placebo\. If you take Warfarin /);
    expect(general.description).not.toMatch(/guideline|Dr Brad/i);
    expect(general.references!.map((r) => r.url)).toContain(USPSTF_2022);
    const us = usProductSections(planSections(cards), results, true, 'web')!
      .flatMap((s) => s.cards).flatMap((c) => c.suggestions).find((s) => s.id === 'supplement-micronutrient-base')!;
    // US-80 AC9 (owner's ruling 2026-12-21, reverses US-61 AC2's 2026-12-18 amendment): no cognition finding beside a product.
    expect(general.description.startsWith(us.description.slice(0, us.description.indexOf(' If you take Warfarin')))).toBe(true);
    expect(us.description).toMatch(/or a placebo\. If you take Warfarin /);
    expect(us.description).not.toMatch(/cognition|memory/i);
    expect(us.description).not.toContain('Dr Brad');
    expect(us.references!.map((r) => r.url)).toContain(USPSTF_2022);
    expect(us.references!.map((r) => r.label).join(' ')).not.toMatch(/cancer|cardiovascular|heart/i);
  });

  it('F1, F3: form titles and step-up hints; the Ezetimibe question keeps its dose (a plain Yes records 10 mg)', () => {
    const T = MEDICATION_TEXT;
    expect([T.lipidTitle, T.weightTitle, T.ezetimibeLabel]).toEqual(['Your cholesterol medications', 'Your weight & blood sugar medications', 'On Ezetimibe 10mg?']);
    for (const hint of [T.statinEscalationHint.increase('LDL-c'), T.statinEscalationHint.switch('ApoB'), T.glp1EscalationHint.increase, T.glp1EscalationHint.switch]) {
      expect(hint.endsWith(' An option to discuss with your doctor.')).toBe(true);
    }
  });
});

/**
 * The one phrase each listed card may still show: the person's own recorded dose.
 * No card keeps a dose while its wording is pending (Brad 2026-11-30). The rest of each
 * listed card is scanned like every other card, and a listed phrase no card shows fails too.
 */
const HELD_FOR_OWNER_WORDING: Readonly<Record<string, { phrase: RegExp; why: string }>> = {
  'lpa-elevated': { phrase: /^\u2705 Statin: [A-Z][a-z]+ \d+mg$/m, why: 'its checklist shows the person\'s own recorded statin and dose, not a suggested dose' },
};

describe('US-07 AC23 to AC27: no dose, strength or brand on a card face outside HELD_FOR_OWNER_WORDING', () => {
  const MEDICINE = 'Rosuvastatin|Atorvastatin|Simvastatin|Pravastatin|Pitavastatin|Ezetimibe|Bempedoic acid|Evolocumab|Alirocumab|Tirzepatide|Semaglutide|Dulaglutide|Empagliflozin|Dapagliflozin|Metformin|Adapalene|Tretinoin|statin';
  const DOSE = new RegExp(`\\b(?:${MEDICINE})\\b[^.]{0,12}?\\d+(?:\\.\\d+)?\\s*(?:mg|%)`, 'i');
  const BRANDS = /Nexletol|Nexlizet|Mounjaro|Zepbound|Ozempic|Wegovy|Rybelsus|Trulicity|Jardiance|Farxiga|Repatha|Praluent|Zetia/;
  const screenings: ScreeningInputs = {};
  const scenarios: Suggestion[][] = [
    plan({ ldlC: 3.0, lpa: 200, weightKg: 95, systolicBp: 135, diastolicBp: 85 }, { statin: { drug: 'none', dose: null } }, 'si', screenings),
    plan({ ldlC: 3.0, lpa: 200 }, { statin: { drug: 'atorvastatin', dose: 40 } }),
    plan({ ldlC: 3.0 }, { statin: { drug: 'rosuvastatin', dose: 10 }, ezetimibe: 'yes' }), // statin-increase
    plan({ ldlC: 3.0 }, { statin: { drug: 'atorvastatin', dose: null }, ezetimibe: 'yes' }), // statin-dose
    plan({ ldlC: 3.0 }, { statin: { drug: 'pravastatin', dose: 40 }, ezetimibe: 'yes' }), // statin-switch
    plan({ ldlC: 3.0 }, { statin: { drug: 'rosuvastatin', dose: 40 }, ezetimibe: 'yes' }), // pcsk9i
    plan({ ldlC: 3.0 }, { statin: { drug: 'not_tolerated', dose: null } }), // pcsk9i, not tolerated
    plan({ ldlC: 3.0 }, { statin: { drug: 'not_tolerated', dose: null }, pcsk9i: 'no', ezetimibe: 'no' }), // bempedoic acid
    plan({ ldlC: 3.0 }, { statin: { drug: 'not_tolerated', dose: null }, pcsk9i: 'no' }), // ezetimibe, not tolerated
    plan({ apoB: 0.6, labEgfr: 50, labEgfrDate: '2026-06-01' }), // apob-borderline, protein at a reduced eGFR
    plan({ totalCholesterol: 5.5, hdlC: 1.2, birthYear: undefined }), // non-hdl-borderline, no birth year
    plan({ apoB: 1.5, systolicBp: 185, diastolicBp: 125, triglycerides: 6, hba1c: 50, creatinine: 200 }),
    plan({ apoB: 0.6, hdlC: 0.8, totalCholesterol: 5.4, systolicBp: 145, diastolicBp: 92 }, undefined, 'conventional'),
    weightPlan(31), // standalone weight-glp1
    weightPlan(31, { hba1c: 50 }, {}), // glp1
    weightPlan(31, {}, { glp1: { drug: 'semaglutide_injection', dose: null } }), // glp1-dose
    weightPlan(31, {}, { glp1: { drug: 'tirzepatide', dose: 5 } }), // glp1-increase
    weightPlan(31, {}, { glp1: { drug: 'semaglutide_injection', dose: 2.4 } }), // glp1-switch
    weightPlan(31, {}, { glp1: { drug: 'tirzepatide', dose: 15 } }), // sglt2i
    weightPlan(31, {}, { glp1: { drug: 'tirzepatide', dose: 15 }, sglt2i: { drug: 'empagliflozin' } } as MedicationInputs), // metformin
    calculateHealthResults({ heightCm: 165, sex: 'female', birthYear: 1960 }, 'conventional', {}, {}, undefined, NOW).suggestions, // screening cards
  ];
  const faces = scenarios.flat().map((s) => ({ id: s.id, face: `${s.title}\n${s.description}` }));

  it('reaches every card the change words and every held card', () => {
    const ids = new Set(faces.map((f) => f.id));
    for (const id of ['med-statin', 'med-ezetimibe', 'med-bempedoic-acid', 'med-statin-dose', 'med-statin-increase', 'med-statin-switch', 'med-pcsk9i',
      'weight-glp1', 'weight-med-glp1', 'weight-med-glp1-dose', 'weight-med-glp1-increase', 'weight-med-glp1-switch', 'weight-med-sglt2i', 'weight-med-metformin',
      'bp-stage1', 'bp-stage2', 'lpa-elevated', 'skin-retinoid', 'protein-target', 'apob-borderline', 'non-hdl-borderline', 'measure-bp',
      'supplement-micronutrient-base']) expect(ids, id).toContain(id);
  });

  /** A face with its card's one permitted phrase taken out. */
  const scanned = (id: string, face: string) => (id in HELD_FOR_OWNER_WORDING ? face.replace(HELD_FOR_OWNER_WORDING[id].phrase, '') : face);
  const offends = (id: string, face: string) => { const t = scanned(id, face); return DOSE.test(t) || BRANDS.test(t); };

  it('no card face shows a medicine dose, a strength or a brand beyond its listed phrase; each listed phrase is shown', () => {
    expect(faces.filter((f) => offends(f.id, f.face)).map((f) => f.id)).toEqual([]);
    for (const [id, { phrase }] of Object.entries(HELD_FOR_OWNER_WORDING)) expect(faces.some((f) => f.id === id && phrase.test(f.face)), id).toBe(true);
  });

  it('a card fails on a dose or brand; a listed card still fails on anything beyond its phrase', () => {
    const ezetimibe = faces.find((f) => f.id === 'med-ezetimibe')!;
    expect(offends(ezetimibe.id, ezetimibe.face)).toBe(false);
    expect(offends(ezetimibe.id, `${ezetimibe.face} Ask about Zetia.`)).toBe(true);
    expect(offends(ezetimibe.id, `${ezetimibe.face} Ezetimibe 10mg.`)).toBe(true);
    const lpa = faces.find((f) => f.id === 'lpa-elevated' && HELD_FOR_OWNER_WORDING['lpa-elevated'].phrase.test(f.face))!;
    expect(offends(lpa.id, `${lpa.face}\nRepatha`)).toBe(true);
  });

  it('creatine, omega-3 and protein amounts stay', () => {
    const cards = scenarios[0];
    expect(card(cards, 'supplement-creatine').description).toContain('creatine (3–5 g/day)');
    expect(card(cards, 'supplement-omega3').description).toContain('up to 1 g a day of EPA and DHA');
    expect(card(cards, 'protein-target').description).toMatch(/\d+g of protein a day/);
  });

  it('the scan would catch the words it replaced', () => {
    expect('Discuss starting a statin (e.g. Rosuvastatin 5mg) with your doctor.').toMatch(DOSE);
    expect('A topical retinoid (Adapalene 0.3% or Tretinoin 0.05%)').toMatch(DOSE);
    expect('Tirzepatide (Mounjaro/Zepbound) may be more effective').toMatch(BRANDS);
  });
});
