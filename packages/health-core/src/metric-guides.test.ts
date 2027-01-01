// US-58 AC2 and AC7: claims still shown in the US-77 library and education page.
import { readCode } from '../../../tests/source-code.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIBRARY_PAGES } from './library';

const ROOT = join(__dirname, '../../..');
const read = (path: string) => path.endsWith('.ts') ? readCode(join(ROOT, path)) : readFileSync(join(ROOT, path), 'utf8');
const FILES = {
  algorithm: read('health_roadmap_algorithm.md'),
  evidence: ['', '-general', '-flags', '-medicines', '-screening'].map((f) => read(`packages/health-core/src/evidence${f}.ts`)).join(''),
  html: read('roadmap_text.html'),
};

const BRAD = read('docs/drafts/metric-guides.md').split("## Brad's decisions (2026-10-25)")[1].split('## Proposed shape')[0];

type Source = keyof typeof FILES | 'brad';
const SOURCED: Record<string, Array<{ says: string; in: Source; as: string }>> = {
  'weight-waist': [{ says: 'under half the height', in: 'algorithm', as: 'normal WHtR (< 0.5)' }],
  'blood-pressure': [
    { says: 'every 2 to 4 weeks', in: 'html', as: 'once every 2-4 weeks' },
  ],
  'blood-sugar': [{ says: 'past 2 to 3 months', in: 'algorithm', as: 'HbA1c captures 2–3 months' }],
  'kidney-function': [{ says: 'CKD-EPI 2021', in: 'algorithm', as: 'CKD-EPI 2021' }],
  'screening-prostate': [
    { says: 'For 48 hours', in: 'brad', as: '48 hours without ejaculation or hard cycling' },
    { says: 'cut PSA by about half', in: 'brad', as: 'roughly halve PSA' },
  ],
  'cholesterol-apob': [{ says: 'each carry one ApoB protein', in: 'evidence', as: 'carries exactly one ApoB molecule' }],
  lpa: [
    { says: 'The 2026 ACC/AHA guideline strongly recommends measuring Lp(a) at least once in all adults', in: 'algorithm',
      as: '2026 ACC/AHA Dyslipidemia Guideline (Class I: measure Lp(a) at least once in all adults)' },
    { says: 'a single lifetime measurement is usually enough', in: 'evidence', as: 'A single lifetime measurement is usually sufficient' },
  ],
  ezetimibe: [
    { says: 'by a further 15 to 20%', in: 'evidence', as: 'additional 15–20%' },
  ],
  bempedoic_acid: [
    { says: 'lowered major cardiovascular events by 13%', in: 'evidence', as: '13% reduction in major adverse cardiovascular events' },
  ],
  pcsk9i: [
    { says: 'by a further 50 to 60%', in: 'evidence', as: 'additional 50–60%' },
    { says: 'by about 25 to 30%', in: 'evidence', as: 'approximately 25–30%' },
  ],
  resting_heart_rate: [
    { says: '46 studies, each 10 beats per minute higher was linked with about 9% higher risk of death', in: 'html',
      as: '46 studies, each 10 beats per minute higher was linked with about 9% higher risk of death' },
  ],
  sleep: [
    { says: '7–9 hours of sleep per night', in: 'algorithm', as: '7-9 hours nightly' },
    { says: 'over 1.3 million participants', in: 'evidence', as: 'over 1.3 million participants' },
    { says: '(less than 6 hours)', in: 'evidence', as: 'short sleep (<6 hours)' },
    { says: '(more than 8–9 hours)', in: 'evidence', as: 'long sleep (>8–9 hours)' },
    { says: 'at least 30 minutes of natural sunlight', in: 'html', as: 'at least 30 minutes of natural sunlight' },
    { says: '3 to 4 hours after waking', in: 'html', as: 'more than 3 to 4 hours after waking' },
    { says: 'at least 4-6 hours before going to bed', in: 'html', as: 'at least 4-6 hours before going to bed' },
    { says: 'around 18-20 degrees Celsius', in: 'html', as: 'around 18-20 degrees Celsius' },
  ],
  vo2_max: [
    { says: 'a meta-analysis of 33 studies, people with low fitness had a higher risk of death and heart disease', in: 'html',
      as: 'a meta-analysis of 33 studies, people with low fitness had a higher risk of death and heart disease' },
    { says: 'From age 60, Low', in: 'html', as: 'From age 60, Low uses' },
  ],
  steps: [
    { says: '15 studies of about 47,000 adults', in: 'html', as: '15 studies of about 47,000 adults' },
    { says: 'about 6,000 to 8,000 steps a day in people aged 60 and over, and 8,000 to 10,000 in younger adults', in: 'html',
      as: 'about 6,000 to 8,000 steps a day in people aged 60 and over, and 8,000 to 10,000 in younger adults' },
    { says: '150 minutes of moderate activity', in: 'algorithm', as: 'At least 150 min moderate cardio' },
    { says: 'allowing for a 10-minute walk', in: 'html', as: 'allowing for a 10-minute walk' },
  ],
};

