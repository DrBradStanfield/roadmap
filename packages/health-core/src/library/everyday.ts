import { bullets, note, p, steps, view, type LibraryPage } from './types';

export const WEIGHT_PAGE: LibraryPage = {
  id: 'weight-waist',
  title: 'Weight and waist',
  summary: 'BMI, waist-to-height ratio and ideal body weight, what helps with fat loss, and the classes of weight medicine.',
  group: 'Everyday',
  sections: [
    { heading: 'What it is', blocks: [
      p('BMI, the body mass index, is weight in kilograms divided by height in meters squared. It is a quick screen, not a verdict, and it can overstate fat in people with a lot of muscle.'),
      p('Where fat sits matters as much as how much there is. Fat around the middle is linked to heart and metabolic risk, even at a healthy weight. Waist-to-height ratio can flag risk that a healthy BMI misses. A ratio of 0.5 or more, a waist of half your height or more, means more risk, whatever your sex, age or ethnicity.'),
    ] },
    { heading: 'Ranges for BMI', blocks: [
      bullets(
        'Below 18.5: underweight range.',
        '18.5 to 24.9: normal.',
        '25 to 29.9: normal when the waist is under half the height; overweight range when it is not, or when no waist is on record.',
        '30 to 34.9: obesity range, class I. 35 to 39.9: class II. 40 or more: class III.',
      ),
      p('A range is not a diagnosis. Your doctor confirms one.'),
    ] },
    { heading: 'Measuring your waist', blocks: [
      steps(
        'Find the bottom of your ribs and the top of your hip bone.',
        'Wrap the tape midway between them, just above the belly button.',
        'Breathe out normally, then read the tape.',
      ),
    ] },
    { heading: 'How to measure', blocks: [
      bullets(
        'Stand up straight and breathe out normally. Don\'t pull your stomach in.',
        'Wrap the tape around your bare belly, halfway between your lowest rib and the top of your hip bone.',
        'Keep the tape level and snug, without pressing into the skin.',
        'Measure at the same time of day each time.',
      ),
      bullets(
        'Weigh at the same time of day. Morning, after the toilet and before eating, works well.',
        'Use the same scale, on a hard, flat floor, in light clothing.',
        'Day-to-day changes are mostly water. Watch the trend over weeks, not single days.',
      ),
    ] },
    { heading: 'Ideal body weight', blocks: [
      p('The plan works out an ideal body weight with the Peterson formula (2016), using a target BMI of 24 for men and 22 for women. Large mortality studies found the lowest death rates at a BMI of about 23 to 26 in men and 20 to 23 in women. With no sex on record, the plan shows no ideal body weight.'),
    ] },
    { heading: 'What helps', blocks: [
      bullets(
        'Eat less energy than you burn, in a way you can keep. No single diet wins for everyone.',
        'Lose steadily: the NHS suggests 0.5 to 1 kg a week.',
        'Strength training and enough protein help keep muscle while you lose weight.',
        'Sleep, and less alcohol, which is high in calories.',
      ),
      p('Losing even 5 to 10% of body weight can improve health.'),
    ] },
    { heading: 'Weight medicines', blocks: [
      p('GLP-1 based medicines mimic gut hormones that regulate appetite and blood sugar, and they slow stomach emptying. Some act on the GLP-1 receptor alone; one class acts on both the GIP and GLP-1 receptors. In their main trials, average weight loss was about 15 to 21%. Weight usually returns when they stop: in one trial, people regained about two-thirds of the weight they had lost within a year. Nausea, vomiting, diarrhea and constipation are common and usually improve. Gallstones are more common on these medicines.'),
      p('Weight medicines are licensed at a BMI of 30 or more, or 27 or more with a weight-related condition. The Endocrine Society guideline (2015) uses the same cutoffs. Its examples of a weight-related condition are high blood pressure, unhealthy cholesterol or triglyceride levels, type 2 diabetes and obstructive sleep apnea. It pairs the medicine with diet, exercise and behavior change. SGLT2 inhibitors and metformin are diabetes medicines; the same guideline suggests against using medicines licensed for other conditions only to lose weight.'),
      p('Weight loss is not recommended in pregnancy. GLP-1 based medicines are stopped before a planned pregnancy or when one is found; ask your doctor about timing.'),
      view(
        'Dr Brad brings up weight medicines earlier than guidelines do: at a BMI of 30 or more, at a BMI above 28 unless the waist is in the healthy range, and from a BMI of 25 when another number is raised, such as HbA1c, blood pressure, triglycerides, cholesterol or waist size. He suggests them alongside diet, exercise and sleep, not after months of trying those alone. Below the licensed lines, a doctor may not agree to prescribe.',
        'His order is a GLP-1 based medicine first, preferring one that acts on both the GIP and GLP-1 receptors, then an SGLT2 inhibitor. For weight alone, the SGLT2 inhibitor step is his view.',
      ),
      note('No doses are given here. Your doctor chooses the medicine and the dose.'),
    ] },
  ],
  sources: [
    { label: 'Global BMI Mortality Collaboration 2016 – BMI & all-cause mortality (Lancet)', url: 'https://doi.org/10.1016/S0140-6736(16)30175-1' },
    { label: 'Ashwell 2012 – WHtR better than BMI for cardiometabolic risk (Obes Rev)', url: 'https://doi.org/10.1111/j.1467-789X.2011.00952.x' },
    { label: 'Browning 2010 – WHtR boundary values: 0.5 as a possible global boundary (Nutr Res Rev)', url: 'https://doi.org/10.1017/S0954422410000144' },
    { label: 'NICE NG246 – Overweight and obesity management: identifying and assessing', url: 'https://www.nice.org.uk/guidance/ng246/chapter/Identifying-and-assessing-overweight-obesity-and-central-adiposity' },
    { label: 'Peterson 2016 – Universal equation for ideal body weight (Am J Clin Nutr)', url: 'https://doi.org/10.3945/ajcn.115.121178' },
    { label: 'NHS – Overweight and obesity in adults', url: 'https://www.nhs.uk/conditions/obesity/' },
    { label: 'Apovian 2015 – Pharmacological management of obesity: Endocrine Society guideline (JCEM)', url: 'https://academic.oup.com/jcem/article/100/2/342/2813109' },
    { label: 'Wilding 2021 – Semaglutide for overweight/obesity: STEP 1 trial (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2032183' },
    { label: 'Jastreboff 2022 – Tirzepatide once weekly for the treatment of obesity: SURMOUNT-1 (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2206038' },
    { label: 'Wilding 2022 – Weight regain after semaglutide withdrawal (Diabetes Obes Metab)', url: 'https://doi.org/10.1111/dom.14725' },
    { label: 'He 2022 – GLP-1 receptor agonist use & risk of gallbladder and biliary diseases (JAMA Intern Med)', url: 'https://doi.org/10.1001/jamainternmed.2022.0338' },
  ],
};

