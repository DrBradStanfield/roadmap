/**
 * Library pages: cholesterol and ApoB, and Lp(a). DRAFT clinical text, unapproved.
 * Every fact comes from health_roadmap_algorithm.md, evidence.ts, roadmap_text.html
 * or docs/guideline; library.test.ts pins each threshold to its engine constant.
 */
import { bullets, note, p, view, type LibraryPage } from './types';

export const CHOLESTEROL_PAGE: LibraryPage = {
  id: 'cholesterol-apob',
  title: 'Cholesterol and ApoB',
  summary: 'What LDL, non-HDL cholesterol and ApoB measure, the targets the plan uses, and the usual order of cholesterol medicines.',
  group: 'Heart and metabolism',
  draft: true,
  sections: [
    { heading: 'What it is', blocks: [
      p('Cholesterol is a fat the body needs for cell walls and hormones, and every cell can make its own. In the blood it travels inside particles called lipoproteins.'),
      p('LDL, VLDL, remnant particles and Lp(a) each carry one ApoB protein. These particles can enter the artery wall and get stuck there, which starts plaque (atherosclerosis). HDL carries no ApoB. High cholesterol causes no symptoms, and plaque can grow for decades unnoticed.'),
    ] },
    { heading: 'The numbers', blocks: [
      p('ApoB counts the particles directly. Non-HDL cholesterol is total cholesterol minus HDL, so it captures the cholesterol in all of them. LDL cholesterol measures only the cholesterol in LDL. Evidence suggests ApoB is the best single marker, then non-HDL cholesterol, then LDL cholesterol, so the plan reads the best one on record.'),
      p('Guidelines set goals by heart risk. The 2026 ACC/AHA guideline sets LDL below 100 mg/dL at borderline or intermediate risk, below 70 mg/dL at high risk and below 55 mg/dL at very high risk, with ApoB goals of below 90, 70 and 55 mg/dL. The 2019 European guideline sets ApoB below 65 mg/dL at very high risk.'),
      p('How the plan labels LDL cholesterol:'),
      bullets(
        'Below 1.4 mmol/L (55 mg/dL): optimal, the plan\'s target.',
        'From 1.4 mmol/L up to 3.36 mmol/L (130 mg/dL): above optimal.',
        'From 3.36 mmol/L (130 mg/dL): borderline. From 4.14 mmol/L (160 mg/dL): high. From 4.91 mmol/L (190 mg/dL): very high.',
      ),
      p('LDL levels in the very high range can be inherited (familial hypercholesterolaemia). A doctor can check for it.'),
    ] },
    { heading: 'The plan\'s targets', blocks: [
      view(
        'The plan uses one set of targets for every adult on treatment: ApoB below 0.5 g/L (50 mg/dL), non-HDL cholesterol below 1.6 mmol/L (62 mg/dL) and LDL cholesterol below 1.4 mmol/L (55 mg/dL). The LDL target is the guideline goal for very high risk. The ApoB and non-HDL targets are lower than guideline goals.',
        'He sets them low because of two studies. In PESA, middle-aged adults with no symptoms built plaque even at LDL levels near 60 mg/dL. In the Ez-PAVE trial, people with heart disease who aimed for an LDL below 55 mg/dL rather than below 70 had fewer major cardiovascular events over three years (6.6% against 9.7%).',
        'The plan uses no risk calculator and no coronary calcium score. It treats each risk factor to its own target.',
      ),
    ] },
    { heading: 'Lifestyle first', blocks: [
      p('Diet and exercise come first, and they stay alongside any medicine. Swap saturated fat (butter, fatty meat, coconut oil) for unsaturated fat (olive oil, nuts, seeds, oily fish). Oats, walnuts, almonds, ground flaxseed and edamame lower LDL too. Together these changes may lower LDL by 15 to 25%, but diet has a ceiling, and for many people that leaves a gap.'),
    ] },
    { heading: 'Medicines', blocks: [
      p('Guidelines name a statin as the first medicine when cholesterol stays above target. Statins block cholesterol production in the liver, and large trials show they reduce cardiovascular events and deaths.'),
      p('Ezetimibe blocks cholesterol absorption in the gut. Added to a statin, it typically lowers LDL by a further 15 to 20%. PCSK9 inhibitors are injections that can lower LDL by a further 50 to 60%; guidelines recommend them when targets are not met on the highest tolerated statin plus ezetimibe. Bempedoic acid lowers cholesterol production by a different pathway from statins. In people who could not take a statin, it lowered major cardiovascular events by 13% in the CLEAR Outcomes trial.'),
      p('The 2019 European guideline raises the statin to the highest tolerated dose first, then adds a non-statin medicine, such as ezetimibe, when the goal is not reached.'),
      view(
        'Dr Brad\'s order is a low-dose statin first, then ezetimibe, then a higher statin dose or a more potent statin, then a PCSK9 inhibitor. He adds ezetimibe before raising the statin dose. In the RACING trial, a moderate-dose statin plus ezetimibe was as good as a high-dose statin over three years, and fewer people stopped or cut the dose for side effects.',
        'When a statin is not tolerated, his order is a PCSK9 inhibitor, then ezetimibe, then bempedoic acid, because the outcome evidence for ezetimibe on its own is limited. NICE offers ezetimibe first. He does not add bempedoic acid to a statin.',
      ),
      note('No doses are given here. Your doctor chooses the medicine and the dose.'),
    ] },
    { heading: 'Side effects and pregnancy', blocks: [
      p('In blinded trials, muscle pain or weakness was reported by 27.1% of people on a statin and 26.6% on placebo. True statin muscle damage is rare. If it happens, the statin is usually stopped, and a PCSK9 inhibitor is one option to discuss with a doctor. Severe muscle pain or weakness on a statin, especially with a fever or dark urine, needs a doctor the same day.'),
      p('The FDA advises most people to stop a statin once they know they are pregnant, and NICE advises stopping 3 months before trying to conceive. Ezetimibe and PCSK9 inhibitors have not been studied enough in pregnancy. The bempedoic acid label says to stop it when pregnancy is recognized, unless the benefits outweigh the possible risks to the baby. If you are pregnant or planning to be, talk to your doctor.'),
    ] },
  ],
  sources: [
    { label: '2026 ACC/AHA Dyslipidemia Guideline (JACC)', url: 'https://doi.org/10.1016/j.jacc.2025.11.016' },
    { label: 'Mach 2020 – ESC/EAS Dyslipidaemia Guidelines (Eur Heart J)', url: 'https://doi.org/10.1093/eurheartj/ehz455' },
    { label: 'Borén 2020 – LDL causes atherosclerosis: EAS consensus (Eur Heart J)', url: 'https://doi.org/10.1093/eurheartj/ehz962' },
    { label: 'Sniderman 2019 – ApoB & cardiovascular disease (JAMA Cardiol)', url: 'https://doi.org/10.1001/jamacardio.2019.3780' },
    { label: 'Ibanez 2021 – PESA study: subclinical atherosclerosis progression (JACC)', url: 'https://doi.org/10.1016/j.jacc.2021.05.011' },
    { label: 'Lee 2026 – Ez-PAVE: LDL target <55 vs <70 mg/dL (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2600283' },
    { label: 'Kim 2022 – RACING: moderate-intensity statin plus ezetimibe vs high-intensity statin (Lancet)', url: 'https://doi.org/10.1016/S0140-6736(22)00916-3' },
    { label: 'CTT 2022 – Effect of statin therapy on muscle symptoms (Lancet)', url: 'https://doi.org/10.1016/S0140-6736(22)01545-8' },
    { label: 'Nissen 2023 – CLEAR Outcomes: bempedoic acid in statin-intolerant patients (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2215024' },
    { label: 'Jenkins 2011 – Portfolio Diet effect on LDL cholesterol (JAMA)', url: 'https://doi.org/10.1001/jama.2011.1202' },
    { label: 'FDA 2021 – Statins in pregnancy: strongest warning removed, most patients should still stop', url: 'https://www.fda.gov/drugs/drug-safety-and-availability/fda-requests-removal-strongest-warning-against-using-cholesterol-lowering-statins-during-pregnancy' },
    { label: 'NICE NG238 – Cardiovascular disease: risk assessment and reduction, including lipid modification', url: 'https://www.nice.org.uk/guidance/ng238/chapter/Recommendations' },
  ],
};

