import type { TopicCard, TopicId } from '../plan-sections';
import { STAT_TILE_ABOUT } from '../stat-tile-about';
import { REDUCE_ALCOHOL_ID } from '../suggestions-lifestyle-always';
import type { LibrarySection, LibrarySource } from './types';

export type QuestionCardId = 'weight-sugar' | 'protein' | 'apob' | 'blood-pressure';

export interface QuestionCard {
  readonly id: QuestionCardId;
  readonly topic: Extract<TopicId, 'weight' | 'cholesterol' | 'bloodPressure'>;
  readonly label: string;
  readonly lead: string;
  /** A paragraph between the lead and the first section. */
  readonly intro?: string;
  readonly sections: readonly LibrarySection[];
  readonly sources: readonly LibrarySource[];
}

// Pass the record plan's measures.knownMinor. Unknown age leaves all cards for the topic visible.
export function questionCardsFor(topic: QuestionCard['topic'], { minor }: { minor: boolean | undefined }): readonly QuestionCard[] {
  return offered(QUESTION_CARDS, topic, minor);
}

const offered = (cards: readonly QuestionCard[], topic: QuestionCard['topic'], minor: boolean | undefined) =>
  cards.filter(card => card.topic === topic && (!minor || card.id === 'protein'));

const QUESTION_SLOT: Record<QuestionCardId, 'underRows' | 'amongCards' | 'last'> = {
  'weight-sugar': 'underRows', protein: 'amongCards', apob: 'last', 'blood-pressure': 'last',
};

// underRows follows the value rows. amongCards follows the first cardsAbove plan cards, before medicines.
// last follows everything in the topic, including medicines.
export interface QuestionPlacement { underRows: string[]; amongCards: string[]; cardsAbove: number; last: string[] }

export function cardsAboveQuestions(cards: readonly Pick<TopicCard, 'category' | 'suggestions'>[]): number {
  const last = (test: (card: Pick<TopicCard, 'category' | 'suggestions'>) => boolean) => cards.reduce((at, card, i) => (test(card) ? i : at), -1);
  const alcohol = last(card => card.suggestions.some(s => s.id === REDUCE_ALCOHOL_ID));
  const anchor = alcohol >= 0 ? alcohol : last(card => card.category === 'nutrition');
  return anchor >= 0 ? anchor + 1 : cards.length;
}

// Return plan cards in engine order, or none without a plan.
// Pass knownMinorOf the record's birth data as minor. Known minors get protein alone.
export function placeQuestionCards(
  topicCards: (topic: QuestionCard['topic']) => readonly Pick<TopicCard, 'category' | 'suggestions'>[],
  minor: boolean,
  catalogue: readonly QuestionCard[] = QUESTION_CARDS,
) {
  const topics: Partial<Record<QuestionCard['topic'], QuestionPlacement>> = {};
  const shown = new Set<string>();
  let proteinTarget: string | undefined;
  for (const topic of new Set(catalogue.map(card => card.topic))) {
    const cards = topicCards(topic);
    if (topic === 'weight' && !minor) proteinTarget = cards.flatMap(c => c.suggestions).find(s => s.id === 'protein-target')?.id;
    const placement: QuestionPlacement = { underRows: [], amongCards: [], cardsAbove: cards.length, last: [] };
    for (const card of offered(catalogue, topic, minor)) {
      const slot = (QUESTION_SLOT as Partial<Record<string, keyof typeof placement>>)[card.id];
      if (slot !== 'underRows' && slot !== 'amongCards' && slot !== 'last') throw new Error(`question card ${card.id} has no place on My health`);
      placement[slot].push(card.id);
      shown.add(card.id);
    }
    if (placement.amongCards.length > 0) placement.cardsAbove = cardsAboveQuestions(cards);
    topics[topic] = placement;
  }
  return { cards: catalogue.filter(card => shown.has(card.id)).map(({ topic: _topic, ...card }) => ({
    ...card, foldSources: false, ...(card.id === 'protein' && proteinTarget ? { suggestionId: proteinTarget } : {}),
  })), topics };
}

const fiber = "Fiber: 25 to 35 g a day from whole grains, fruits and vegetables.";
const discussInOrder = "To discuss with your doctor, in this order:";
const noDoses = "No doses are given here. Your doctor chooses the medicine and the dose.";

