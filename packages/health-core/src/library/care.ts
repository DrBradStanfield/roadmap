/**
 * Library pages: when to seek urgent care, and questions to ask your doctor. DRAFT
 * clinical text, unapproved. Built from the plan's urgent cards, the chat's
 * emergency rule and the guides' "Get help now" and "Common questions" sections.
 */
import { bullets, note, p, type LibraryPage } from './types';

const EMERGENCY_NUMBERS = '(111 in NZ, 000 in Australia, 911 in the US, 999 in the UK)';

export const URGENT_CARE_PAGE: LibraryPage = {
  id: 'urgent-care',
  title: 'When to seek urgent care',
  summary: 'Signs that need an emergency number now, and signs that need a doctor the same day.',
  group: 'Getting care',
  draft: true,
  sections: [
    { heading: 'Call your emergency number now', blocks: [
      p(`Call your local emergency number ${EMERGENCY_NUMBERS}, or go to the nearest emergency department, for signs like these. The list is not complete.`),
      bullets(
        'Chest pain, pressure or tightness, especially if it spreads to the arm, neck or jaw, or comes with breathlessness, sweating or nausea. Do not drive yourself.',
        'Signs of stroke, such as face drooping, arm weakness or slurred speech, even if they pass within minutes.',
        'Severe difficulty breathing, or a severe allergic reaction.',
        'An overdose or poisoning, including a child who swallowed tablets.',
        'Someone unresponsive or very hard to wake, or very low blood sugar with confusion.',
        'A sudden severe ("worst ever") headache, or a seizure.',
        'Vomiting blood, or black stools with faintness.',
        'Sudden, severe belly pain that spreads to the back, which can be pancreatitis.',
        'Heavy bleeding or severe pain in pregnancy, or a possible pregnancy with one-sided lower tummy pain or shoulder-tip pain.',
        'Sudden severe testicular pain.',
        'Signs of sepsis, such as very fast breathing, confusion or slurred speech, blue, pale or blotchy skin, or a rash that does not fade when pressed.',
        'Chemicals in the eye.',
        'A child with a fever who is floppy, hard to wake, has a rash that does not fade, or is under 3 months old, or a toddler with green vomit.',
      ),
    ] },
    { heading: 'Thoughts of suicide or self-harm', blocks: [
      p(`Call your emergency number ${EMERGENCY_NUMBERS}, or a crisis line: in New Zealand call or text 1737; in the US call 988; in the UK call Samaritans on 116 123; in Australia call Lifeline on 13 11 14.`),
      p('For a poisoning, the poison line can also help: New Zealand 0800 764 766; Australia 13 11 26; US 1-800-222-1222; UK call 111.'),
    ] },
    { heading: 'A blood pressure of 180/120 or higher', blocks: [
      p(`A systolic of 180 or more, or a diastolic of 120 or more, is dangerously high. With no symptoms, rest and check again after 5 minutes; if it is still that high, call your doctor. With chest, back or belly pain, shortness of breath, numbness or weakness, a change in vision, difficulty speaking or a sudden severe headache, call your local emergency number ${EMERGENCY_NUMBERS}.`),
    ] },
    { heading: 'During exercise', blocks: [
      p('Stop if you get chest pain, dizziness, fainting, palpitations or unusual breathlessness, and see your doctor before you exercise again. Chest pain needs emergency care, whatever your pulse. So does a racing pulse with fainting, dizziness or breathlessness. A very slow pulse with fainting, dizziness or breathlessness needs prompt medical care.'),
    ] },
    { heading: 'See a doctor the same day', blocks: [
      bullets(
        'A warning sign that has passed, such as fainting during exercise, brief loss of vision in one eye, or one-sided weakness or numbness that recovered. Call the emergency number if it comes back.',
        'Much less urine than usual, severe thirst, vomiting, swollen feet or legs, confusion or drowsiness, or breathlessness when lying down, which can signal sudden kidney injury.',
        'Severe muscle pain, cramps or weakness on a statin, especially with a fever or red or brown urine.',
        'Triglycerides of 500 mg/dL (5.65 mmol/L) or more, which carry a risk of pancreatitis. Guidelines recommend immediate treatment at this level.',
      ),
    ] },
    { heading: 'Book an urgent appointment', blocks: [
      bullets(
        'Any bleeding from the vagina after menopause, even once or only a little.',
        'Black or dark red poo, or bloody diarrhoea.',
        'Coughing up a small streak of blood.',
        'A positive or abnormal screening result: organise the follow-up test soon.',
      ),
      note('This page gives general signs, not a diagnosis. If you are unsure whether something is an emergency, treat it as one.'),
    ] },
  ],
  sources: [
    { label: 'NHLBI – High blood pressure: symptoms (what to do at 180/120)', url: 'https://www.nhlbi.nih.gov/health/high-blood-pressure/symptoms' },
    { label: 'Gulati 2021 – AHA/ACC chest pain guideline (Circulation)', url: 'https://doi.org/10.1161/CIR.0000000000001029' },
    { label: 'Franklin 2020 – Exercise-related acute cardiovascular events: AHA scientific statement (Circulation)', url: 'https://doi.org/10.1161/CIR.0000000000000749' },
    { label: 'Kusumoto 2019 – ACC/AHA/HRS bradycardia guideline (Circulation)', url: 'https://doi.org/10.1161/CIR.0000000000000628' },
    { label: 'NHS – Arrhythmia', url: 'https://www.nhs.uk/conditions/arrhythmia/' },
    { label: 'NHS – Heart attack: symptoms', url: 'https://www.nhs.uk/conditions/heart-attack/symptoms/' },
    { label: 'NHS – Stroke: symptoms', url: 'https://www.nhs.uk/conditions/stroke/symptoms/' },
    { label: 'NHS – Acute pancreatitis', url: 'https://www.nhs.uk/conditions/acute-pancreatitis/' },
    { label: 'NHS – Sepsis', url: 'https://www.nhs.uk/conditions/sepsis/' },
    { label: 'NHS – Atorvastatin side effects', url: 'https://www.nhs.uk/medicines/atorvastatin/side-effects-of-atorvastatin/' },
    { label: 'NHS – Post-menopausal bleeding', url: 'https://www.nhs.uk/conditions/post-menopausal-bleeding/' },
    { label: 'NHS – Bleeding from the bottom (rectal bleeding)', url: 'https://www.nhs.uk/conditions/bleeding-from-the-bottom-rectal-bleeding/' },
    { label: 'NHS – Coughing up blood', url: 'https://www.nhs.uk/conditions/coughing-up-blood/' },
  ],
};