const WORDS: Record<string, number> = {
  once: 1, single: 1, one: 1, twice: 2, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  dozen: 12, hundred: 100, thousand: 1000, double: 2, triple: 3, third: 1 / 3, quarter: 0.25,
  half: 0.5, halve: 0.5, 'a few': -1,
};
const QUANTITY = new RegExp(`\\d+(?:\\.\\d+)?|\\b(?:${Object.keys(WORDS).join('|')})\\b`, 'gi');
/** The quantities a text states, digits and words alike, sorted. */
const quantities = (text: string) =>
  (text.match(QUANTITY) ?? []).map((q) => WORDS[q.toLowerCase()] ?? Number(q)).sort((a, b) => a - b);

/** roadmap_text.html's numbered references, in order, and the numbers its text cites. */
const refsAt = FILES.html.indexOf('<h2 id="references">');
const REF_LIST = FILES.html.slice(refsAt, FILES.html.indexOf('<h2 id="changelog">')).match(/^<li>.*$/gm) ?? [];
const BODY = FILES.html.slice(0, refsAt);
const MARKER = /\[(\d+(?:[-–]\d+)?(?:, \d+(?:[-–]\d+)?)*)\]/g;
const numbersIn = (marker: string) => marker.split(', ').flatMap((part) => {
  const [a, b = a] = part.split(/[-–]/).map(Number);
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
});
/** The reference list's number for a source, found by its DOI or URL. */
const numberOf = (url: string) => REF_LIST.findIndex((li) => li.includes(url.replace('https://doi.org/', ''))) + 1;
/**
 * What each citation of `n` supports (`span`: the text from the previous marker, or the start of
 * its paragraph or item, up to it) and its paragraph or item so far (`lead`).
 */
