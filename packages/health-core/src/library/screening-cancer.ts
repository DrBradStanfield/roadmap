/**
 * Library pages: colorectal, breast and cervical screening. DRAFT clinical text,
 * unapproved. Authorities named as evidence-screening.ts and roadmap_text.html
 * record them; library.test.ts pins each age and interval to the screening table.
 */
import { bullets, note, p, view, type LibraryPage } from './types';

const ACS = { label: 'American Cancer Society – Screening Guidelines', url: 'https://www.cancer.org/cancer/screening/american-cancer-society-guidelines-for-the-early-detection-of-cancer.html' };

export const COLORECTAL_PAGE: LibraryPage = {
  id: 'screening-colorectal',
  title: 'Colorectal (bowel) cancer screening',
  summary: 'Stool tests and colonoscopy: who guidelines screen, how often, and where Dr Brad starts earlier.',
  group: 'Screening',
  draft: true,
  sections: [
    { heading: 'What it is', blocks: [
      p('Screening looks for bowel cancer, or polyps that can become cancer, in people who feel well. Stool tests and sigmoidoscopy have lowered deaths from bowel cancer in trials.'),
      p('No test finds every cancer. A stool test (FIT) finds about 74% of bowel cancers in one round. Colonoscopy has rare serious harms: about 3 bowel tears and 15 major bleeds per 10,000 procedures.'),
    ] },
    { heading: 'What guidelines recommend', blocks: [
      bullets(
        'The American Cancer Society recommends starting at 45 for people at average risk and continuing through 75.',
        'It lists a stool test (FIT) every year and a colonoscopy every 10 years, among other tests, as equal options.',
        'From 76 to 85, whether to keep screening is an individual decision. From 86, screening is generally stopped.',
        'After a positive stool test, the next step is a colonoscopy. The American Cancer Society advises having it within 6 months.',
        'The US Preventive Services Task Force strongly recommends screening from 50 to 75, and recommends it from 45 to 49.',
      ),
      note('These schedules are for people at average risk. They do not apply to people with Lynch syndrome, familial adenomatous polyposis, inflammatory bowel disease, past bowel cancer or past precancerous polyps, or a family history of bowel cancer. Those people need their own plan from a doctor.'),
    ] },
    { heading: 'Where the plan differs', blocks: [
      view(
        'Dr Brad recommends starting colorectal screening at 35, because colorectal cancer in adults under 50 has become more common in many countries since the mid-1990s. This is his recommendation, not the official guideline.',
        'He suggests a stool test (FIT) every year until 55, then a colonoscopy every 10 years. This order is his suggestion; the American Cancer Society treats these tests as equal options.',
        'After a positive test and a colonoscopy, follow the repeat interval in the colonoscopy report, which depends on what was found. If the report gave none, he suggests repeating the colonoscopy every 3 years. This default is his, not a guideline figure.',
      ),
    ] },
    { heading: 'Symptoms are not screening', blocks: [
      p('See a doctor for a change in your usual bowel habit, blood in your poo, tummy pain or a lump, or losing weight without trying, whatever your last test showed. Black or dark red poo, or bloody diarrhoea, needs an urgent appointment.'),
    ] },
  ],
  sources: [
    ACS,
    { label: 'Wolf 2018 – Colorectal cancer screening for average-risk adults: 2018 guideline update from the American Cancer Society (CA Cancer J Clin)', url: 'https://doi.org/10.3322/caac.21457' },
    { label: 'Siegel 2019 – Rising early-onset colorectal cancer globally (Gut)', url: 'https://doi.org/10.1136/gutjnl-2019-319511' },
    { label: 'Lin 2021 – Screening for colorectal cancer: updated evidence report and systematic review (JAMA)', url: 'https://pubmed.ncbi.nlm.nih.gov/34003220/' },
    { label: 'USPSTF 2021 – Screening for colorectal cancer (JAMA)', url: 'https://pubmed.ncbi.nlm.nih.gov/34003218/' },
    { label: 'Wolf 2026 – Colorectal cancer screening: an update to the American Cancer Society guideline (CA Cancer J Clin)', url: 'https://pubmed.ncbi.nlm.nih.gov/42200680/' },
    { label: 'NHS – Bowel cancer: symptoms', url: 'https://www.nhs.uk/conditions/bowel-cancer/symptoms/' },
  ],
};

