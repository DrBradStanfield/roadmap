import Foundation

/// A question card: a button on a My health section, under a fixed label (Brad 2026-12-11), that opens static education text.
/// The same card for every reader: it reads no record, and nothing in it is picked or marked by a value.
/// Each line is the repo's own (the library drafts, the plan's cards and their evidence, the algorithm,
/// roadmap_text.html), cut to one short line; the report for Brad lists each line's source and any joined wording.
/// No Metformin anywhere (Brad 2026-12-09).
struct QuestionCard: Identifiable, Equatable, Sendable {
    typealias Section = LibraryPage.Section
    typealias Source = LibraryPage.Source

    let id: String
    /// The button's words on My health, fixed (Brad 2026-12-11).
    let label: String
    /// The guide's title when open: its question.
    let title: String
    /// One line under the title.
    let lead: String
    /// "What numbers to look at" (`numbersTitle`), a callout under the lead: each line copied from the library pages
    /// or the card itself (two shortened from them, with the same numbers), each label a My health measure name
    /// (Brad 2026-12-11; held by scripts/question-card-numbers.test.ts). Empty: none.
    var numbers: [NumbersGroup] = []
    /// The callout's closing note, drawn small and last; nil: none.
    var numbersNote: String? = nil
    /// A few short sections, each a small heading over bullets or numbered steps.
    let sections: [Section]
    let sources: [Source]

    static let numbersTitle = "What numbers to look at"

    /// A run of callout lines, under a small label when the lines do not name their measure.
    struct NumbersGroup: Equatable, Sendable {
        var label: String? = nil
        let lines: [String]
    }
}

private func bullets(_ heading: String, intro: String? = nil, _ items: [String], note: String? = nil) -> LibraryPage.Section {
    section(heading, intro: intro, .bullets(items), note: note)
}

private func steps(_ heading: String, intro: String? = nil, _ items: [String], note: String? = nil) -> LibraryPage.Section {
    section(heading, intro: intro, .steps(items), note: note)
}

private func section(_ heading: String, intro: String?, _ list: LibraryPage.Block, note: String?) -> LibraryPage.Section {
    LibraryPage.Section(heading: heading, blocks: [intro.map(LibraryPage.Block.paragraph), list, note.map(LibraryPage.Block.note)].compactMap { $0 })
}

private let discussInOrder = "To discuss with your doctor, in this order:"
private let noDoses = "No doses are given here. Your doctor chooses the medicine and the dose."
private let fiber = "Fiber: 25 to 35 g a day from whole grains, fruits and vegetables."