const spansCiting = (n: number) => {
  const spans: Array<{ span: string; lead: string }> = [];
  let from = 0;
  const strip = (html: string) => html.replace(/<[^>]+>/g, '');
  for (const m of BODY.matchAll(MARKER)) {
    const upTo = BODY.slice(0, m.index);
    const element = Math.max(upTo.lastIndexOf('<li'), upTo.lastIndexOf('<p'));
    if (numbersIn(m[1]).includes(n)) {
      spans.push({ span: strip(BODY.slice(Math.max(from, element), m.index)), lead: strip(BODY.slice(element, m.index)) });
    }
    from = m.index + m[0].length;
  }
  return spans;
};
describe('US-58 claims still in the library and education page', () => {
  it('AC2: each listed quantity agrees with its source', () => {
    const sources = { ...FILES, brad: BRAD };
    const pages = Object.fromEntries(LIBRARY_PAGES.map(page => [page.id, JSON.stringify(page.sections)]));
    const texts: Record<string, string> = {
      ...pages, ezetimibe: pages['cholesterol-apob'], bempedoic_acid: pages['cholesterol-apob'],
      pcsk9i: pages['cholesterol-apob'] + pages.lpa,
      resting_heart_rate: BODY, sleep: BODY, vo2_max: BODY, steps: BODY,
    };
    const diabetes = LIBRARY_PAGES.find(page => page.id === 'blood-sugar')!;
    const knowler = diabetes.sources.find(r => r.url === 'https://doi.org/10.1056/NEJMoa012512')!;
    expect(knowler.label).toContain('Knowler 2002');
    expect(numberOf(knowler.url)).toBe(122);
    expect(pages['blood-sugar']).toContain('Metformin cut them by about a third');
    for (const [key, claims] of Object.entries(SOURCED)) {
      const text = texts[key];
      for (const n of claims) {
        expect(text, `${key} lists "${n.says}" but does not say it`).toContain(n.says);
        expect(sources[n.in], `${key}: "${n.as}" in ${n.in}`).toContain(n.as);
        expect(quantities(n.as), `${key}: "${n.says}" against "${n.as}"`).toEqual(expect.arrayContaining(quantities(n.says)));
        expect(quantities(n.says).length, `${key}: "${n.says}" states a quantity`).toBeGreaterThan(0);
      }
    }
  });

  it('AC2: the audit sees quantities in words as well as digits', () => {
    expect(quantities('twice a year, every 2 weeks, half, a few months, one test')).toEqual([-1, 0.5, 1, 2, 2]);
  });

  it('AC2 and AC7: the education page keeps its sources and cites the Apple Health studies and device facts', () => {
    const cited = new Set([...BODY.matchAll(MARKER)].flatMap((m) => numbersIn(m[1])));
    for (const [author, year] of [
      ['Cannon', '2015'],
      ['He', '2022'],
      ['Konopka', '2019'],
      ['Moreno-Cabanas', '2022'],
      ['Knowler', '2002'],
      ['Lee', '2021'],
    ]) expect(FILES.html).toMatch(new RegExp(`<li>${author}, [^\\n]*?, ${year}\\.`));
    for (const [author, year, url] of [
      ['Zhang', '2016', 'https://doi.org/10.1503/cmaj.150535'],
      ['Aune', '2017', 'https://doi.org/10.1016/j.numecd.2017.04.004'],
      ['Reimers', '2018', 'https://doi.org/10.3390/jcm7120503'],
      ['Paluch', '2022', 'https://doi.org/10.1016/S2468-2667(21)00302-9'],
      ['Watson', '2015', 'https://doi.org/10.5664/jcsm.4758'],
      ['Milanović', '2015', 'https://doi.org/10.1007/s40279-015-0365-0'],
      ['Apple', '2026', 'https://developer.apple.com/documentation/healthkit/hkquantitytypeidentifier/restingheartrate'],
      ['Apple', '2025', 'https://www.apple.com/health/pdf/Estimating_Sleep_Stages_from_Apple_Watch_Oct_2025.pdf'],
      ['Apple', '2026', 'https://support.apple.com/en-us/108790'],
    ]) {
      const n = numberOf(url);
      expect(n, url).toBeGreaterThan(0);
      expect(REF_LIST[n - 1]).toMatch(new RegExp(`<li>${author}(?: Inc\\.)?, [^\\n]*?, ${year}\\.`));
      expect(cited.has(n), url).toBe(true);
    }
    // Appended after [122], none renumbered (Brad's decision 7); Milanović was [108] already.
    // [132]-[135], the exercise and heart rate safety sources, appended 2026-11-01;
    // [136]-[147], the Supplements and Medications That I Take sources, appended 2026-11-02 (US-61 AC9);
    // [148]-[154], the salt substitute, BP crisis, statin pregnancy and bempedoic acid sources, appended
    // 2026-11-02 (US-06 AC20, US-07 AC12-AC14); [155]-[158], the four lipid drug labels' pregnancy
    // sections, appended 2026-11-09 (US-06 AC20); [159], Siegel 2019 for colorectal screening from 35,
    // appended 2026-11-12 (US-07 AC1h); [160], DermNet on retinoid irritation, appended 2026-11-28 (US-07 AC21);
    // [161], [162], USPSTF 2025 and BHOF 2022 for bone density, appended 2026-11-28 (US-07 AC22);
    // [163], SURMOUNT-5 for the weight medicines section, appended 2026-11-28 (US-07 AC24);
    // [164]-[166], Endocrine Society 2015, KDIGO 2024 and USPSTF 2022, appended 2026-11-30 (US-07 AC24 to AC27).
    // [167]-[176] are the supplement guide sources (US-07 AC35). [177] is the ACS cervical guideline, appended 2027-01-02 (US-07 AC1). WHO [111] remains on omega-3.
    expect(REF_LIST).toHaveLength(177);
    expect(numberOf('https://www.who.int/publications/i/item/9789240123557')).toBe(111);
    expect(cited.has(111)).toBe(true);
    expect(numberOf('https://doi.org/10.1056/NEJMoa012512')).toBe(122);
    expect(numberOf('https://doi.org/10.1007/s40279-015-0365-0')).toBe(108);
    expect(Math.max(...cited)).toBe(177);
  });

  it('AC7: no clinical claim cites an Apple source (Brad\'s decision 2)', () => {
    for (const n of [123, 124, 125, 131]) {
      expect(REF_LIST[n - 1]).toContain('Apple Inc.');
      const spans = spansCiting(n);
      expect(spans.length, String(n)).toBeGreaterThan(0);
      for (const { span, lead } of spans) {
        expect(lead, String(n)).toContain('Apple Watch');
        expect(span, String(n)).not.toMatch(/risk|linked|death|dying|mortality|disease|benefit|lower/i);
      }
    }
  });

  it('AC7: the education page keeps the reviewed claims', () => {
    expect(BODY).not.toMatch(/snug on|60 to 100 bpm|60-100 bpm/);
    expect(BODY).toContain('lower risk of death levelled off');
    expect(BODY).not.toContain('benefit levelled off');
    // Watson's advice is for adults aged 18 to 60.
    expect(FILES.html).toContain('advise adults aged 18 to 60 to sleep at least 7 hours a night on a regular basis.[');
  });

  it('AC7: the heart rate safety lines stay on the web page, each to its source (Brad 2026-11-01)', () => {
    expect(FILES.html).toContain('Get emergency care for chest pain, whatever your pulse,[133] or for a racing pulse with fainting, dizziness or breathlessness.[134] A very slow pulse with fainting, dizziness or breathlessness needs prompt medical care.[135]');
    // The Exercise safety paragraph keeps one instruction (Brad 2026-11-02).
    expect(FILES.html).toContain('see your doctor before you exercise again [132].</p>');
    expect(numberOf('https://doi.org/10.1161/CIR.0000000000001029')).toBe(133);
    expect(numberOf('https://www.nhs.uk/conditions/arrhythmia/')).toBe(134);
    expect(numberOf('https://doi.org/10.1161/CIR.0000000000000628')).toBe(135);
  });
});
