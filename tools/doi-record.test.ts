// US-07 AC40: a DOI belongs to the paper named beside it. What each DOI is comes from tools/doi-records.tsv, so no test
// here uses the network.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type DoiRecord, RECORDS, readRecords, saveRecords } from './doi-record.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Left out: the records, copies that a build or a golden makes, tests, and texts that quote past wrong DOIs.
const LEFT_OUT = ['tools/doi-records.tsv', 'ios/engine-release', 'demo-video', '*.test.ts', '*fixture*', '*golden*', '*.snap',
  'docs/loops', 'docs/gotchas', 'docs/stories'];

const WAITING = 'Source waiting for the owner.';

/** Reason: the DOI and words copied from its reference. It excuses that DOI beside those words and nowhere else. */
const EXCUSED: Record<string, [doi: string, words: string][]> = {
  [WAITING]: [
    ['10.1016/s2468-1253(19)30349-1', 'Levine 2020, Crohn\'s Disease Exclusion Diet'],
    ['10.1016/j.cgh.2020.10.018', 'Sasson 2021, Diet in treatment of IBD'],
    ['10.1038/s41440-024-01998-9', '2024 Nature Reviews, isometric exercise'],
    ['10.1007/s40279-017-0734-y', '5. Periodization of Resistance Training'],
    ['10.1002/mnfr.202100613', 'Influence of curcumin formulation on the bioaccessibility'],
  ],
  'The words name the trial, the group or the senior author. The registry names the first author, or nobody.': [
    ['10.1056/nejmoa1511939', 'SPRINT 2015 – Intensive BP lowering'],
    ['10.1001/jama.2022.8970', 'USPSTF 2022'],
    ['10.1016/s0140-6736(16)30175-1', 'Global BMI Mortality Collaboration 2016'],
    ['10.1001/archopht.119.10.1417', 'AREDS 2001 – Vitamins C and E'],
    ['10.1001/archopht.119.10.1417', 'AREDS Research Group'],
    ['10.1001/jama.2013.4997', 'AREDS2 Research Group'],
    ['10.1016/j.kint.2023.10.018', 'KDIGO 2024 CKD guideline'],
    ['10.29219/fnr.v67.10261', 'Nordic review 2023'],
    ['10.2337/dc26-s003', 'Standards of Care 2026, section 3'],
    ['10.2337/dc26-s009', 'Standards of Care 2026, section 9'],
    ['10.2337/dc26-s012', 'Standards of Care 2026, section 12'],
    ['10.2903/j.efsa.2024.8861', 'EFSA NDA Panel, EFSA J, 2024'],
    ['10.1161/cir.0000000000001365', 'AHA Science Advisory on ultraprocessed foods, 2025'],
    ['10.1161/circulationaha.125.077117', '2026 Master@Heart study'],
    ['10.1056/nejmoa1401739', 'Martinez FJ, de Andrade JA'],
    ['10.1016/j.cmet.2014.02.006', 'Longo 2014'],
    ['10.1016/j.cmet.2014.02.006', 'Valter Longo\'s landmark 2014 study'],
  ],
  'The words say what the paper is about and name neither its author nor its title.': [
    ['10.1038/s41467-025-63475-2', '2025 UK Biobank vigorous dose-response study'],
    ['10.1136/bmj-2025-085242', '2025 BMJ, exercise for knee osteoarthritis'],
    ['10.1093/nutrit/nuaa104', 'a newer meta-analysis found the dose-response'],
    ['10.1161/cir.0000000000001435', 'the AHA 2026 paper\'s reference list'],
    ['10.1038/s41598-025-32758-5', '150-person RCT, 2025'],
    ['10.1111/srt.13531', '129-person RCT, skin hydration'],
    ['10.3109/10715762.2011.566869', 'A mice study from all the way back in 2011'],
    ['10.1161/atv.0000000000000164', 'Brain Cholesterol Independence'],
    ['10.1161/atv.0000000000000164', 'does not contribute to cognitive issues'],
    ['10.1056/nejmicm1104059', 'NEJM Truck Driver Photo'],
    ['10.1111/jdv.17660', '92-Year-Old Sunscreen Photo'],
    ['10.1161/circ.152.suppl_3.4371606', 'American Heart Association Scientific Sessions 2025'],
    ['10.7759/cureus.c476', 'Correction (patient\'s age 63'],
  ],
  'The year in the words belongs to another study in the same paragraph.': [
    ['10.1038/s41598-023-30455-9', 'A separate cohort study found high plant protein'],
  ],
  'The registry lists the authors in another order, or only one of them.': [
    ['10.12659/ajcr.892804', 'Brancheau D'],
    ['10.12659/msm.890777', 'Skarlovnik A'],
    ['10.4103/0972-124x.138690', 'Sale ST'],
    ['10.4103/2279-042x.192462', 'Seyyedmajidi M'],
    ['10.2147/ijwh.s41021', 'Roshdy E'],
    ['10.2147/tcrm.s23036', 'Lemoine P'],
    ['10.2147/cia.s40348', 'Richter Y'],
  ],
  'The registry has another name in place of the first author\'s: an address, another person, a given name or a footnote letter.': [
    ['10.17113/ftb.56.01.18.5491', 'Raveendran S'],
    ['10.2147/dmso.s75357', 'Vinson JA'],
    ['10.1101/2022.06.24.22276843', 'Kianifard T'],
    ['10.3390/nu12103045', 'Prasadi VPN'],
    ['10.1016/s0301-0546(03)79163-0', 'León F'],
  ],
  'The registry has the title in another language, or only its first words.': [
    ['10.1055/s-2004-814438', 'Is ginger a relevant antiemetic'],
    ['10.3305/nh.2015.31.3.8400', 'Polyphenols benefits of olive leaf'],
    ['10.3305/nh.2015.32.5.9601', 'Ganoderma lucidum improves physical fitness'],
    ['10.6133/apjcn.2014.23.4.24', 'Turmeric improves post-prandial working memory'],
    ['10.2165/00126839-200304030-00009', 'EGb 761: ginkgo biloba extract'],
  ],
  'The words shorten the title so far that few of its words are left.': [
    ['10.1093/jtm/taaa041', 'ACE inhibitors, ARBs, and COVID-19'],
  ],
  'The registry has the year the journal put an old paper online, not the year of its issue.': [
    ['10.1159/000185238', '1989;51(1)'],
    ['10.1159/000119366', '1997;36(2)'],
    ['10.1159/000275883', '1986;48(5)'],
    ['10.1159/000138781', '1991;42(2)'],
    ['10.1159/000284698', '1991;24(2)'],
    ['10.1159/000250926', '1978;156(5)'],
    ['10.1159/000248823', '1987;175(4)'],
    ['10.1159/000237979', '1981;27(3)'],
    ['10.1159/000125593', '1990;52(3)'],
    ['10.1055/s-0031-1296944', '2004;54(2)'],
    ['10.1111/j.1600-0404.1994.tb02735.x', '1994;90(5)'],
    ['10.1046/j.1365-2249.2001.01559.x', '*Clin Exp Immunol*. 2001'],
  ],
  'The words have the year it went online, the registry the year of its issue.': [
    ['10.1080/10408398.2018.1517724', '2018;60(1)'],
  ],
};