extension QuestionCard {
    /// Weight & blood sugar: food, exercise, then the weight medicines in the plan's order (Brad 2026-12-09).
    static let weightAndSugar = QuestionCard(
        id: "weight-sugar",
        label: "Lower weight & blood sugar (diet, GLP-1s & more)",
        title: "How do I lower my weight and blood sugar?",
        lead: "In a large trial, aiming for 7% weight loss and 150 minutes of activity a week cut new cases of type 2 diabetes by 58%.",
        numbers: [
            NumbersGroup(label: "BMI", lines: [
                "18.5 to 24.9: normal.",
                "25 to 29.9: normal when the waist is under half the height; overweight range when it is not, or when no waist is on record.",
                "30 or more: obesity range.",
            ]),
            NumbersGroup(label: "HbA1c", lines: [
                "Below 5.7% (38.8 mmol/mol): normal.",
                "5.7% to 6.4% (38.8 to 47.4 mmol/mol): the prediabetes range.",
                "6.5% (47.5 mmol/mol) or more: the diabetes range.",
            ]),
            NumbersGroup(lines: [
                "Weight medicines are licensed at a BMI of 30 or more, or 27 or more with a weight-related condition.",
            ]),
        ],
        numbersNote: "A range is not a diagnosis. Your doctor confirms one.",
        sections: [
            bullets("Food", [
                "Protein: about 1.2 g per kg of ideal body weight a day, to support muscle.",
                fiber,
                "Whole foods: mostly whole, unprocessed carbohydrates, such as fruits, vegetables, whole grains and legumes.",
                "Limit processed carbs, such as white bread and pastries, which can spike blood sugar.",
                "Less alcohol, which is high in calories.",
            ]),
            bullets("Exercise", [
                "At least 150 minutes of moderate cardio a week, or 75 vigorous, or a mix (vigorous minutes count double).",
                "2 to 3 resistance training sessions a week, working all major muscle groups.",
                "Strength training and enough protein help keep muscle during weight loss.",
                "Walk more each day, and break up long spells of sitting.",
            ]),
            steps("Medicines", intro: discussInOrder, [
                "A GLP-1 medicine, such as Tirzepatide or Semaglutide: it mimics gut hormones that regulate appetite and blood sugar.",
                "A higher dose, or a switch to Tirzepatide, which acts on both the GIP and GLP-1 receptors.",
                "An SGLT2 inhibitor, such as Empagliflozin or Dapagliflozin: it makes the kidneys pass extra glucose.",
            ]),
            bullets("About these medicines", [
                "Average weight loss in the main GLP-1 trials was about 15 to 21%. Weight usually returns when they stop.",
                "Nausea, vomiting, diarrhoea and constipation are common and usually improve.",
                "SGLT2 inhibitors are diabetes medicines. For weight alone, that step is Dr Brad's view.",
                "GLP-1 medicines are stopped before a planned pregnancy or when one is found.",
            ], note: noDoses),
        ],
        sources: [
            Source(label: "Knowler 2002 – Diabetes Prevention Program: lifestyle or metformin & incidence of type 2 diabetes (NEJM)", url: "https://doi.org/10.1056/NEJMoa012512"),
            Source(label: "Jäger 2017 – ISSN position stand: protein & exercise", url: "https://doi.org/10.1186/s12970-017-0177-8"),
            Source(label: "Reynolds 2019 – Carbohydrate quality & human health (Lancet meta-analyses)", url: "https://doi.org/10.1016/S0140-6736(18)31809-9"),
            Source(label: "Bull 2020 – WHO guidelines on physical activity and sedentary behaviour (Br J Sports Med)", url: "https://doi.org/10.1136/bjsports-2020-102955"),
            Source(label: "Piercy 2018 – Physical Activity Guidelines for Americans (JAMA)", url: "https://doi.org/10.1001/jama.2018.14854"),
            Source(label: "Wilding 2021 – Semaglutide for overweight/obesity: STEP 1 trial (NEJM)", url: "https://doi.org/10.1056/NEJMoa2032183"),
            Source(label: "Jastreboff 2022 – Tirzepatide once weekly for the treatment of obesity: SURMOUNT-1 (NEJM)", url: "https://doi.org/10.1056/NEJMoa2206038"),
            Source(label: "Aronne 2025 – SURMOUNT-5: tirzepatide vs semaglutide for obesity (NEJM)", url: "https://doi.org/10.1056/NEJMoa2416394"),
            Source(label: "Wilding 2022 – Weight regain after semaglutide withdrawal (Diabetes Obes Metab)", url: "https://doi.org/10.1111/dom.14725"),
            Source(label: "Zinman 2015 – EMPA-REG OUTCOME: empagliflozin CV outcomes (NEJM)", url: "https://doi.org/10.1056/NEJMoa1504720"),
            Source(label: "Apovian 2015 – Pharmacological management of obesity: Endocrine Society guideline (JCEM)", url: "https://academic.oup.com/jcem/article/100/2/342/2813109"),
        ])