export const QUESTIONS_PAGE: LibraryPage = {
  id: 'questions-for-doctor',
  title: 'Questions to ask your doctor',
  summary: 'Questions to take to an appointment, by topic.',
  group: 'Getting care',
  draft: true,
  sections: [
    { heading: 'Before you go', blocks: [
      p('Bring a list of everything you take, including medicines bought without a prescription. Your doctor knows your history and can weigh the questions below against it.'),
    ] },
    { heading: 'Cholesterol', blocks: [
      bullets(
        'Should I have my ApoB and Lp(a) measured?',
        'Could my cholesterol be inherited (familial hypercholesterolaemia), and should my close relatives be tested?',
        'What goal should I aim for, given my heart risk?',
        'If a medicine gives me side effects, what are my options? Should I stop it, or keep taking it until we talk?',
        'Which blood tests do I need before and after starting a cholesterol medicine?',
      ),
    ] },
    { heading: 'Blood pressure', blocks: [
      bullets(
        'Should I check my blood pressure at home, and how do I choose an accurate monitor?',
        'What blood pressure goal is right for me?',
        'Could something be causing my high blood pressure, such as sleep apnoea or another medicine?',
        'Is a potassium salt substitute safe for me?',
      ),
    ] },
    { heading: 'Blood sugar, kidneys and weight', blocks: [
      bullets(
        'Should my HbA1c be confirmed with a repeat test? Is HbA1c reliable for me?',
        'Should I have a urine albumin (ACR) test as well as an eGFR?',
        'What amount of protein is safe for my kidneys?',
        'Which pain relievers are safe for my kidneys?',
        'Would a weight medicine suit me, and do I meet its licence criteria?',
        'How do I keep muscle while I lose weight?',
      ),
    ] },
    { heading: 'Screening', blocks: [
      bullets(
        'When should I start bowel screening, and which test suits me?',
        'Does my family history change when or how I should be screened?',
        'What are the benefits and harms of a PSA test for me?',
        'Do I need a bone density scan, and when?',
        'Could any of my medicines change a test result?',
      ),
    ] },
    { heading: 'Medicines and pregnancy', blocks: [
      bullets(
        'Is this medicine safe if I am pregnant, planning a pregnancy or breastfeeding?',
        'What side effects should I watch for, and which ones mean I should call you?',
      ),
    ] },
  ],
  sources: [
    { label: 'Sniderman 2019 – ApoB & cardiovascular disease (JAMA Cardiol)', url: 'https://doi.org/10.1001/jamacardio.2019.3780' },
    { label: '2026 ACC/AHA Dyslipidemia Guideline (JACC)', url: 'https://doi.org/10.1016/j.jacc.2025.11.016' },
    { label: 'NICE NG238 – Cardiovascular disease: risk assessment and reduction, including lipid modification', url: 'https://www.nice.org.uk/guidance/ng238/chapter/Recommendations' },
    { label: 'NICE NG136 – Hypertension in adults: diagnosis and management', url: 'https://www.nice.org.uk/guidance/ng136/chapter/Recommendations' },
    { label: 'ADA – Standards of Medical Care in Diabetes', url: 'https://diabetesjournals.org/care/issue/47/Supplement_1' },
    { label: 'KDIGO 2024 – Clinical practice guideline for the evaluation and management of CKD', url: 'https://kdigo.org/wp-content/uploads/2024/03/KDIGO-2024-CKD-Guideline.pdf' },
    { label: 'Apovian 2015 – Pharmacological management of obesity: Endocrine Society guideline (JCEM)', url: 'https://academic.oup.com/jcem/article/100/2/342/2813109' },
    { label: 'American Cancer Society – Screening Guidelines', url: 'https://www.cancer.org/cancer/screening/american-cancer-society-guidelines-for-the-early-detection-of-cancer.html' },
  ],
};
