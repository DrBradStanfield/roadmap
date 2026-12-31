import { bullets, note, p, view, type LibraryPage } from './types';

export const BLOOD_PRESSURE_PAGE: LibraryPage = {
  id: 'blood-pressure',
  title: 'Blood pressure',
  summary: 'What the two numbers mean, how to measure at home, the ranges guidelines use, and what lowers blood pressure.',
  group: 'Heart and metabolism',
  sections: [
    { heading: 'A reading of 180/120 or higher', blocks: [
      p('A systolic of 180 or more, or a diastolic of 120 or more, is dangerously high. With no symptoms, rest and check again after 5 minutes; if it is still that high, call your doctor. With chest, back or belly pain, shortness of breath, numbness or weakness, a change in vision, difficulty speaking or a sudden severe headache, call your local emergency number (111 in NZ, 000 in Australia, 911 in the US, 999 in the UK).'),
    ] },
    { heading: 'What it is', blocks: [
      p('Blood pressure is written as two numbers in mmHg: systolic, the pressure as the heart beats, over diastolic, the pressure between beats.'),
      p('High blood pressure usually causes no symptoms, so measuring it is the only way to know. Over time it raises the risk of stroke, heart attack, vascular dementia and kidney damage.'),
    ] },
    { heading: 'The ranges', blocks: [
      p('These are the categories of the 2017 ACC/AHA guideline. Either number on its own can place a reading in a range.'),
      bullets(
        'Elevated: systolic 120 to 129, with diastolic below 80.',
        'Stage 1: systolic 130 or more, or diastolic 80 or more.',
        'Stage 2: systolic 140 or more, or diastolic 90 or more.',
        'Crisis: systolic 180 or more, or diastolic 120 or more.',
      ),
      p('At stage 2, guidelines typically recommend medicine alongside lifestyle measures. Targets differ by country: the 2025 US guideline sets below 130/80 for all adults and encourages below 120/80, while NICE in the UK sets a clinic target below 140/90 under age 80.'),
    ] },
    { heading: 'Measuring at home', blocks: [
      bullets(
        'Use an automated upper-arm cuff that fits snugly. Upper-arm cuffs are more accurate than wrist or finger devices.',
        'Sit quietly for a few minutes first. Caffeine, alcohol, tobacco and exercise all change the reading.',
        'A reading every 2 to 4 weeks is enough to see a trend. That interval is the plan\'s own rule, not a guideline\'s.',
      ),
    ] },
    { heading: 'Dr Brad\'s target', blocks: [
      view(
        'Dr Brad aims for below 120/80 under 65 and below 130/80 from 65, based on the SPRINT and ESPRIT trials. In SPRINT, aiming for a systolic below 120 rather than below 140 lowered cardiovascular events by 25% and deaths by 27%, with more fainting and low blood pressure. ESPRIT found the same direction in a broader group that included people with diabetes. The higher target from 65 weighs the benefit of lower pressure against dizziness and falls.',
        'Both trials enrolled adults at raised heart risk, so a target below 120/80 for every adult under 65 goes beyond the people they tested. Ask your doctor what goal is right for you.',
      ),
    ] },
    { heading: 'What helps', blocks: [
      bullets(
        'Less salt. The ACC/AHA guideline gives an ideal sodium intake below 1,500 milligrams a day for most adults. Most excess sodium comes from processed food.',
        'Potassium-rich food. The International Society of Hypertension suggests 3,500 to 5,000 milligrams a day from food. This is only for people whose kidneys work well enough (an eGFR of 45 or more and a potassium below 5.5 mmol/L), because weaker kidneys may not clear extra potassium.',
        'Weight loss. In trials, blood pressure fell by about 1 mmHg for each kilogram lost.',
        'Regular exercise, less alcohol, and 7 to 9 hours of sleep.',
      ),
      p('A potassium-enriched salt substitute can also cut sodium. Do not use one, unless your doctor agrees, if you are pregnant, have kidney disease or diabetes, or have been told to limit potassium. The same goes if you take an ACE inhibitor, an ARB or a potassium-sparing diuretic, medicines often used for blood pressure. NICE also advises against salt substitutes for older people.'),
    ] },
    { heading: 'Medicines', blocks: [
      p('When lifestyle is not enough, four classes of medicine are first choices: ACE inhibitors, ARBs (angiotensin II receptor blockers), calcium channel blockers and thiazide-type diuretics. ACE inhibitors can cause a cough, and calcium channel blockers can cause ankle swelling. ACE inhibitors and ARBs can harm an unborn baby, and their labels say to stop them as soon as pregnancy is found.'),
      p('Some high blood pressure has a treatable cause, such as sleep apnea, kidney disease, a hormone disorder or another medicine. A doctor can look for one.'),
      note('No doses are given here. Your doctor chooses the medicine and the dose.'),
    ] },
  ],
  sources: [
    { label: 'Whelton 2017 – ACC/AHA Blood Pressure Guideline (Hypertension)', url: 'https://doi.org/10.1161/HYP.0000000000000065' },
    { label: 'Gulati 2025 – 2025 AHA/ACC High Blood Pressure Guideline-at-a-Glance (JACC)', url: 'https://doi.org/10.1016/j.jacc.2025.07.010' },
    { label: 'SPRINT 2015 – Intensive BP lowering <120 mmHg (NEJM)', url: 'https://doi.org/10.1056/NEJMoa1511939' },
    { label: 'Liu 2024 – ESPRIT: intensive BP lowering incl. diabetes (Lancet)', url: 'https://doi.org/10.1016/S0140-6736(24)01028-6' },
    { label: 'Charchar 2023 – ISH lifestyle management of hypertension', url: 'https://doi.org/10.1097/HJH.0000000000003563' },
    { label: 'Filippini 2021 – Sodium reduction & blood pressure (Circulation)', url: 'https://doi.org/10.1161/CIRCULATIONAHA.120.050371' },
    { label: 'Neal 2021 – Salt substitution and cardiovascular events: SSaSS trial (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2105675' },
    { label: 'NICE NG136 – Hypertension in adults: diagnosis and management', url: 'https://www.nice.org.uk/guidance/ng136/chapter/Recommendations' },
    { label: 'NHLBI – High blood pressure: symptoms (what to do at 180/120)', url: 'https://www.nhlbi.nih.gov/health/high-blood-pressure/symptoms' },
    { label: 'MedlinePlus – Measuring blood pressure', url: 'https://medlineplus.gov/lab-tests/measuring-blood-pressure/' },
    { label: 'Muntner 2019 – Measurement of blood pressure in humans: AHA scientific statement (Hypertension)', url: 'https://doi.org/10.1161/HYP.0000000000000087' },
    { label: 'Neter 2003 – Influence of weight reduction on blood pressure (Hypertension)', url: 'https://doi.org/10.1161/01.HYP.0000094221.86888.AE' },
    { label: 'FDA label – Lisinopril tablets (DailyMed)', url: 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=705582ed-da8c-418f-8bb2-fc0b74ed0a88' },
  ],
};

export const BLOOD_SUGAR_PAGE: LibraryPage = {
  id: 'blood-sugar',
  title: 'Blood sugar and HbA1c',
  summary: 'What HbA1c shows, the prediabetes and diabetes ranges, and how lifestyle and medicines lower blood sugar.',
  group: 'Heart and metabolism',
  sections: [
    { heading: 'What it is', blocks: [
      p('HbA1c (glycated hemoglobin) reflects average blood sugar over the past 2 to 3 months. The plan uses HbA1c rather than fasting glucose because it shows long-term control instead of a single snapshot, so it varies less from day to day.'),
      p('HbA1c can be unreliable if you have a hemoglobin variant, or a condition that changes how fast your body replaces red blood cells. Your doctor may order a fasting glucose test instead.'),
    ] },
    { heading: 'The ranges', blocks: [
      p('The American Diabetes Association (ADA) ranges:'),
      bullets(
        'Below 5.7% (38.8 mmol/mol): normal.',
        '5.7% to 6.4% (38.8 to 47.4 mmol/mol): the prediabetes range.',
        '6.5% (47.5 mmol/mol) or more: the diabetes range.',
      ),
      p('A range is not a diagnosis. A doctor confirms one, and without symptoms the US confirms diabetes with a repeat test. Many people with type 2 diabetes have no symptoms. The common ones are tiredness, passing urine more often, constant thirst and losing weight without trying.'),
      p('The ADA advises testing every adult from age 35, and earlier for adults with overweight and at least one other risk factor.'),
    ] },
    { heading: 'Prediabetes', blocks: [
      p('The prediabetes range is a window where lifestyle change can prevent or delay type 2 diabetes. In the Diabetes Prevention Program, a program aiming for 7% weight loss and 150 minutes of activity a week cut new cases of diabetes by 58% against placebo. Metformin cut them by about a third.'),
    ] },
    { heading: 'The diabetes range', blocks: [
      p('In the diabetes range, guidelines advise medical management to prevent complications of the heart, kidneys, nerves and eyes.'),
      p('Metformin is a long-used diabetes medicine, and guidelines also consider it for some people with prediabetes. Extended-release forms may cause fewer stomach side effects. SGLT2 inhibitors and GLP-1 medicines protect the heart and kidneys in some people at risk, beyond lowering sugar. Low blood sugar is a risk mainly with insulin and sulfonylureas.'),
      view(
        'When the plan\'s weight-medicine rule applies (see Weight and waist), Dr Brad\'s order is a GLP-1 medicine first, then an SGLT2 inhibitor. For type 2 diabetes these are standard medicines. For weight alone, the SGLT2 inhibitor step is his view: the Endocrine Society guideline (2015) suggests against using medicines licensed for other conditions only to lose weight.',
      ),
      note('No doses are given here. Your doctor chooses the medicine and the dose.'),
    ] },
  ],
  sources: [
    { label: 'ADA – Standards of Medical Care in Diabetes', url: 'https://diabetesjournals.org/care/issue/47/Supplement_1' },
    { label: 'Knowler 2002 – Diabetes Prevention Program: lifestyle or metformin & incidence of type 2 diabetes (NEJM)', url: 'https://doi.org/10.1056/NEJMoa012512' },
    { label: 'Zinman 2015 – EMPA-REG OUTCOME: empagliflozin CV outcomes (NEJM)', url: 'https://doi.org/10.1056/NEJMoa1504720' },
    { label: 'Apovian 2015 – Pharmacological management of obesity: Endocrine Society guideline (JCEM)', url: 'https://academic.oup.com/jcem/article/100/2/342/2813109' },
  ],
};

export const KIDNEY_PAGE: LibraryPage = {
  id: 'kidney-function',
  title: 'Kidney function',
  summary: 'What eGFR and creatinine measure, the ranges for them, and why protein advice changes as kidney function falls.',
  group: 'Heart and metabolism',
  sections: [
    { heading: 'What it is', blocks: [
      p('The kidneys filter waste from the blood, balance salt, potassium and water, and help control blood pressure. Labs estimate the filtering rate (eGFR) from blood creatinine, a waste product of muscle, using an equation that includes age and sex.'),
      p('The plan calculates eGFR with the race-free CKD-EPI 2021 equation. When the lab prints an eGFR from the same day or later, the plan uses the lab\'s value instead. A urine test for albumin (the albumin-to-creatinine ratio, ACR) is the other kidney test; the plan records it but does not grade it.'),
    ] },
    { heading: 'The ranges', blocks: [
      bullets(
        '70 or more: normal (Dr Brad\'s own band).',
        '60 to 69: low normal (Dr Brad\'s own band; KDIGO calls 60 to 89 mildly decreased).',
        '45 to 59: mildly to moderately decreased (KDIGO G3a).',
        '30 to 44: moderately to severely decreased (G3b).',
        '15 to 29: severely decreased (G4).',
        'Below 15: kidney failure (G5).',
      ),
      p('Chronic kidney disease means a kidney problem that lasts at least 3 months, so one low result is not enough to diagnose it. An eGFR below 60 kept up for 3 months or more is consistent with it. Early chronic kidney disease usually causes no symptoms. Eating meat in the 12 hours before the test, or having a lot of muscle, can raise creatinine without kidney damage.'),
    ] },
    { heading: 'What helps', blocks: [
      p('Blood pressure control, diabetes control, less salt, exercise and not smoking all help. Medicines that protect the kidneys include ACE inhibitors, ARBs and SGLT2 inhibitors. Some painkillers, the NSAIDs such as ibuprofen, can harm damaged kidneys, so ask a doctor or pharmacist before taking them.'),
    ] },
    { heading: 'Before your test', blocks: [
      bullets(
        'No fasting is usually needed.',
        'Avoid hard exercise and a large meat meal the day before. Both can raise creatinine for a short time.',
        'Tell your doctor if you take creatine. It can raise creatinine without harming the kidneys.',
      ),
    ] },
    { heading: 'Protein and potassium', blocks: [
      p('Kidney guidelines suggest less protein when kidney function is reduced. KDIGO 2024 suggests 0.8 g of protein per kg of body weight a day for adults with chronic kidney disease, stages 3 to 5, who are not on dialysis. NICE advises against low-protein diets below 0.6 to 0.8 g per kg.'),
      view(
        'Dr Brad uses 1.2 g of protein per kg of ideal body weight a day. When eGFR is below 45, Dr Brad lowers that to 1.0 g per kg. Potassium-rich food advice shows only with an eGFR of 45 or more and a potassium below 5.5 mmol/L, because impaired kidneys may not clear extra potassium. Ask your doctor what amount of protein is safe for your kidneys.',
      ),
    ] },
  ],
  sources: [
    { label: 'KDIGO 2024 – Clinical practice guideline for CKD: GFR categories (Kidney Int)', url: 'https://doi.org/10.1016/j.kint.2023.10.018' },
    { label: 'KDIGO 2024 – Clinical practice guideline for the evaluation and management of CKD', url: 'https://kdigo.org/wp-content/uploads/2024/03/KDIGO-2024-CKD-Guideline.pdf' },
    { label: 'Inker 2021 – CKD-EPI 2021 race-free eGFR equation (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2102953' },
    { label: 'NICE NG203 – Chronic kidney disease: assessment and management', url: 'https://www.nice.org.uk/guidance/ng203/chapter/Recommendations' },
    { label: 'NHS – Chronic kidney disease', url: 'https://www.nhs.uk/conditions/kidney-disease/' },
  ],
};