    /// Protein, in Weight & blood sugar.
    static let protein = QuestionCard(
        id: "protein",
        label: "How much protein do I need?",
        title: "How much protein do I need?",
        lead: "About 1.2 g of protein per kg of ideal body weight a day supports muscle.",
        sections: [
            bullets("Why it matters", [
                "Protein repairs tissue, builds muscle, and makes enzymes and hormones.",
                "Eating enough helps guard against muscle loss with age (sarcopenia).",
                "Added to strength training, more protein improved strength and lean mass, up to about 1.6 g per kg a day.",
            ]),
            bullets("How much", [
                "Ideal body weight comes from height and sex (the Peterson formula).",
                "For an ideal body weight of 78 kg, that is about 94 g a day.",
                "With an eGFR below 45, Dr Brad lowers it to 1.0 g per kg.",
                "With kidney disease, ask your doctor what amount is safe for your kidneys.",
            ]),
            bullets("Where to find it", [
                "Legumes: beans, lentils, chickpeas and peas.",
                "Tofu, tempeh and edamame.",
                "Unsalted nuts and seeds, such as almonds and walnuts.",
                "Fish and seafood, such as salmon, tuna and mackerel.",
                "Eggs, chicken, and lean dairy such as Greek yogurt and cottage cheese.",
            ]),
            bullets("Good to know", [
                "Plant protein, such as beans, lentils and nuts, is linked with lower death rates.",
                "Many ultra-processed \"high protein\" bars and snacks contain added sugar and sodium.",
                "A pea protein powder can help when food alone falls short.",
            ]),
        ],
        sources: [
            Source(label: "Jäger 2017 – ISSN position stand: protein & exercise", url: "https://doi.org/10.1186/s12970-017-0177-8"),
            Source(label: "Morton 2018 – Protein & muscle gains (Br J Sports Med meta-analysis)", url: "https://doi.org/10.1136/bjsports-2017-097608"),
            Source(label: "Tagawa 2021 – Protein dose-response for muscle mass (Nutr Rev)", url: "https://doi.org/10.1093/nutrit/nuaa104"),
            Source(label: "Naghshi 2020 – Protein & all-cause mortality (BMJ meta-analysis)", url: "https://doi.org/10.1136/bmj.m2412"),
            Source(label: "Haghighatdoost 2023 – Animal and plant protein sources and all-cause mortality (Sci Rep)", url: "https://doi.org/10.1038/s41598-023-30455-9"),
            Source(label: "Peterson 2016 – Universal equation for ideal body weight (Am J Clin Nutr)", url: "https://doi.org/10.3945/ajcn.115.121178"),
            Source(label: "KDIGO 2024 – Clinical practice guideline for the evaluation and management of CKD", url: "https://kdigo.org/wp-content/uploads/2024/03/KDIGO-2024-CKD-Guideline.pdf"),
        ])