interface Reference { place: string; doi: string; words: string }

const DOI = /10\.\d{4,9}\/[^\s"'<>\]`|\\]+/g;

/** A publisher's link can add a page name, a version or an article number after the DOI. */
function cleanDoi(found: string): string {
  let doi = decodeURIComponent(found.replace(/[?#&].*$/, '').replace(/%(?![\da-f]{2})/gi, '%25')).toLowerCase();
  for (let depth = 0, i = 0; i < doi.length; i++) {
    if (doi[i] === '(') depth++;
    if (doi[i] === ')' && --depth < 0) doi = doi.slice(0, i);
  }
  return doi.replace(/(\/(full|pdf|epdf|abstract|fulltext|html|meta))+$|\.(full|pdf|abstract)$|(?<=^10\.1101\/.*)v\d+$|(?<=^10\.1093\/.*)\/\d{6,}$/, '')
    .replace(/[.,;:*_]+$/, '');
}

const tidy = (text: string) => text.replace(/^.*label: ?/, '')
  .replace(/https?:\/\/\S*|<[^>]*>|<a href="/g, ' ').replace(/\s+/g, ' ').trim();

/** A DOI's words run from the DOI before it, or from the start of the line. In HTML they can be the link's own text. */
function referencesIn(line: string, place: string, lineBefore = ''): Reference[] {
  const found: Reference[] = [];
  const matches = [...line.matchAll(DOI)];
  let from = 0;
  for (const [i, match] of matches.entries()) {
    const doi = cleanDoi(match[0]);
    const before = line.slice(from, match.index);
    from = match.index + match[0].length;
    if (doi === found.at(-1)?.doi) continue;
    let words = tidy(/^\s*url:/.test(before) ? lineBefore : before);
    if (!/\p{L}{3}/u.test(words)) words = tidy(/^"[^>]*>(.*)/.exec(line.slice(from, matches[i + 1]?.index))?.[1] ?? '');
    found.push({ place, doi, words });
  }
  return found;
}

const YEAR = /\b(?:19|20)\d\d\b(?!-\d)/;

/** A bare link or a plain sentence names no paper. A numbered line, "et al." or a year does. */
const namesAPaper = ({ words }: Reference) =>
  /\p{L}{3}/u.test(words) && (YEAR.test(words) || words.includes(' et al') || /^(\[\d+\\?\]|\d+\\?\.) /.test(words));

const wordsOf = (text: string): string[] => text.toLowerCase()
  .replace(/[øłßæđıœ]/g, (c) => ({ ø: 'o', ł: 'l', ß: 'ss', æ: 'ae', đ: 'd', ı: 'i', œ: 'oe' })[c] ?? c)
  .normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').match(/[a-z]+/g) ?? [];

/** How much of the saved title stands in the text, from 0 to 1. */
function titleShare(title: string, text: string): number {
  const inText = new Set(wordsOf(text));
  const long = [...new Set(wordsOf(title))].filter((word) => word.length > 4);
  return long.length ? long.filter((word) => inText.has(word)).length / long.length : 0;
}

const LEADING_NAME = /^[^\p{L}]*(?:(?:de|da|di|van|von|el) )*\p{Lu}[\p{L}'’-]*\p{Ll}(?: \p{Lu}[\p{L}'’-]+)?(?: \p{Lu}{1,3}[,.]|,? et al| (?:19|20)\d\d)/u;

/** What the words and the saved record disagree on, or nothing. */
function difference(words: string, record: DoiRecord): string | undefined {
  const inText = wordsOf(words);
  const name = wordsOf(record.author);
  const joined = name.join('');
  const author = name.length > 0 && (name.length > 3
    ? name.every((word) => word === 'the' || inText.includes(word))
    : [...name.filter((word) => word.length > 2), joined].some((word) => inText.includes(word))
      || (joined.length > 3 && inText.join('').includes(joined)));
  const title = titleShare(record.title, words) >= 0.5;
  const quoted = /^\[\d+\] [^"“]*["“]([^"”]{25,})["”]/.exec(words)?.[1];
  if (!author && !title) return 'the author and the title';
  if (quoted && record.title && titleShare(record.title, quoted) < 0.25) return 'the title';
  if (!author && name.length && LEADING_NAME.test(words)) return 'the author';
  const years = words.match(new RegExp(YEAR, 'g'))?.map(Number) ?? [];
  if (years.length && record.year && !years.some((year) => Math.abs(year - Number(record.year)) <= 1)) return 'the year';
  return undefined;
}

/** What a person reads when the check fails: each fault with its repair. Empty when every DOI names its paper. */
function problems(references: Reference[], records: Map<string, DoiRecord>, excused = EXCUSED): string {
  const unknown = new Map<string, string>();
  const wrong: string[] = [];
  for (const { place, doi, words } of references) {
    const excuse = Object.keys(excused).find((why) => excused[why]?.some(([d, w]) => d === doi && words.includes(w)));
    const record = records.get(doi);
    if (!record) {
      if (excuse !== WAITING) unknown.set(doi, place);
      continue;
    }
    const differs = difference(words, record);
    if (!differs || excuse) continue;
    wrong.push(`${place}: the words and the DOI differ in ${differs}.\n    The words: ${words.slice(0, 200)}\n`
      + `    The DOI:   ${doi} is ${[record.author, record.year].join(' ').trim()}, ${record.title}`);
  }
  return [
    unknown.size && `${[...unknown].map(([doi, place]) => `${place}: ${doi} has no saved record.`).join('\n')}\n`
      + `  Run this and commit tools/doi-records.tsv:\n  node tools/doi-record.mjs ${[...unknown.keys()].map((d) => `'${d}'`).join(' ')}`,
    wrong.length && `${wrong.join('\n')}\n  Find the DOI of the paper the words name, or correct a slip in the words. Do not rename the reference to fit the DOI.\n`
      + '  Never edit tools/doi-records.tsv: it holds what the registry says.\n'
      + '  If the DOI does open the named paper, add it to EXCUSED in tools/doi-record.test.ts under its reason.',
  ].filter(Boolean).join('\n');
}

const readLines = (lines: string[], file: string): Reference[] =>
  lines.flatMap((line, i) => referencesIn(line, `${file}:${i + 1}`, lines[i - 1])).filter(namesAPaper);

function allReferences(): Reference[] {
  const files = execFileSync('git', ['grep', '-lIE', '10\\.[0-9]{4,9}/', '--', '.', ...LEFT_OUT.map((p) => `:!${p}`)],
    { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');
  return files.flatMap((file) => readLines(readFileSync(join(ROOT, file), 'utf8').split('\n'), file));
}

const references = allReferences();

describe('a DOI belongs to the paper named beside it (US-07 AC40)', () => {
  it('every DOI opens the paper its words name', () => {
    expect(references.length).toBeGreaterThan(3000);
    const found = problems(references, readRecords());
    expect(found, found).toBe('');
  });

  it('every excuse is still needed', () => {
    const records = readRecords();
    const idle = Object.values(EXCUSED).flat().filter(([doi, words]) =>
      !problems(references.filter((r) => r.doi === doi && r.words.includes(words)), records, {})).join('\n');
    expect(idle, `Delete these lines from EXCUSED. Their reference is gone or passes without them:\n${idle}`).toBe('');
  });

  it('the saved records are sorted, one line for each DOI, so that two branches can both add one', () => {
    const lines = readFileSync(RECORDS, 'utf8').split('\n').slice(0, -1);
    const saved = [...readRecords()].map(([doi, r]) => [doi, r.author, r.year, r.title].join('\t')).sort();
    expect(lines.join('\n') === saved.join('\n'), "Run node tools/doi-record.mjs '<doi>' for the DOIs you added. It sorts the file and drops conflict marks.").toBe(true);
  });
});

describe('what the check stops (US-07 AC40)', () => {
  const SALT = '10.1000/salt(20)1';
  const SLEEP = '10.1000/sleep';
  const SHORT = '10.1000/short';
  const saved = new Map<string, DoiRecord>([
    [SALT, { author: 'Müller', year: '2020', title: 'Dietary sodium reduction and blood pressure' }],
    [SLEEP, { author: 'Low', year: '2019', title: 'Melatonin agonists in insomnia: an umbrella review' }],
    [SHORT, { author: 'Li', year: '2022', title: 'Vitamin C and iron deficiency anaemia' }],
  ]);
  const check = (...lines: string[]) => problems(readLines(lines, 'page.md'), saved, {});

  it.each([
    ['a card', `{ label: 'Muller 2020 – Salt (BMJ)', url: 'https://doi.org/${SALT}' },`],
    ['a reference without a link', `- Müller 2021, salt and pressure, BMJ (DOI: ${SALT})`],
    ['a title without its author', `3. Dietary sodium reduction and blood pressure: [link](https://www.bmj.com/doi/full/${SALT}?x=1)`],
    ['two on one line', `Salt: Müller 2020, https://doi.org/${SALT}; Low 2019 [${SLEEP}](https://doi.org/${SLEEP}).`],
    ['a name after its link', `<li><a href="https://doi.org/${SALT}" target="_blank">Müller et al., BMJ 2020</a></li>`],
    ['a sentence that names no paper', `People slept longer ([study](https://doi.org/${SALT})).`],
  ])('passes %s', (_, line) => expect(check(line)).toBe(''));

  it.each([
    ['another paper\'s DOI', 'the author and the title', `- Müller 2020, salt and pressure (DOI: ${SLEEP})`],
    ['a wrong name after its link', 'the author and the title', `<li><a href="https://doi.org/${SALT}">Low et al., Sleep 2020</a></li>`],
    ['a short name whose letters stand in other words', 'the author and the title', `- Hansen 2022, salt and public health (DOI: ${SHORT})`],
    ['a year two off', 'the year', `- Müller 2022, salt and pressure (DOI: ${SALT})`],
    ['another author', 'the author', `[1] Smith AB, et al. "Dietary sodium reduction and blood pressure." *BMJ*. 2020. doi: ${SALT}`],
    ['the same author\'s other paper', 'the title', `[1] Müller A. "Coffee and sleep in older adults." *BMJ*. 2020. doi: ${SALT}`],
  ])('stops %s', (_, differs, line) => {
    expect(check(line)).toContain(`page.md:1: the words and the DOI differ in ${differs}.`);
    expect(check(line)).toContain('Find the DOI of the paper the words name');
    expect(check(line)).toMatch(/The DOI: {3}10\.1000\S+ is (Müller 2020, Dietary|Low 2019, Melatonin|Li 2022, Vitamin)/);
  });

  it('reads the label on the line above its DOI', () => {
    expect(check("  label: 'Low 2019 – Melatonin',", `  url: 'https://doi.org/${SALT}',`)).toContain('The words: \'Low 2019 – Melatonin');
  });

  it('excuses a DOI beside the listed words only', () => {
    const excused = { 'named by its trial': [[SALT, 'SPRINT 2020'] as [string, string]] };
    const found = (words: string) => problems(readLines([`- ${words} (DOI: ${SALT})`], 'page.md'), saved, excused);
    expect(found('SPRINT 2020, target')).toBe('');
    expect(found('ACCORD 2020, target')).toContain('differ in the author and the title');
  });

  it('asks for the record of a new DOI with one command for all of them', () => {
    expect(check('- Lee 2026, a trial (DOI: 10.1000/New)', '- Kim 2026, a trial (DOI: 10.1000/b(1))')).toBe(
      'page.md:1: 10.1000/new has no saved record.\npage.md:2: 10.1000/b(1) has no saved record.\n'
      + "  Run this and commit tools/doi-records.tsv:\n  node tools/doi-record.mjs '10.1000/new' '10.1000/b(1)'");
  });
});

describe('tools/doi-record.mjs (US-07 AC40)', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'doi-')), 'records.tsv');
  const registry = (async (url: string) => (/10.1000%2F(coffee|b)$/.test(url)
    ? Response.json({ author: [{ family: 'Berg' }], issued: { 'date-parts': [[2021, 5]] }, title: 'Morning <i>coffee</i> &amp; sleep' })
    : new Response('', { status: 404 }))) as typeof fetch;

  it('saves what the registry says, also over a line that was edited by hand, so a wrong DOI stays wrong', async () => {
    const wrong = referencesIn('- Hansen 2021, salt and pressure (DOI: 10.1000/coffee)', 'page.md:1');
    writeFileSync(file, '<<<<<<< HEAD\n10.1000/coffee\tHansen\t2021\tSalt and pressure\n');
    expect(problems(wrong, readRecords(file), {})).toBe('');
    expect(await saveRecords(['https://doi.org/10.1000/COFFEE'], file, registry)).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe('10.1000/coffee\tBerg\t2021\tMorning coffee & sleep\n');
    expect(problems(wrong, readRecords(file), {})).toContain('differ in the author and the title');
  });

  it('keeps the file sorted', async () => {
    expect(await saveRecords(['10.1000/b'], file, registry)).toBe(true);
    expect([...readRecords(file).keys()]).toEqual(['10.1000/b', '10.1000/coffee']);
  });

  it('saves nothing for a DOI that no registry knows', async () => {
    expect(await saveRecords(['10.1000/none'], file, registry)).toBe(false);
    expect(readRecords(file).has('10.1000/none')).toBe(false);
  });
});
