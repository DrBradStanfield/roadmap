/**
 * The reference library: static, the same for every reader, with sources,
 * no products or supplement advice, no dose, no wording about the reader's own
 * values, and no engine import. Each threshold a page quotes is pinned to the
 * engine constant it came from, the way app/lib/condition-guides.test.ts pins the
 * guides: the constants are imported here, in the test, never in the library.
 */
import { describe, expect, it } from 'vitest';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ABOUT_PAGE_FOR_METRIC, LIBRARY_GROUPS, LIBRARY_PAGES, VIEW_LABEL, libraryPage, type LibraryPage, type LibraryPageId } from './index';
import { libraryLinks } from './links';
import { CAPSULES, DRINK, OMEGA3, POWDER, SLEEP } from '../us-product-cards';
import {
  APOB_THRESHOLDS, BP_THRESHOLDS, EGFR_THRESHOLDS, HBA1C_THRESHOLDS, LDL_THRESHOLDS, LIPID_TREATMENT_TARGETS,
  LPA_THRESHOLDS, PSA_LINES, TRIGLYCERIDES_THRESHOLDS, WHTR_TARGET, bpTargetFor, fromCanonicalValue,
} from '../units';
import { BMI_THRESHOLDS, BMI_WEIGHT_MEDICINE_ALONE } from '../bmi-thresholds';
import { calculateIBW, getProteinRate } from '../calculations';
import { LUNG_PACK_YEARS, SCREENING_RULES, type Ages } from '../screening-rules';
import { POST_FOLLOWUP_INTERVALS, SCREENING_INTERVALS } from '../types';
import { PSA_BIENNIAL_BELOW, PSA_RAISED_MONTHS } from '../psa-schedule';
import { FIELD_TO_METRIC } from '../mappings';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../../..');

/** Every word a reader sees on a page, sources included. */
function pageText(page: LibraryPage): string {
  const blocks = page.sections.flatMap((s) => [s.heading, ...s.blocks.flatMap((b) => {
    if (b.kind === 'paragraph' || b.kind === 'note') return [b.text];
    if (b.kind === 'view') return [b.label, ...b.paragraphs];
    return [...b.items];
  })]);
  return [page.title, page.summary, ...blocks, ...page.sources.map((s) => s.label)].join('\n');
}
const text = (id: LibraryPageId): string => pageText(libraryPage(id)!);
const mgdl = (metric: 'ldl' | 'triglycerides', v: number): number => Math.round(fromCanonicalValue(metric, v, 'conventional'));
const pct = (ifcc: number): string => fromCanonicalValue('hba1c', ifcc, 'conventional').toFixed(1);
const ages = (id: string): Ages => SCREENING_RULES.find((r) => r.id === id)!.cardAges;
const years = (months: number): number => months / 12;

describe('library pages: shape', () => {
  it('ids are unique, every page is in a listed group and carries no draft flag, and every group has a page', () => {
    const ids = LIBRARY_PAGES.map((pg) => pg.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const pg of LIBRARY_PAGES) {
      expect(Object.keys(pg), pg.id).not.toContain('draft');
      expect(LIBRARY_GROUPS, pg.id).toContain(pg.group);
      expect(pg.sections.length, pg.id).toBeGreaterThan(0);
    }
    for (const g of LIBRARY_GROUPS) expect(LIBRARY_PAGES.some((pg) => pg.group === g), g).toBe(true);
  });

  it('every page ends with sources, each a label and an https link', () => {
    for (const pg of LIBRARY_PAGES) {
      expect(pg.sources.length, pg.id).toBeGreaterThan(0);
      for (const s of pg.sources) {
        expect(s.label.length, pg.id).toBeGreaterThan(0);
        expect(s.url, `${pg.id}: ${s.label}`).toMatch(/^https:\/\/\S+$/);
      }
    }
  });

  it('every view block carries the one label', () => {
    const views = LIBRARY_PAGES.flatMap((pg) => pg.sections.flatMap((s) => s.blocks)).filter((b) => b.kind === 'view');
    expect(views.length).toBeGreaterThan(0);
    for (const b of views) expect(b.kind === 'view' && b.label).toBe(VIEW_LABEL);
  });

  it('libraryPage finds a page by id and nothing for an unknown id', () => {
    expect(libraryPage('lpa')?.title).toBe('Lp(a)');
    expect(libraryPage('nope')).toBeUndefined();
  });
});