    /// Cholesterol (label ruled by Brad): food, then the statin cascade in the plan's order.
    static let apoB = QuestionCard(
        id: "apob",
        label: "Lower ApoB & cholesterol (diet, statins & more)",
        title: "How do I lower my ApoB?",
        lead: "ApoB counts the particles that carry cholesterol into the artery wall, where they start plaque.",
        numbers: [
            NumbersGroup(label: "ApoB", lines: [
                "Guideline ApoB goals run from below 90 to below 55 mg/dL, by heart risk. Dr Brad aims for below 50 mg/dL (0.5 g/L).",
            ]),
            NumbersGroup(label: "LDL cholesterol", lines: [
                "Guideline LDL goals run from below 100 to below 55 mg/dL, by heart risk. Dr Brad aims for below 55 mg/dL (1.4 mmol/L).",
            ]),
        ],
        sections: [
            bullets("Food", [
                "Swap saturated fat (butter, fatty meat, coconut oil) for unsaturated fat (olive oil, nuts, seeds, oily fish).",
                "Oats, walnuts, almonds, ground flaxseed and edamame lower LDL too.",
                fiber,
                "Psyllium husk (about 10 g a day) is a soluble fibre that is well tolerated even with IBS or IBD.",
                "Together, these changes may lower LDL by 15 to 25%.",
            ]),
            steps("Medicines", intro: discussInOrder, [
                "A low-dose statin, such as Rosuvastatin: it blocks cholesterol production in the liver.",
                "Ezetimibe: it blocks absorption in the gut and lowers LDL a further 15 to 20%.",
                "A higher statin dose, or a more potent statin.",
                "A PCSK9 inhibitor: an injection that can lower LDL a further 50 to 60%.",
            ]),
            steps("If a statin is not tolerated", [
                "A PCSK9 inhibitor.",
                "Ezetimibe.",
                "Bempedoic acid: it lowered major cardiovascular events by 13% in people who could not take a statin.",
            ]),
            bullets("Good to know", [
                "Guidelines name a statin first. Adding ezetimibe before a higher statin dose is Dr Brad's order.",
                "In blinded trials, muscle pain was about as common on placebo (26.6%) as on a statin (27.1%).",
                // The medicine cards' ruled pregnancy words (US-07 AC14: suggestions-lipids.ts, card-wording.ts), lower case
                // after the colon here (Brad's approved wording, 2026-12-10).
                "The FDA advises most people to stop a statin once they know they are pregnant, and NICE advises stopping 3 months before trying to conceive. Talk to your doctor.",
                "Bempedoic acid: not recommended in pregnancy; talk to your doctor if you are pregnant or planning to be.",
                "Ezetimibe and PCSK9 inhibitors: not studied enough in pregnancy: talk to your doctor if you are pregnant or planning to be.",
            ], note: noDoses),
        ],
        sources: [
            Source(label: "2026 ACC/AHA Dyslipidemia Guideline (JACC)", url: "https://doi.org/10.1016/j.jacc.2025.11.016"),
            Source(label: "Mach 2020 – ESC/EAS Dyslipidaemia Guidelines (Eur Heart J)", url: "https://doi.org/10.1093/eurheartj/ehz455"),
            Source(label: "Sniderman 2019 – ApoB & cardiovascular disease (JAMA Cardiol)", url: "https://doi.org/10.1001/jamacardio.2019.3780"),
            Source(label: "Jenkins 2011 – Portfolio Diet effect on LDL cholesterol (JAMA)", url: "https://doi.org/10.1001/jama.2011.1202"),
            Source(label: "Jovanovski 2018 – Psyllium, LDL, non-HDL and apoB meta-analysis (Am J Clin Nutr)", url: "https://doi.org/10.1093/ajcn/nqy115"),
            Source(label: "Reynolds 2019 – Carbohydrate quality & human health (Lancet meta-analyses)", url: "https://doi.org/10.1016/S0140-6736(18)31809-9"),
            Source(label: "Ibanez 2021 – PESA study: subclinical atherosclerosis progression (JACC)", url: "https://doi.org/10.1016/j.jacc.2021.05.011"),
            Source(label: "Kim 2022 – RACING: moderate-intensity statin plus ezetimibe vs high-intensity statin (Lancet)", url: "https://doi.org/10.1016/S0140-6736(22)00916-3"),
            Source(label: "Nissen 2023 – CLEAR Outcomes: bempedoic acid in statin-intolerant patients (NEJM)", url: "https://doi.org/10.1056/NEJMoa2215024"),
            Source(label: "CTT 2022 – Effect of statin therapy on muscle symptoms (Lancet)", url: "https://doi.org/10.1016/S0140-6736(22)01545-8"),
            Source(label: "FDA 2021 – Statins in pregnancy: strongest warning removed, most patients should still stop", url: "https://www.fda.gov/drugs/drug-safety-and-availability/fda-requests-removal-strongest-warning-against-using-cholesterol-lowering-statins-during-pregnancy"),
        ])