export const BREAST_PAGE: LibraryPage = {
  id: 'screening-breast',
  title: 'Breast cancer screening',
  summary: 'Mammograms: when they start, how often, and their benefits and harms.',
  group: 'Screening',
  draft: true,
  sections: [
    { heading: 'What it is', blocks: [
      p('A mammogram is an X-ray of the breast that can find cancer before it causes symptoms. In invited women, mammograms lowered breast cancer deaths by about 20%.'),
      p('Screening has harms too. It finds some cancers that would never have caused harm: a UK review estimated that 11% of breast cancers found in invited women are overdiagnosed. Yearly screening brings more false alarms than screening every 2 years (61% against 42% of women over 10 years).'),
    ] },
    { heading: 'What guidelines recommend', blocks: [
      p('The American Cancer Society recommends:'),
      bullets(
        '40 to 44: women may choose to start yearly mammograms.',
        '45 to 54: a mammogram every year.',
        '55 and over: every year, or every 2 years, for as long as a woman is in good health and expected to live 10 more years or longer.',
      ),
      p('The US Preventive Services Task Force recommends a mammogram every 2 years from 40 to 74. Evidence is insufficient to judge extra ultrasound or MRI after a normal mammogram in dense breasts.'),
      p('Some women, because of family history, a genetic tendency or other factors, need breast MRI as well as mammograms. Family history may also mean starting earlier.'),
      note('The plan follows the American Cancer Society schedule: it shows breast screening from 40, optional from 40 to 44 and recommended from 45. Dr Brad\'s rule does not differ here.'),
    ] },
    { heading: 'Symptoms are not screening', blocks: [
      p('Know how your breasts normally look and feel. See a doctor for a lump or swelling in the breast, chest or armpit, or any unusual change in the breasts or nipples, whatever your last mammogram showed.'),
    ] },
  ],
  sources: [
    ACS,
    { label: 'USPSTF 2024 – Screening for breast cancer (JAMA)', url: 'https://pubmed.ncbi.nlm.nih.gov/38687503/' },
    { label: 'Independent UK Panel on Breast Cancer Screening 2012 – The benefits and harms of breast cancer screening (Lancet)', url: 'https://pubmed.ncbi.nlm.nih.gov/23117178/' },
    { label: 'Nelson 2016 – Harms of breast cancer screening (Ann Intern Med)', url: 'https://pubmed.ncbi.nlm.nih.gov/26756737/' },
    { label: 'NHS – Breast cancer: symptoms', url: 'https://www.nhs.uk/conditions/breast-cancer/symptoms/' },
  ],
};

export const CERVICAL_PAGE: LibraryPage = {
  id: 'screening-cervical',
  title: 'Cervical cancer screening',
  summary: 'HPV tests and Pap smears: the ages, the intervals, and why HPV testing is preferred.',
  group: 'Screening',
  draft: true,
  sections: [
    { heading: 'What it is', blocks: [
      p('Cervical screening, by an HPV test or a Pap smear, finds precancerous changes caused by human papillomavirus. Treating these changes early prevents cervical cancer from developing.'),
      p('HPV testing protects better than Pap smears. In four trials of 176,464 women, it led to 40% fewer invasive cervical cancers. A swab you take yourself is about as accurate as a clinician\'s sample when the lab uses a PCR-based HPV test.'),
    ] },
    { heading: 'What guidelines recommend', blocks: [
      p('The American Cancer Society recommends:'),
      bullets(
        'Under 25: no screening, because cervical cancer is rare at these ages.',
        '25 to 65: an HPV test every 5 years (preferred), or a Pap smear every 3 years, or an HPV and Pap co-test every 5 years.',
        'Over 65: women with regular normal results in the past 10 years stop testing. Women with a history of serious precancer keep testing for at least 25 years after it was found, even past 65.',
      ),
      p('The US Preventive Services Task Force starts at 21 with Pap smears every 3 years, and from 30 allows an HPV test every 5 years. Most people can stop after a hysterectomy that removed the cervix, if it was not for precancer or cancer.'),
      p('People with a weakened immune system, such as from HIV, a transplant or immune-suppressing medicine, need a different schedule: ask your doctor.'),
      note('The plan follows the American Cancer Society schedule, from 25 to 65. Dr Brad\'s rule does not differ here.'),
    ] },
  ],
  sources: [
    ACS,
    { label: 'Fontham 2020 – Cervical cancer screening for individuals at average risk: ACS guideline (CA Cancer J Clin)', url: 'https://pubmed.ncbi.nlm.nih.gov/32729638/' },
    { label: 'USPSTF 2018 – Screening for cervical cancer (JAMA)', url: 'https://pubmed.ncbi.nlm.nih.gov/30140884/' },
    { label: 'Ronco 2014 – Efficacy of HPV-based screening for prevention of invasive cervical cancer (Lancet)', url: 'https://pubmed.ncbi.nlm.nih.gov/24192252/' },
    { label: 'Arbyn 2018 – HPV testing on self samples (BMJ)', url: 'https://pubmed.ncbi.nlm.nih.gov/30518635/' },
  ],
};