export const PROTEIN_PAGE: LibraryPage = {
  id: 'protein',
  title: 'Protein',
  summary: 'Why protein matters more with age, where to find it, and the daily amount Dr Brad uses.',
  group: 'Everyday',
  sections: [
    { heading: 'Why it matters', blocks: [
      p('Protein repairs tissue, builds muscle, and makes enzymes and hormones. As we age, eating enough helps guard against muscle loss (sarcopenia).'),
      p('Higher protein intake is linked to a lower risk of death from all causes, more so for plant protein. Plant sources such as beans, lentils and nuts are linked with lower death rates, while high intakes of red meat and dairy are linked with higher risk. Fish protein is linked with lower death rates. A 2024 umbrella review found no link between total protein intake and colorectal or breast cancer.'),
      p('In trials that added protein to resistance training, strength and lean mass improved, with gains up to about 1.6 g per kg a day. The extra benefit shrinks quickly above about 1.3 g per kg.'),
    ] },
    { heading: 'Where to find it', blocks: [
      bullets(
        'Legumes: beans, lentils, chickpeas and peas.',
        'Tofu, tempeh and edamame.',
        'Unsalted nuts and seeds, such as almonds and walnuts.',
        'Fish and seafood, such as salmon, tuna and mackerel.',
        'Eggs, lean meats such as chicken, and lean or low-fat dairy such as Greek yogurt and cottage cheese.',
        'Quinoa, a complete plant protein.',
      ),
      p('Many ultra-processed "high protein" bars and snacks contain added sugar and sodium.'),
    ] },
    { heading: 'Dr Brad\'s amount', blocks: [
      view(
        'Dr Brad suggests 1.2 g of protein per kg of ideal body weight a day, to support muscle. For someone with an ideal body weight of 78 kg, that is about 94 g a day. The plan works out ideal body weight from height and sex, so with no sex on record it shows no protein amount.',
        'When kidney function is reduced (an eGFR below 45), he lowers it to 1.0 g per kg of ideal body weight. KDIGO 2024 suggests 0.8 g per kg of body weight for adults with chronic kidney disease, stages 3 to 5, who are not on dialysis. If you have kidney disease, ask your doctor what amount is safe for your kidneys.',
      ),
    ] },
  ],
  sources: [
    { label: 'Naghshi 2020 – Protein & all-cause mortality (BMJ meta-analysis)', url: 'https://doi.org/10.1136/bmj.m2412' },
    { label: 'Morton 2018 – Protein & muscle gains (Br J Sports Med meta-analysis)', url: 'https://doi.org/10.1136/bjsports-2017-097608' },
    { label: 'Jäger 2017 – ISSN position stand: protein & exercise', url: 'https://doi.org/10.1186/s12970-017-0177-8' },
    { label: 'Tagawa 2021 – Protein dose-response for muscle mass (Nutr Rev)', url: 'https://doi.org/10.1093/nutrit/nuaa104' },
    { label: 'Haghighatdoost 2023 – Animal and plant protein sources and all-cause mortality (Sci Rep)', url: 'https://doi.org/10.1038/s41598-023-30455-9' },
    { label: 'Kühn 2024 – Protein intake and cancer: umbrella review (Eur J Nutr)', url: 'https://doi.org/10.1007/s00394-024-03380-4' },
    { label: 'KDIGO 2024 – Clinical practice guideline for the evaluation and management of CKD', url: 'https://kdigo.org/wp-content/uploads/2024/03/KDIGO-2024-CKD-Guideline.pdf' },
  ],
};