    /// Blood pressure: under the Blood pressure topic (Brad 2026-12-10).
    static let bloodPressure = QuestionCard(
        id: "blood-pressure",
        label: "Lower blood pressure (lifestyle, medicines & more)",
        title: "How do I lower my blood pressure?",
        lead: "High blood pressure usually causes no symptoms, so measuring it is the only way to know.",
        numbers: [
            NumbersGroup(lines: [
                "Targets differ by country: the 2025 US guideline sets below 130/80 for all adults and encourages below 120/80, while NICE in the UK sets a clinic target below 140/90 under age 80.",
                "Dr Brad aims for below 120/80 under 65, and below 130/80 from 65.",
            ]),
        ],
        sections: [
            bullets("Food", [
                "Sodium below 1,500 mg a day. Most excess sodium comes from processed food.",
                "Potassium-rich food, 3,500 to 5,000 mg a day, but only with an eGFR of 45 or more.",
                fiber,
                "Reduce alcohol, and ideally stop it completely.",
            ]),
            bullets("Exercise, weight and sleep", [
                "At least 150 minutes of moderate cardio a week, plus 2 to 3 resistance training sessions.",
                "Weight loss: blood pressure fell by about 1 mmHg for each kilogram lost.",
                "7 to 9 hours of sleep a night.",
            ]),
            bullets("Medicines", intro: "Four classes are first choices, to discuss with your doctor:", [
                "ACE inhibitors, which can cause a cough.",
                "ARBs (angiotensin II receptor blockers).",
                "Calcium channel blockers, which can cause ankle swelling.",
                "Thiazide-type diuretics.",
            ], note: "ACE inhibitors and ARBs can harm an unborn baby. " + noDoses),
            bullets("Measuring at home", [
                "Use an automated upper-arm cuff that fits snugly.",
                "Sit quietly for a few minutes first. Caffeine, alcohol, tobacco and exercise all change the reading.",
            ]),
            bullets("180/120 or higher", [
                "With no symptoms, rest and check again after 5 minutes. If it is still that high, call your doctor.",
                "With chest, back or belly pain, shortness of breath, numbness or weakness, a change in vision, difficulty speaking or a sudden severe headache, call your local emergency number.",
            ], note: "111 in NZ, 000 in Australia, 911 in the US, 999 in the UK."),
        ],
        sources: [
            Source(label: "Whelton 2017 – ACC/AHA Blood Pressure Guideline (Hypertension)", url: "https://doi.org/10.1161/HYP.0000000000000065"),
            Source(label: "Gulati 2025 – 2025 AHA/ACC High Blood Pressure Guideline-at-a-Glance (JACC)", url: "https://doi.org/10.1016/j.jacc.2025.07.010"),
            Source(label: "Charchar 2023 – ISH lifestyle management of hypertension", url: "https://doi.org/10.1097/HJH.0000000000003563"),
            Source(label: "Filippini 2021 – Sodium reduction & blood pressure (Circulation)", url: "https://doi.org/10.1161/CIRCULATIONAHA.120.050371"),
            Source(label: "Hartley 2016 – Fibre may lower cholesterol and diastolic blood pressure (Cochrane Review)", url: "https://doi.org/10.1002/14651858.CD011472.pub2"),
            Source(label: "Neter 2003 – Influence of weight reduction on blood pressure (Hypertension)", url: "https://doi.org/10.1161/01.HYP.0000094221.86888.AE"),
            Source(label: "SPRINT 2015 – Intensive BP lowering <120 mmHg (NEJM)", url: "https://doi.org/10.1056/NEJMoa1511939"),
            Source(label: "Liu 2024 – ESPRIT: intensive BP lowering incl. diabetes (Lancet)", url: "https://doi.org/10.1016/S0140-6736(24)01028-6"),
            Source(label: "MedlinePlus – Measuring blood pressure", url: "https://medlineplus.gov/lab-tests/measuring-blood-pressure/"),
            Source(label: "NHLBI – High blood pressure: symptoms (what to do at 180/120)", url: "https://www.nhlbi.nih.gov/health/high-blood-pressure/symptoms"),
        ])

    /// Every card, for the tests.
    static let all: [QuestionCard] = [.weightAndSugar, .protein, .apoB, .bloodPressure]

    /// Each topic's cards on My health, in one grouped card under its rows (QuestionCardButton). Cholesterol shows ApoB
    /// alone (Brad 2026-12-10).
    static let byTopic: [HealthTopic: [QuestionCard]] = [.weight: [.weightAndSugar, .protein], .bloodPressure: [.bloodPressure], .cholesterol: [.apoB]]
}
