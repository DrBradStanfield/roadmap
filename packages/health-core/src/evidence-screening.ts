/** Keep in sync with health_roadmap_algorithm.md and roadmap_text.html. */
import type { SuggestionEvidence, SuggestionReference } from './evidence';
import { ENDOMETRIAL_BLEEDING_EVIDENCE, REFS_SCREENING_ACS } from './screening-bleeding';
// ACS prostate screening guideline (November 2026).
const REF_ACS_PROSTATE: SuggestionReference = { label: 'American Cancer Society – Recommendations for Prostate Cancer Early Detection', url: 'https://www.cancer.org/cancer/types/prostate-cancer/detection-diagnosis-staging/acs-recommendations.html' };

export const SCREENING_EVIDENCE: Record<string, SuggestionEvidence> = {
  'screening-colorectal': {
    reason: 'Dr Brad recommends starting colorectal screening at age 35, because colorectal cancer in adults under 50 has become more common in many countries since the mid-1990s. This is his recommendation, not the official guideline: the American Cancer Society recommends starting at 45 for people at average risk and continuing through 75. Dr Brad suggests a stool test (FIT) every year until 55, then a colonoscopy every 10 years. This order is his suggestion; the American Cancer Society lists FIT every year and colonoscopy every 10 years, among other tests, as equal options from 45. After a positive test and a colonoscopy, follow the repeat interval in your colonoscopy report, which depends on what was found; if the report gave none, Dr Brad suggests repeating the colonoscopy every 3 years. This default is his recommendation, not a guideline figure. If a test finds something that needs follow-up, the plan keeps that follow-up, and the repeat test after it, whatever your age: it is part of diagnosis, not routine screening.',
    guidelines: ['ACS 2018'],
    references: [
      ...REFS_SCREENING_ACS,
      { label: 'Siegel 2019 – Rising early-onset colorectal cancer globally (Gut)', url: 'https://doi.org/10.1136/gutjnl-2019-319511' },
      { label: 'Wolf 2018 – Colorectal cancer screening for average-risk adults: 2018 guideline update from the American Cancer Society (CA Cancer J Clin)', url: 'https://doi.org/10.3322/caac.21457' },
    ],
  },

  'screening-breast': {
    reason: 'Mammography screening reduces breast cancer mortality by detecting cancers early, when treatment is most effective. The ACS recommends annual mammograms starting at age 45 (optional from 40). The benefits and appropriate frequency should be discussed with your doctor based on your individual risk.',
    guidelines: ['ACS'],
    references: REFS_SCREENING_ACS,
  },

  'screening-cervical': {
    reason: 'Cervical screening (HPV testing or Pap smear) detects precancerous changes caused by human papillomavirus. Catching these changes early prevents cervical cancer from developing. HPV testing every 5 years is now preferred over Pap smears every 3 years due to higher sensitivity. The American Cancer Society also accepts an HPV and Pap co-test every 5 years, and a self-collected HPV test every 3 years ordered by your doctor; a positive self-collected test needs a sample collected by your doctor. A Pap test alone every 3 years is for when none of these is possible. The American Cancer Society\'s 2020 guideline advises stopping after 65 only for people with no CIN2 or worse (serious pre-cancer) in the past 25 years and adequate normal screening in the past 10 years, so the plan keeps an abnormal result\'s follow-up past 65.',
    guidelines: ['ACS'],
    references: [
      ...REFS_SCREENING_ACS,
      { label: 'American Cancer Society – Cervical Cancer Screening Guideline', url: 'https://www.cancer.org/cancer/types/cervical-cancer/detection-diagnosis-staging/cervical-cancer-screening-guidelines.html' },
      { label: 'Fontham 2020 – Cervical cancer screening for individuals at average risk: 2020 guideline update from the American Cancer Society (CA Cancer J Clin)', url: 'https://doi.org/10.3322/caac.21628' },
    ],
  },

  'screening-lung': {
    reason: 'The American Cancer Society (2023) recommends annual low-dose CT screening for adults aged 50–80 who smoke or used to smoke and have a smoking history of 20 pack-years or more, however long ago they quit. The USPSTF (2021) also limits it to people who quit within the past 15 years; this plan follows the ACS because it does not ask when you quit. Low-dose CT can detect lung cancer at an early, treatable stage, significantly reducing lung cancer mortality. If a scan finds something that needs follow-up, the plan keeps that follow-up, and the repeat scan after it, even past age 80 or below 20 pack-years: it is part of diagnosis, not routine screening.',
    guidelines: ['ACS 2023', 'USPSTF 2021'],
    references: [
      ...REFS_SCREENING_ACS,
      { label: 'Wolf 2023 – Screening for lung cancer: 2023 guideline update from the American Cancer Society (CA Cancer J Clin)', url: 'https://doi.org/10.3322/caac.21811' },
      { label: 'USPSTF – Lung Cancer Screening Recommendation', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/lung-cancer-screening' },
    ],
  },

  'screening-prostate': {
    reason: 'Prostate cancer screening via PSA testing is a shared decision between patient and doctor. The American Cancer Society (November 2026) recommends screening from 50 to 69 for men at average risk, and from 45 to 69 for Black men and men with a close relative (father, brother or son) who has had prostate cancer. Within those ages, it recommends a PSA test every year for Black men. For other men with a family history, it recommends every year if a close relative was diagnosed before 65 or more than one has had prostate cancer, and every 2 years if one close relative was diagnosed at 65 or older. The tool does not ask about these risks, so its suggestions do not depend on them. The benefits (early detection) must be weighed against the risks (overdiagnosis and overtreatment of slow-growing cancers). Long-term follow-up of the Prostate Cancer Prevention Trial showed that 5-alpha reductase inhibitors can reduce prostate cancer incidence. If you choose to be tested, Dr Brad suggests retesting every 2 years if your PSA is below 2.5 ng/mL, and every year if it is 2.5 or higher. These intervals are his suggestion, based on earlier American Cancer Society guidance. The Society\'s November 2026 guideline sets the interval by age and risk instead. From 70 the benefit of screening is less clear. The Society does not recommend screening from 75, says very healthy men of 75 to 79 may continue after a discussion with their doctor, and discourages it after 80. Dr Brad suggests screening through 79 for healthy men. The tool does not ask about your health, so it cannot tell whether this applies to you.',
    guidelines: [],
    references: [
      ...REFS_SCREENING_ACS,
      { label: 'Goodman 2019 – Finasteride & prostate cancer mortality (NEJM)', url: 'https://doi.org/10.1056/NEJMc1809961' },
      // ACS 2026 sets intervals by age and risk. The 2.5 ng/mL intervals are Dr Brad's,
      // based on earlier ACS guidance.
      REF_ACS_PROSTATE,
    ],
  },

  'screening-prostate-elevated': {
    reason: 'The American Cancer Society recommends further tests from a PSA of 3 ng/mL in men under 70, and from 6.5 ng/mL at 70 and over; some doctors use other levels, such as 2.5 or 4. The tool uses your age on the day of each test. A raised PSA can have several causes, including an enlarged prostate (benign prostatic hyperplasia), infection or prostate cancer, and a lower level does not rule out cancer. Your doctor can help find the cause. Dr Brad suggests repeating the PSA every 3 months while it stays at or above that level, whether or not you chose routine screening, until you turn 80. This is his suggestion; the Society advises repeating a high PSA to confirm it, preferably 2 weeks to 3 months later, and most men with a confirmed high PSA then have a prostate MRI or a biomarker test.',
    guidelines: [],
    references: [
      ...REFS_SCREENING_ACS,
      { label: 'American Cancer Society – Screening Tests for Prostate Cancer', url: 'https://www.cancer.org/cancer/types/prostate-cancer/detection-diagnosis-staging/tests.html' },
      // ACS advises confirmation preferably 2 weeks to 3 months later.
      REF_ACS_PROSTATE,
    ],
  },

  'screening-endometrial-bleeding': ENDOMETRIAL_BLEEDING_EVIDENCE,

  'screening-endometrial': {
    reason: 'Women at menopause should be aware of the symptoms of endometrial cancer, particularly unexpected vaginal bleeding. The ACS recommends that women be informed about risks and symptoms at the onset of menopause.',
    guidelines: ['ACS'],
    references: REFS_SCREENING_ACS,
  },

  'screening-dexa': {
    reason: 'A DEXA scan measures bone mineral density and can detect osteoporosis before a fracture occurs. Early detection allows treatment with medicines that reduce fracture risk. Dr Brad recommends a scan for all women from 50 and all men from 60. This is earlier than the official guidelines. The USPSTF (2025) recommends screening women 65 and older, and postmenopausal women under 65 at increased risk; for men it found the evidence insufficient to judge. The Bone Health and Osteoporosis Foundation (2022) recommends testing women 65 and older and men 70 and older, and younger postmenopausal women and men aged 50 to 69 with risk factors.',
    guidelines: ['USPSTF 2025', 'BHOF 2022'],
    references: [
      { label: 'USPSTF 2025 – Screening for osteoporosis to prevent fractures: recommendation statement (JAMA)', url: 'https://doi.org/10.1001/jama.2024.27154' },
      { label: 'USPSTF – Osteoporosis Screening Recommendation', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/osteoporosis-screening' },
      { label: 'LeBoff 2022 – The clinician\'s guide to prevention and treatment of osteoporosis (Osteoporos Int)', url: 'https://doi.org/10.1007/s00198-021-05900-y' },
    ],
  },
};