describe('library pages: what they must never say', () => {
  // Brand names: the US product cards, the products master (docs/products.md is untracked, so named here),
  // and the medicine brands the repo's guides and cards print.
  const brands = [
    ...[POWDER, CAPSULES, SLEEP, OMEGA3, DRINK].map((pr) => (pr.name === 'Sleep' ? 'Sleep by Dr Brad' : pr.name)),
    'MicroVitamin', 'Potassium Fiber Drink', 'Nexletol', 'Nexlizet', 'Repatha', 'Praluent', 'Zetia', 'Leqvio', 'Lipitor',
    'Crestor', 'Ozempic', 'Wegovy', 'Mounjaro', 'Zepbound', 'Prolia', 'Reclast', 'Evenity', 'Forteo', 'Galleri',
  ];
  const supplements = /supplement|multivitamin|omega-3|fish oil|creatine|psyllium|collagen|melatonin|vitamin\s?[a-k]\d?\b|magnesium|probiotic|red yeast rice|berberine|plant sterol|protein powder/i;
  // A dose: a number then mg, not a unit such as mg/dL or mg/L.
  const dose = /\d+\s?mg\b(?!\/)/i;

  it.each(LIBRARY_PAGES.map((pg) => [pg.id, pg] as const))('%s names no product or brand, no supplement outside the AC12 warning, no dose, and never "your result" or "your value"', (_id, pg) => {
    const t = pageText(pg);
    for (const b of brands) expect(t.toLowerCase(), b).not.toContain(b.toLowerCase());
    const warning = 'Tell your doctor if you take creatine. It can raise creatinine without harming the kidneys.';
    expect(pg.id === 'kidney-function' ? t.replace(warning, '') : t).not.toMatch(supplements);
    expect(t).not.toMatch(dose);
    expect(t).not.toMatch(/your (result|value)s?\b/i);
  });

  it('the scanners catch what they guard', () => {
    expect('Take 10 mg daily').toMatch(dose);
    expect('below 55 mg/dL').not.toMatch(dose);
    expect('a potassium supplement').toMatch(supplements);
  });
});

describe('ABOUT_PAGE_FOR_METRIC', () => {
  it('every target is a page', () => {
    for (const [key, id] of Object.entries(ABOUT_PAGE_FOR_METRIC)) expect(libraryPage(id), key).toBeDefined();
  });

  it('covers every metric type the apps record and every screening but endometrial', () => {
    for (const metric of Object.values(FIELD_TO_METRIC)) expect(ABOUT_PAGE_FOR_METRIC[metric], metric).toBeDefined();
    for (const r of SCREENING_RULES) {
      if (r.id === 'endometrial') expect(ABOUT_PAGE_FOR_METRIC[r.id]).toBeUndefined();
      else expect(ABOUT_PAGE_FOR_METRIC[r.id], r.id).toBeDefined();
    }
    for (const key of ['egfr', 'bmi', 'whtr', 'nonHdl', 'blood_pressure']) expect(ABOUT_PAGE_FOR_METRIC[key], key).toBeDefined();
  });

  // US-77 AC41: both apps open a screening's guide from this table alone, so the pairs are pinned here.
  it('names each screening its own guide', () => {
    const pages = Object.fromEntries(SCREENING_RULES.filter(r => r.id !== 'endometrial').map(r => [r.id, ABOUT_PAGE_FOR_METRIC[r.id]]));
    expect(pages).toEqual({
      colorectal: 'screening-colorectal', breast: 'screening-breast', cervical: 'screening-cervical',
      lung: 'screening-lung', prostate: 'screening-prostate', dexa: 'screening-bone-density',
    });
  });
});