export const QUESTION_CARDS: readonly QuestionCard[] = [
  {
    id: 'weight-sugar',
    topic: 'weight',
    label: "What is waist-to-height ratio?",
    lead: STAT_TILE_ABOUT.whtr,
    intro: "Fat around the middle raises heart and metabolic risk, even at a healthy weight. Aim for a waist under half your height.",
    sections: [
      {
        heading: "How to measure your waist",
        blocks: [
          { kind: 'bullets', items: [
            "Stand up straight and breathe out normally. Don't pull your stomach in.",
            "Wrap the tape around your bare belly, halfway between your lowest rib and the top of your hip bone.",
            "Keep the tape level and snug, without pressing into the skin.",
            "Measure at the same time of day each time.",
          ] },
        ],
      },
      {
        heading: "Food",
        blocks: [
          { kind: 'bullets', items: [
            "Protein: about 1.2 g per kg of ideal body weight a day, to support muscle.",
            fiber,
            "Whole foods: mostly whole, unprocessed carbohydrates, such as fruits, vegetables, whole grains and legumes.",
            "Limit processed carbs, such as white bread and pastries, which can spike blood sugar.",
            "Less alcohol, which is high in calories.",
          ] },
        ],
      },
      {
        heading: "Exercise",
        blocks: [
          { kind: 'paragraph', text: "In a large trial, aiming for 7% weight loss and 150 minutes of activity a week cut new cases of type 2 diabetes by 58%." },
          { kind: 'bullets', items: [
            "At least 150 minutes of moderate cardio a week, or 75 vigorous, or a mix (vigorous minutes count double).",
            "2 to 3 resistance training sessions a week, working all major muscle groups.",
            "Strength training and enough protein help keep muscle during weight loss.",
            "Walk more each day, and break up long spells of sitting.",
          ] },
        ],
      },
      {
        heading: "Medicines",
        blocks: [
          { kind: 'paragraph', text: discussInOrder },
          { kind: 'steps', items: [
            "A GLP-1 medicine, such as Tirzepatide or Semaglutide: it mimics gut hormones that regulate appetite and blood sugar.",
            "A higher dose, or a switch to Tirzepatide, which acts on both the GIP and GLP-1 receptors.",
            "An SGLT2 inhibitor, such as Empagliflozin or Dapagliflozin: it makes the kidneys pass extra glucose.",
          ] },
        ],
      },
      {
        heading: "About these medicines",
        blocks: [
          { kind: 'bullets', items: [
            "Average weight loss in the main GLP-1 trials was about 15 to 21%. Weight usually returns when they stop.",
            "Nausea, vomiting, diarrhoea and constipation are common and usually improve.",
            "Weight medicines are licensed at a BMI of 30 or more, or 27 or more with a weight-related condition.",
            "SGLT2 inhibitors are diabetes medicines. For weight alone, that step is Dr Brad's view.",
            "GLP-1 medicines are stopped before a planned pregnancy or when one is found.",
          ] },
          { kind: 'note', text: noDoses },
        ],
      },
    ],
    sources: [
      { label: "Ashwell 2012 – WHtR better than BMI for cardiometabolic risk (Obes Rev)", url: "https://doi.org/10.1111/j.1467-789X.2011.00952.x" },
      { label: "Knowler 2002 – Diabetes Prevention Program: lifestyle or metformin & incidence of type 2 diabetes (NEJM)", url: "https://doi.org/10.1056/NEJMoa012512" },
      { label: "Jäger 2017 – ISSN position stand: protein & exercise", url: "https://doi.org/10.1186/s12970-017-0177-8" },
      { label: "Reynolds 2019 – Carbohydrate quality & human health (Lancet meta-analyses)", url: "https://doi.org/10.1016/S0140-6736(18)31809-9" },
      { label: "Bull 2020 – WHO guidelines on physical activity and sedentary behaviour (Br J Sports Med)", url: "https://doi.org/10.1136/bjsports-2020-102955" },
      { label: "Piercy 2018 – Physical Activity Guidelines for Americans (JAMA)", url: "https://doi.org/10.1001/jama.2018.14854" },
      { label: "Wilding 2021 – Semaglutide for overweight/obesity: STEP 1 trial (NEJM)", url: "https://doi.org/10.1056/NEJMoa2032183" },
      { label: "Jastreboff 2022 – Tirzepatide once weekly for the treatment of obesity: SURMOUNT-1 (NEJM)", url: "https://doi.org/10.1056/NEJMoa2206038" },
      { label: "Aronne 2025 – SURMOUNT-5: tirzepatide vs semaglutide for obesity (NEJM)", url: "https://doi.org/10.1056/NEJMoa2416394" },
      { label: "Wilding 2022 – Weight regain after semaglutide withdrawal (Diabetes Obes Metab)", url: "https://doi.org/10.1111/dom.14725" },
      { label: "Zinman 2015 – EMPA-REG OUTCOME: empagliflozin CV outcomes (NEJM)", url: "https://doi.org/10.1056/NEJMoa1504720" },
      { label: "Apovian 2015 – Pharmacological management of obesity: Endocrine Society guideline (JCEM)", url: "https://academic.oup.com/jcem/article/100/2/342/2813109" },
    ],
  },
  {
    id: 'protein',
    topic: 'weight',
    label: "How much protein do I need?",
    lead: "About 1.2 g of protein per kg of ideal body weight a day supports muscle.",
    sections: [
      {
        heading: "Why it matters",
        blocks: [
          { kind: 'bullets', items: [
            "Protein repairs tissue, builds muscle, and makes enzymes and hormones.",
            "Eating enough helps guard against muscle loss with age (sarcopenia).",
            "Added to strength training, more protein improved strength and lean mass, up to about 1.6 g per kg a day.",
          ] },
        ],
      },
      {
        heading: "How much",
        blocks: [
          { kind: 'bullets', items: [
            "Ideal body weight comes from height and sex (the Peterson formula).",
            "For an ideal body weight of 78 kg, that is about 94 g a day.",
            "With an eGFR below 45, Dr Brad lowers it to 1.0 g per kg.",
            "With kidney disease, ask your doctor what amount is safe for your kidneys.",
          ] },
        ],
      },
      {
        heading: "Where to find it",
        blocks: [
          { kind: 'bullets', items: [
            "Legumes: beans, lentils, chickpeas and peas.",
            "Tofu, tempeh and edamame.",
            "Unsalted nuts and seeds, such as almonds and walnuts.",
            "Fish and seafood, such as salmon, tuna and mackerel.",
            "Eggs, chicken, and lean dairy such as Greek yogurt and cottage cheese.",
          ] },
        ],
      },
      {
        heading: "Good to know",
        blocks: [
          { kind: 'bullets', items: [
            "Plant protein, such as beans, lentils and nuts, is linked with lower death rates.",
            "Many ultra-processed \"high protein\" bars and snacks contain added sugar and sodium.",
            "A pea protein powder can help when food alone falls short.",
          ] },
        ],
      },
    ],
    sources: [
      { label: "Jäger 2017 – ISSN position stand: protein & exercise", url: "https://doi.org/10.1186/s12970-017-0177-8" },
      { label: "Morton 2018 – Protein & muscle gains (Br J Sports Med meta-analysis)", url: "https://doi.org/10.1136/bjsports-2017-097608" },
      { label: "Tagawa 2021 – Protein dose-response for muscle mass (Nutr Rev)", url: "https://doi.org/10.1093/nutrit/nuaa104" },
      { label: "Naghshi 2020 – Protein & all-cause mortality (BMJ meta-analysis)", url: "https://doi.org/10.1136/bmj.m2412" },
      { label: "Haghighatdoost 2023 – Animal and plant protein sources and all-cause mortality (Sci Rep)", url: "https://doi.org/10.1038/s41598-023-30455-9" },
      { label: "Peterson 2016 – Universal equation for ideal body weight (Am J Clin Nutr)", url: "https://doi.org/10.3945/ajcn.115.121178" },
      { label: "KDIGO 2024 – Clinical practice guideline for the evaluation and management of CKD", url: "https://kdigo.org/wp-content/uploads/2024/03/KDIGO-2024-CKD-Guideline.pdf" },
    ],
  },
  {
    id: 'apob',
    topic: 'cholesterol',
    label: "How do I lower my ApoB?",
    lead: "ApoB counts the particles that carry cholesterol into the artery wall, where they start plaque.",
    sections: [
      {
        heading: "Food",
        blocks: [
          { kind: 'bullets', items: [
            "Swap saturated fat (butter, fatty meat, coconut oil) for unsaturated fat (olive oil, nuts, seeds, oily fish).",
            "Oats, walnuts, almonds, ground flaxseed and edamame lower LDL too.",
            fiber,
            "Psyllium husk (about 10 g a day) is a soluble fibre that is well tolerated even with IBS or IBD.",
            "Together, these changes may lower LDL by 15 to 25%.",
          ] },
        ],
      },
      {
        heading: "Medicines",
        blocks: [
          { kind: 'paragraph', text: discussInOrder },
          { kind: 'steps', items: [
            "A low-dose statin, such as Rosuvastatin: it blocks cholesterol production in the liver.",
            "Ezetimibe: it blocks absorption in the gut and lowers LDL a further 15 to 20%.",
            "A higher statin dose, or a more potent statin.",
            "A PCSK9 inhibitor: an injection that can lower LDL a further 50 to 60%.",
          ] },
        ],
      },
      {
        heading: "If a statin is not tolerated",
        blocks: [
          { kind: 'steps', items: [
            "A PCSK9 inhibitor.",
            "Ezetimibe.",
            "Bempedoic acid: it lowered major cardiovascular events by 13% in people who could not take a statin.",
          ] },
        ],
      },
      {
        heading: "Good to know",
        blocks: [
          { kind: 'bullets', items: [
            "Guideline ApoB goals run from below 90 to below 55 mg/dL, by heart risk. Dr Brad aims for below 50 mg/dL (0.5 g/L).",
            "Guidelines name a statin first. Adding ezetimibe before a higher statin dose is Dr Brad's order.",
            "In blinded trials, muscle pain was about as common on placebo (26.6%) as on a statin (27.1%).",
            "The FDA advises most people to stop a statin once they know they are pregnant, and NICE advises stopping 3 months before trying to conceive. Talk to your doctor.",
            "Bempedoic acid: not recommended in pregnancy; talk to your doctor if you are pregnant or planning to be.",
            "Ezetimibe and PCSK9 inhibitors: not studied enough in pregnancy: talk to your doctor if you are pregnant or planning to be.",
          ] },
          { kind: 'note', text: noDoses },
        ],
      },
    ],
    sources: [
      { label: "2026 ACC/AHA Dyslipidemia Guideline (JACC)", url: "https://doi.org/10.1016/j.jacc.2025.11.016" },
      { label: "Mach 2020 – ESC/EAS Dyslipidaemia Guidelines (Eur Heart J)", url: "https://doi.org/10.1093/eurheartj/ehz455" },
      { label: "Sniderman 2019 – ApoB & cardiovascular disease (JAMA Cardiol)", url: "https://doi.org/10.1001/jamacardio.2019.3780" },
      { label: "Jenkins 2011 – Portfolio Diet effect on LDL cholesterol (JAMA)", url: "https://doi.org/10.1001/jama.2011.1202" },
      { label: "Jovanovski 2018 – Psyllium, LDL, non-HDL and apoB meta-analysis (Am J Clin Nutr)", url: "https://doi.org/10.1093/ajcn/nqy115" },
      { label: "Reynolds 2019 – Carbohydrate quality & human health (Lancet meta-analyses)", url: "https://doi.org/10.1016/S0140-6736(18)31809-9" },
      { label: "Ibanez 2021 – PESA study: subclinical atherosclerosis progression (JACC)", url: "https://doi.org/10.1016/j.jacc.2021.05.011" },
      { label: "Kim 2022 – RACING: moderate-intensity statin plus ezetimibe vs high-intensity statin (Lancet)", url: "https://doi.org/10.1016/S0140-6736(22)00916-3" },
      { label: "Nissen 2023 – CLEAR Outcomes: bempedoic acid in statin-intolerant patients (NEJM)", url: "https://doi.org/10.1056/NEJMoa2215024" },
      { label: "CTT 2022 – Effect of statin therapy on muscle symptoms (Lancet)", url: "https://doi.org/10.1016/S0140-6736(22)01545-8" },
      { label: "FDA 2021 – Statins in pregnancy: strongest warning removed, most patients should still stop", url: "https://www.fda.gov/drugs/drug-safety-and-availability/fda-requests-removal-strongest-warning-against-using-cholesterol-lowering-statins-during-pregnancy" },
    ],
  },
  {
    id: 'blood-pressure',
    topic: 'bloodPressure',
    label: "How do I lower my blood pressure?",
    lead: "High blood pressure usually causes no symptoms, so measuring it is the only way to know.",
    sections: [
      {
        heading: "Food",
        blocks: [
          { kind: 'bullets', items: [
            "Sodium below 1,500 mg a day. Most excess sodium comes from processed food.",
            "Potassium-rich food, 3,500 to 5,000 mg a day, but only with an eGFR of 45 or more.",
            fiber,
            "Reduce alcohol, and ideally stop it completely.",
          ] },
        ],
      },
      {
        heading: "Exercise, weight and sleep",
        blocks: [
          { kind: 'bullets', items: [
            "At least 150 minutes of moderate cardio a week, plus 2 to 3 resistance training sessions.",
            "Weight loss: blood pressure fell by about 1 mmHg for each kilogram lost.",
            "7 to 9 hours of sleep a night.",
          ] },
        ],
      },
      {
        heading: "Medicines",
        blocks: [
          { kind: 'paragraph', text: "Four classes are first choices, to discuss with your doctor:" },
          { kind: 'bullets', items: [
            "ACE inhibitors, which can cause a cough.",
            "ARBs (angiotensin II receptor blockers).",
            "Calcium channel blockers, which can cause ankle swelling.",
            "Thiazide-type diuretics.",
          ] },
          { kind: 'note', text: "ACE inhibitors and ARBs can harm an unborn baby. No doses are given here. Your doctor chooses the medicine and the dose." },
        ],
      },
      {
        heading: "Measuring at home",
        blocks: [
          { kind: 'bullets', items: [
            "Use an automated upper-arm cuff that fits snugly.",
            "Sit quietly for a few minutes first. Caffeine, alcohol, tobacco and exercise all change the reading.",
            "Dr Brad aims for below 120/80 under 65, and below 130/80 from 65.",
          ] },
        ],
      },
      {
        heading: "180/120 or higher",
        blocks: [
          { kind: 'bullets', items: [
            "With no symptoms, rest and check again after 5 minutes. If it is still that high, call your doctor.",
            "With chest, back or belly pain, shortness of breath, numbness or weakness, a change in vision, difficulty speaking or a sudden severe headache, call your local emergency number.",
          ] },
          { kind: 'note', text: "111 in NZ, 000 in Australia, 911 in the US, 999 in the UK." },
        ],
      },
    ],
    sources: [
      { label: "Whelton 2017 – ACC/AHA Blood Pressure Guideline (Hypertension)", url: "https://doi.org/10.1161/HYP.0000000000000065" },
      { label: "Gulati 2025 – 2025 AHA/ACC High Blood Pressure Guideline-at-a-Glance (JACC)", url: "https://doi.org/10.1016/j.jacc.2025.07.010" },
      { label: "Charchar 2023 – ISH lifestyle management of hypertension", url: "https://doi.org/10.1097/HJH.0000000000003563" },
      { label: "Filippini 2021 – Sodium reduction & blood pressure (Circulation)", url: "https://doi.org/10.1161/CIRCULATIONAHA.120.050371" },
      { label: "Hartley 2016 – Fibre may lower cholesterol and diastolic blood pressure (Cochrane Review)", url: "https://doi.org/10.1002/14651858.CD011472.pub2" },
      { label: "Neter 2003 – Influence of weight reduction on blood pressure (Hypertension)", url: "https://doi.org/10.1161/01.HYP.0000094221.86888.AE" },
      { label: "SPRINT 2015 – Intensive BP lowering <120 mmHg (NEJM)", url: "https://doi.org/10.1056/NEJMoa1511939" },
      { label: "Liu 2024 – ESPRIT: intensive BP lowering incl. diabetes (Lancet)", url: "https://doi.org/10.1016/S0140-6736(24)01028-6" },
      { label: "MedlinePlus – Measuring blood pressure", url: "https://medlineplus.gov/lab-tests/measuring-blood-pressure/" },
      { label: "NHLBI – High blood pressure: symptoms (what to do at 180/120)", url: "https://www.nhlbi.nih.gov/health/high-blood-pressure/symptoms" },
    ],
  },
];