export const LPA_PAGE: LibraryPage = {
  id: 'lpa',
  title: 'Lp(a)',
  summary: 'A mostly inherited cholesterol particle: why one test is usually enough, and what can be done when it is high.',
  group: 'Heart and metabolism',
  draft: true,
  sections: [
    { heading: 'What it is', blocks: [
      p('Lipoprotein(a), or Lp(a), is a particle like LDL. It carries one ApoB protein, so it can lodge in the artery wall and add to plaque.'),
      p('Lp(a) levels are mostly set by your genes. Diet and lifestyle change them very little. A raised Lp(a) is a risk factor for heart disease on its own, whatever the LDL.'),
    ] },
    { heading: 'Testing', blocks: [
      p('The 2026 ACC/AHA guideline recommends measuring Lp(a) at least once in all adults (a Class I recommendation). Because the level is inherited, a single lifetime measurement is usually enough.'),
      p('How the plan labels Lp(a):'),
      bullets(
        'Below 75 nmol/L (about 30 mg/dL): normal.',
        '75 to 125 nmol/L: borderline.',
        'From 125 nmol/L (about 50 mg/dL): elevated. The ACC/AHA guideline counts 50 mg/dL or more as a risk-enhancing factor.',
      ),
      note('Labs print Lp(a) in different units. US labs use mg/dL or nmol/L; labs in New Zealand, Australia and the UK often print mg/L, a tenth of mg/dL. Converting between mass units and nmol/L is approximate, which is why guidelines prefer nmol/L.'),
    ] },
    { heading: 'What helps', blocks: [
      p('Diet and exercise do not lower Lp(a), and no medicine is yet licensed to lower it. So the approach is to lower every other risk factor you can change: cholesterol (ApoB), blood pressure, blood sugar and weight.'),
      p('PCSK9 inhibitors, a cholesterol medicine, also lower Lp(a) by about 25 to 30%, though they are not licensed for that.'),
      view(
        'The plan holds a raised Lp(a) to the same targets it uses for everyone: ApoB below 0.5 g/L, blood pressure below 120/80 under 65 and below 130/80 from 65, a BMI below 25 or a waist under half your height, and an HbA1c below 5.7%. Where Lp(a) is high, Dr Brad aims for ApoB below 0.5 g/L and is quicker to add a PCSK9 inhibitor.',
      ),
    ] },
  ],
  sources: [
    { label: '2026 ACC/AHA Dyslipidemia Guideline (JACC)', url: 'https://doi.org/10.1016/j.jacc.2025.11.016' },
    { label: 'Kronenberg 2022 – Lp(a) in cardiovascular disease: EAS consensus (Eur Heart J)', url: 'https://doi.org/10.1093/eurheartj/ehac361' },
    { label: 'Grundy 2018 – AHA/ACC cholesterol guideline: risk-enhancing factors (Circulation)', url: 'https://doi.org/10.1161/CIR.0000000000000625' },
  ],
};