describe('library pages: each quoted threshold equals its engine constant', () => {
  const T = LIPID_TREATMENT_TARGETS;
  const pins: Array<[LibraryPageId, string]> = [
    ['cholesterol-apob', `ApoB below ${T.apobGl} g/L (${Math.round(APOB_THRESHOLDS.borderline * 100)} mg/dL)`],
    ['cholesterol-apob', `non-HDL cholesterol below ${T.nonHdlMmol} mmol/L (${Math.ceil(fromCanonicalValue('ldl', T.nonHdlMmol, 'conventional'))} mg/dL)`],
    ['cholesterol-apob', `LDL cholesterol below ${T.ldlMmol} mmol/L (${Math.ceil(fromCanonicalValue('ldl', T.ldlMmol, 'conventional'))} mg/dL)`],
    ['cholesterol-apob', `Below ${LDL_THRESHOLDS.optimal} mmol/L (55 mg/dL): optimal`],
    ['cholesterol-apob', `up to ${LDL_THRESHOLDS.borderline.toFixed(2)} mmol/L (${mgdl('ldl', LDL_THRESHOLDS.borderline)} mg/dL)`],
    ['cholesterol-apob', `From ${LDL_THRESHOLDS.high.toFixed(2)} mmol/L (${mgdl('ldl', LDL_THRESHOLDS.high)} mg/dL): high`],
    ['cholesterol-apob', `From ${LDL_THRESHOLDS.veryHigh.toFixed(2)} mmol/L (${mgdl('ldl', LDL_THRESHOLDS.veryHigh)} mg/dL): very high`],
    ['lpa', `Below ${LPA_THRESHOLDS.normal} nmol/L`],
    ['lpa', `${LPA_THRESHOLDS.normal} to ${LPA_THRESHOLDS.elevated} nmol/L: borderline`],
    ['lpa', `From ${LPA_THRESHOLDS.elevated} nmol/L`],
    ['lpa', `ApoB below ${T.apobGl} g/L`],
    ['lpa', `below ${bpTargetFor(64)}/${BP_THRESHOLDS.stage1Dia} under 65 and below ${bpTargetFor(65)}/${BP_THRESHOLDS.stage1Dia} from 65`],
    ['lpa', `a BMI below ${BMI_THRESHOLDS.overweight}`],
    ['lpa', `an HbA1c below ${pct(HBA1C_THRESHOLDS.prediabetes)}%`],
    ['blood-pressure', `systolic ${BP_THRESHOLDS.elevatedSys} to ${BP_THRESHOLDS.stage1Sys - 1}, with diastolic below ${BP_THRESHOLDS.stage1Dia}`],
    ['blood-pressure', `systolic ${BP_THRESHOLDS.stage1Sys} or more, or diastolic ${BP_THRESHOLDS.stage1Dia} or more`],
    ['blood-pressure', `systolic ${BP_THRESHOLDS.stage2Sys} or more, or diastolic ${BP_THRESHOLDS.stage2Dia} or more`],
    ['blood-pressure', `systolic ${BP_THRESHOLDS.crisisSys} or more, or diastolic ${BP_THRESHOLDS.crisisDia} or more`],
    ['blood-pressure', `below ${bpTargetFor(64)}/${BP_THRESHOLDS.stage1Dia} under 65 and below ${bpTargetFor(65)}/${BP_THRESHOLDS.stage1Dia} from 65`],
    ['blood-pressure', `an eGFR of ${EGFR_THRESHOLDS.mildlyDecreased} or more`],
    ['blood-pressure', `A reading of ${BP_THRESHOLDS.crisisSys}/${BP_THRESHOLDS.crisisDia} or higher`],
    ['blood-sugar', `Below ${pct(HBA1C_THRESHOLDS.prediabetes)}% (${HBA1C_THRESHOLDS.prediabetes.toFixed(1)} mmol/mol): normal`],
    ['blood-sugar', `${pct(HBA1C_THRESHOLDS.diabetes)}% (${HBA1C_THRESHOLDS.diabetes.toFixed(1)} mmol/mol) or more: the diabetes range`],
    ['kidney-function', `${EGFR_THRESHOLDS.normal} or more: normal`],
    ['kidney-function', `${EGFR_THRESHOLDS.lowNormal} to ${EGFR_THRESHOLDS.normal - 1}: low normal`],
    ['kidney-function', `${EGFR_THRESHOLDS.mildlyDecreased} to ${EGFR_THRESHOLDS.lowNormal - 1}: mildly`],
    ['kidney-function', `${EGFR_THRESHOLDS.moderatelyDecreased} to ${EGFR_THRESHOLDS.mildlyDecreased - 1}: moderately`],
    ['kidney-function', `${EGFR_THRESHOLDS.severelyDecreased} to ${EGFR_THRESHOLDS.moderatelyDecreased - 1}: severely`],
    ['kidney-function', `Below ${EGFR_THRESHOLDS.severelyDecreased}: kidney failure`],
    ['kidney-function', `${getProteinRate(90).toFixed(1)} g of protein per kg of ideal body weight`],
    ['kidney-function', `When eGFR is below ${EGFR_THRESHOLDS.mildlyDecreased}, Dr Brad lowers that to ${getProteinRate(EGFR_THRESHOLDS.mildlyDecreased - 1).toFixed(1)} g per kg`],
    ['weight-waist', `Below ${BMI_THRESHOLDS.normal}: underweight`],
    ['weight-waist', `${BMI_THRESHOLDS.normal} to ${BMI_THRESHOLDS.overweight - 0.1}: normal`],
    ['weight-waist', `${BMI_THRESHOLDS.overweight} to ${BMI_THRESHOLDS.obese - 0.1}: normal when`],
    ['weight-waist', `${BMI_THRESHOLDS.obese} to ${BMI_THRESHOLDS.obeseClass2 - 0.1}: obesity range, class I. ${BMI_THRESHOLDS.obeseClass2} to ${BMI_THRESHOLDS.obeseClass3 - 0.1}: class II. ${BMI_THRESHOLDS.obeseClass3} or more: class III`],
    ['weight-waist', `A ratio of ${WHTR_TARGET.replace('Normal <', '')} or more`],
    ['weight-waist', `at a BMI above ${BMI_WEIGHT_MEDICINE_ALONE}`],
    ['weight-waist', `from a BMI of ${BMI_THRESHOLDS.overweight} when another number is raised`],
    ['weight-waist', `at a BMI of ${BMI_THRESHOLDS.obese} or more, at a BMI above`],
    ['protein', `${getProteinRate(90).toFixed(1)} g of protein per kg of ideal body weight`],
    ['protein', `ideal body weight of 78 kg, that is about ${Math.round(78 * getProteinRate(undefined))} g a day`],
    ['protein', `an eGFR below ${EGFR_THRESHOLDS.mildlyDecreased}), he lowers it to ${getProteinRate(EGFR_THRESHOLDS.mildlyDecreased - 1).toFixed(1)} g per kg`],
    ['screening-colorectal', `starting colorectal screening at ${(ages('colorectal') as readonly number[])[0]}`],
    ['screening-colorectal', `a stool test (FIT) every year until 55, then a colonoscopy every ${years(SCREENING_INTERVALS.colonoscopy_10yr)} years`],
    ['screening-colorectal', `repeating the colonoscopy every ${years(POST_FOLLOWUP_INTERVALS.colorectal_fit_annual)} years`],
    ['screening-breast', `breast screening from ${(ages('breast') as readonly number[])[0]}`],
    ['screening-cervical', `from ${(ages('cervical') as readonly number[]).join(' to ')}`],
    ['screening-cervical', `an HPV test collected by your doctor every ${years(SCREENING_INTERVALS.hpv_every_5yr)} years (preferred), or a self-collected HPV test every ${years(SCREENING_INTERVALS.hpv_self_every_3yr)} years (ordered by your doctor), or an HPV and Pap co-test every ${years(SCREENING_INTERVALS.cotest_every_5yr)} years, or a Pap smear every ${years(SCREENING_INTERVALS.pap_every_3yr)} years`],
    ['screening-lung', `from ${(ages('lung') as readonly number[]).join(' to ')} for people who smoke or used to smoke and have a smoking history of ${LUNG_PACK_YEARS} pack-years`],
    ['screening-prostate', `from ${(ages('prostate') as readonly number[])[0]} for every man`],
    ['screening-prostate', `PSA of ${PSA_LINES.under70} ng/mL under 70, and from ${PSA_LINES.from70} ng/mL at 70 and over`],
    ['screening-prostate', `below ${PSA_BIENNIAL_BELOW} ng/mL, and every year from ${PSA_BIENNIAL_BELOW}`],
    ['screening-prostate', `Dr Brad suggests repeating it every ${PSA_RAISED_MONTHS} months`],
    ['screening-bone-density', `all women from ${(ages('dexa') as { female: readonly number[] }).female[0]} and all men from ${(ages('dexa') as { male: readonly number[] }).male[0]}`],
    ['screening-bone-density', `After a normal scan, the plan sets the next one ${years(SCREENING_INTERVALS.dexa_normal)} years later; after osteopenia, ${years(SCREENING_INTERVALS.dexa_osteopenia)} years later`],
    ['screening-bone-density', `next scan ${POST_FOLLOWUP_INTERVALS.dexa_dexa_scan} months later`],
    ['urgent-care', `A systolic of ${BP_THRESHOLDS.crisisSys} or more, or a diastolic of ${BP_THRESHOLDS.crisisDia} or more`],
    ['urgent-care', `Triglycerides of ${mgdl('triglycerides', TRIGLYCERIDES_THRESHOLDS.veryHigh)} mg/dL (${TRIGLYCERIDES_THRESHOLDS.veryHigh.toFixed(2)} mmol/L)`],
  ];

  it.each(pins)('%s quotes "%s"', (id, phrase) => {
    expect(text(id)).toContain(phrase);
  });

  it('the ideal body weight page quotes the target BMIs the formula uses', () => {
    // calculateIBW at 150 cm is 2.2 × the target BMI, so the BMI is read back from the engine.
    const male = Math.round(calculateIBW(150, 'male') / 2.2);
    const female = Math.round(calculateIBW(150, 'female') / 2.2);
    expect(text('weight-waist')).toContain(`a target BMI of ${male} for men and ${female} for women`);
  });
});

