/**
 * Library pages: lung, prostate and bone density screening. DRAFT clinical text,
 * unapproved. Authorities named as evidence-screening.ts and roadmap_text.html
 * record them; library.test.ts pins each age and interval to the engine.
 */
import { bullets, note, p, view, type LibraryPage } from './types';

const ACS = { label: 'American Cancer Society – Screening Guidelines', url: 'https://www.cancer.org/cancer/screening/american-cancer-society-guidelines-for-the-early-detection-of-cancer.html' };

export const LUNG_PAGE: LibraryPage = {
  id: 'screening-lung',
  title: 'Lung cancer screening',
  summary: 'Low-dose CT for people with a heavy smoking history: who qualifies and what it can find.',
  group: 'Screening',
  draft: true,
  sections: [
    { heading: 'What it is', blocks: [
      p('A low-dose CT scan of the chest can find lung cancer at an early, treatable stage. In the main US trial of 53,454 heavy smokers, low-dose CT lowered lung cancer deaths by 20%, and deaths from any cause by 6.7%, compared with chest X-ray.'),
      p('It brings false alarms. In that trial, 96.4% of positive scans were false alarms.'),
      p('A pack-year is one pack of cigarettes a day for one year.'),
    ] },
    { heading: 'What guidelines recommend', blocks: [
      bullets(
        'The American Cancer Society (2023) recommends a yearly low-dose CT from 50 to 80 for people who smoke or used to smoke and have a smoking history of 20 pack-years or more, however long ago they quit.',
        'The US Preventive Services Task Force (2021) recommends the same ages and pack-years, but only for people who quit within the past 15 years.',
        'After 80, regular screening is no longer recommended. If an earlier scan found something that needs follow-up, finish that follow-up with your doctor.',
      ),
      view(
        'The plan follows the American Cancer Society, because it does not ask when someone quit. If a scan finds something that needs follow-up, the plan keeps that follow-up until it is done, even past 80: finishing it is part of diagnosis, not routine screening.',
      ),
    ] },
    { heading: 'Symptoms are not screening', blocks: [
      p('See a doctor for a cough that lasts more than 3 weeks or other lung symptoms. Coughing up a small streak of blood needs an urgent appointment.'),
    ] },
  ],
  sources: [
    ACS,
    { label: 'Wolf 2023 – Screening for lung cancer: 2023 guideline update from the American Cancer Society (CA Cancer J Clin)', url: 'https://doi.org/10.3322/caac.21811' },
    { label: 'USPSTF – Lung Cancer Screening Recommendation', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/lung-cancer-screening' },
    { label: 'Aberle 2011 – Reduced lung-cancer mortality with low-dose CT screening (N Engl J Med)', url: 'https://pubmed.ncbi.nlm.nih.gov/21714641/' },
    { label: 'NHS – Lung cancer: symptoms', url: 'https://www.nhs.uk/conditions/lung-cancer/symptoms/' },
  ],
};

export const PROSTATE_PAGE: LibraryPage = {
  id: 'screening-prostate',
  title: 'Prostate cancer screening (PSA)',
  summary: 'The PSA blood test: a personal decision that weighs a small benefit against real harms.',
  group: 'Screening',
  draft: true,
  sections: [
    { heading: 'What it is', blocks: [
      p('PSA (prostate-specific antigen) is a blood test. Screening with it is a shared decision between a man and his doctor, because the benefit is small and the harms are real. A rectal exam is no longer recommended as a screening test.'),
      p('Screening men aged 55 to 69 may prevent about 1.3 prostate cancer deaths per 1000 men over about 13 years. For every 1000 men screened, about 1 more is admitted with sepsis, 3 more need pads for leaking urine, and 25 more report erection problems. Screening also finds slow-growing cancers that would never have caused harm (overdiagnosis), and some are treated when they did not need to be.'),
    ] },
    { heading: 'What guidelines recommend', blocks: [
      bullets(
        'The American Cancer Society (November 2026) recommends screening from 50 to 69 for men at average risk.',
        'It recommends screening from 45 to 69 for Black men and men with a close relative (father, brother or son) who has had prostate cancer.',
        'Within those ages, it recommends a PSA test every year for Black men. For other men with a family history, it recommends every year if a close relative was diagnosed before 65 or more than one has had prostate cancer, and every 2 years if one close relative was diagnosed at 65 or older.',
        'The US Preventive Services Task Force advises against PSA screening from 70.',
      ),
    ] },
    { heading: 'Reading a PSA', blocks: [
      p('Many doctors use a PSA of 4.0 ng/mL or higher as the level for further tests; some use a lower level. A raised PSA can have several causes, including an enlarged prostate, infection or prostate cancer, and a level below 4.0 does not rule out cancer. The American Cancer Society advises repeating a high PSA to confirm it, preferably 2 weeks to 3 months later.'),
      p('For 48 hours before the test, avoid ejaculation, hard exercise and cycling, and wait 4 to 6 weeks after a urine infection. Medicines for an enlarged prostate (5-alpha reductase inhibitors) cut PSA by about half, so tell your doctor if you take one.'),
    ] },
    { heading: 'Where the plan differs', blocks: [
      view(
        'The plan raises the PSA question from 45 for every man, because it does not ask about race or family history.',
        'For men who choose to be tested, Dr Brad suggests repeating the test every 2 years when PSA is below 2.5 ng/mL, and every year from 2.5. While PSA stays at 4.0 or higher, he suggests repeating it every 3 months while a doctor looks for the cause, whether or not routine screening was chosen. These intervals are his suggestions, based on earlier American Cancer Society guidance; the Society\'s November 2026 guideline sets the interval by age and risk instead.',
      ),
      note('Trouble peeing, blood in the urine or semen, or worry about prostate cancer risk: see a doctor.'),
    ] },
  ],
  sources: [
    ACS,
    { label: 'American Cancer Society – Recommendations for Prostate Cancer Early Detection', url: 'https://www.cancer.org/cancer/types/prostate-cancer/detection-diagnosis-staging/acs-recommendations.html' },
    { label: 'American Cancer Society – Screening Tests for Prostate Cancer', url: 'https://www.cancer.org/cancer/types/prostate-cancer/detection-diagnosis-staging/tests.html' },
    { label: 'USPSTF 2018 – Screening for prostate cancer (JAMA)', url: 'https://pubmed.ncbi.nlm.nih.gov/29801017/' },
    { label: 'Ilic 2018 – Prostate cancer screening with PSA: systematic review (BMJ)', url: 'https://pubmed.ncbi.nlm.nih.gov/30185521/' },
    { label: 'NHS – PSA testing', url: 'https://www.nhs.uk/conditions/prostate-cancer/psa-testing/' },
    { label: 'NHS – Prostate cancer: symptoms', url: 'https://www.nhs.uk/conditions/prostate-cancer/symptoms/' },
  ],
};

export const BONE_DENSITY_PAGE: LibraryPage = {
  id: 'screening-bone-density',
  title: 'Bone density (DEXA) scans',
  summary: 'What a bone density scan measures, who guidelines scan, and how to protect your bones.',
  group: 'Screening',
  draft: true,
  sections: [
    { heading: 'What it is', blocks: [
      p('Osteoporosis means bones thin enough to break easily. It usually causes no symptoms until a bone breaks. A DEXA (or DXA) scan measures bone mineral density and can find osteoporosis before a fracture.'),
      p('The scan gives a T-score. A T-score of -2.5 or lower is osteoporosis; between -1.0 and -2.5 is osteopenia (low bone mass). Guidelines base treatment decisions on the 10-year fracture risk, often worked out with FRAX, not on the T-score alone. A bone broken in a minor fall from age 50 points to osteoporosis by itself.'),
      p('Common risk factors include older age, menopause, a previous fracture, a parent with a hip fracture, low body weight, smoking, heavy drinking, liver disease and some medicines, such as long-term steroid tablets.'),
    ] },
    { heading: 'What guidelines recommend', blocks: [
      bullets(
        'The US Preventive Services Task Force (2025) recommends screening women 65 and older, and postmenopausal women under 65 at increased risk. For men, it found the evidence insufficient to judge.',
        'The Bone Health and Osteoporosis Foundation (2022) recommends testing women 65 and older and men 70 and older, and younger postmenopausal women and men aged 50 to 69 with risk factors.',
      ),
    ] },
    { heading: 'Where the plan differs', blocks: [
      view(
        'Dr Brad recommends a scan for all women from 50 and all men from 60. This is earlier than the official guidelines.',
        'After a normal scan, the plan sets the next one 5 years later; after osteopenia, 2 years later. After osteoporosis, once the follow-up is done, it sets the next scan 12 months later. NICE and the RACGP advise against repeating a scan within 2 years except in unusual cases.',
      ),
    ] },
    { heading: 'What helps', blocks: [
      bullets(
        'Progressive strength training at least twice a week, plus impact exercise. Walking and cycling do little for bone.',
        'Balance exercise: exercise programmes cut falls in older people living at home by about 23%.',
        'Calcium from food is preferred.',
        'Stop smoking and keep alcohol low.',
      ),
      p('Bisphosphonates, the first-choice bone medicines in the US and New Zealand, and denosumab reduce fractures, and serious side effects are rare. Denosumab must never be stopped without a plan, because fractures can follow quickly. Bone medicines are not used in pregnancy.'),
      note('No doses are given here. Your doctor chooses the medicine and the dose.'),
    ] },
  ],
  sources: [
    { label: 'USPSTF 2025 – Screening for osteoporosis to prevent fractures: recommendation statement (JAMA)', url: 'https://doi.org/10.1001/jama.2024.27154' },
    { label: 'USPSTF – Osteoporosis Screening Recommendation', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/osteoporosis-screening' },
    { label: 'LeBoff 2022 – The clinician\'s guide to prevention and treatment of osteoporosis (Osteoporos Int)', url: 'https://doi.org/10.1007/s00198-021-05900-y' },
    { label: 'RACGP and Healthy Bones Australia – Osteoporosis: summary of recommendations', url: 'https://www.racgp.org.au/clinical-resources/clinical-guidelines/key-racgp-guidelines/view-all-racgp-guidelines/osteoporosis/summary-of-recommendations' },
    { label: 'RACGP – Osteoporosis: exercise', url: 'https://www.racgp.org.au/clinical-resources/clinical-guidelines/key-racgp-guidelines/view-all-racgp-guidelines/osteoporosis/general-bone-health-maintenance/exercise' },
    { label: 'Sherrington 2020 – Exercise for preventing falls in older people (Br J Sports Med)', url: 'https://pubmed.ncbi.nlm.nih.gov/31792067/' },
    { label: 'NHS – Osteoporosis', url: 'https://www.nhs.uk/conditions/osteoporosis/' },
    { label: 'NICE NG259 – Fragility fracture risk assessment', url: 'https://www.nice.org.uk/guidance/ng259/chapter/Fragility-fracture-risk-assessment' },
    { label: 'NICE NG259 – Follow-up for people not having treatment', url: 'https://www.nice.org.uk/guidance/ng259/chapter/Follow-up-for-people-not-having-treatment' },
    { label: 'RACGP – Osteoporosis: ongoing monitoring', url: 'https://www.racgp.org.au/clinical-resources/clinical-guidelines/key-racgp-guidelines/view-all-racgp-guidelines/osteoporosis/ongoing-monitoring' },
    { label: 'Healthify NZ – Osteoporosis medicines', url: 'https://healthify.nz/medicines-a-z/o/osteoporosis-medicines' },
    { label: 'Qaseem 2023 – Treatment of osteoporosis or low bone mass: ACP guideline (Ann Intern Med)', url: 'https://pubmed.ncbi.nlm.nih.gov/36592456/' },
    { label: 'FDA label – Denosumab injection (DailyMed)', url: 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=49e5afe9-a0c7-40c4-af9f-f287a80c5c88' },
  ],
};