describe('the library imports no engine module', () => {
  it('its bundle holds only library files: none of suggestions, plan, calculations, medication or evidence files', async () => {
    const result = await build({
      entryPoints: [join(HERE, 'index.ts')], bundle: true, write: false, metafile: true, format: 'esm',
      platform: 'neutral', logLevel: 'silent', absWorkingDir: ROOT,
    });
    const inputs = Object.keys(result.metafile.inputs).map((path) => relative(ROOT, resolve(ROOT, path)));
    expect(inputs.length).toBeGreaterThan(1);
    // Keep medication-form.ts on the list to catch its reintroduction into the bundle.
    const banned = ['suggestions.ts', 'plan.ts', 'calculations.ts', 'medication-form.ts', 'medication-cascades.ts', 'evidence-medicines.ts', 'evidence-flags.ts'];
    expect(inputs.filter((path) => banned.some((b) => path.endsWith(`/${b}`)))).toEqual([]);
    expect(inputs.filter((path) => !path.startsWith('packages/health-core/src/library/'))).toEqual([]);
  }, 30_000);
});

it('keeps every link id, title and group identical to its page', () => {
  expect(libraryLinks).toEqual(Object.fromEntries(LIBRARY_PAGES.map(({ id, title, group }) => [id, { title, group }])));
});

describe('US-77 AC34 guide order', () => {
  it.each(['screening-colorectal', 'screening-breast', 'screening-lung'] as const)('%s leads with symptoms', id => {
    expect(libraryPage(id)!.sections[0].heading).toBe('Symptoms are not screening');
  });

  it('leads with the emergency and puts lifestyle before targets', () => {
    expect(libraryPage('blood-pressure')!.sections[0].heading).toBe('A reading of 180/120 or higher');
    expect(libraryPage('cholesterol-apob')!.sections.slice(0, 3).map(s => s.heading))
      .toEqual(['What it is', 'Lifestyle first', 'The numbers']);
  });
});

it('US-77 AC12 restores each October tip in its guide verbatim', () => {
  function tips(id: LibraryPageId, heading: string) {
    return libraryPage(id)!.sections.find(s => s.heading === heading)?.blocks.flatMap(b => b.kind === 'bullets' ? b.items : []);
  }
  expect(tips('weight-waist', 'How to measure')).toEqual([
      'Stand up straight and breathe out normally. Don\'t pull your stomach in.',
      'Wrap the tape around your bare belly, halfway between your lowest rib and the top of your hip bone.',
      'Keep the tape level and snug, without pressing into the skin.',
      'Measure at the same time of day each time.',
      'Weigh at the same time of day. Morning, after the toilet and before eating, works well.',
      'Use the same scale, on a hard, flat floor, in light clothing.',
      'Day-to-day changes are mostly water. Watch the trend over weeks, not single days.',
  ]);
  expect(tips('kidney-function', 'Before your test')).toEqual([
      'No fasting is usually needed.',
      'Avoid hard exercise and a large meat meal the day before. Both can raise creatinine for a short time.',
      'Tell your doctor if you take creatine. It can raise creatinine without harming the kidneys.',
  ]);
  expect(tips('cholesterol-apob', 'Before your test')).toEqual([
      'Triglycerides are the cholesterol-panel result most changed by a recent meal.',
      'Most labs accept a non-fasting sample. If yours is high, your doctor may repeat it after a fast.',
  ]);
});
