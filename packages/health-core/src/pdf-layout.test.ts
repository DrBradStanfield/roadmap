/**
 * US-12 AC35: a text PDF page goes to the model as its printed lines, a TAB between columns, so each
 * row reads test name, value, unit and reference range. Lossless: the layout only regroups a page's
 * fragments; a page it cannot lay out safely gets null and the caller sends the old joined text.
 * Fragments are in PDF user space (y up); each case checks the text a caller gets.
 */
import { describe, expect, it } from 'vitest';
import { isCleanPage, layoutPdfPage, type PdfFragment } from './pdf-layout';
import { unifiedSystemPrompt } from './lab-extraction-contract';

/** A fragment of `text` at (x, y), `size` points high, about half a point of width per point of size per character. */
const run = (text: string, x: number, y: number, size = 10): PdfFragment => ({ text, x, y, width: text.length * size * 0.5, height: size, angle: 0 });
/** The same fragment drawn turned 90° counter-clockwise: it reads upward, lines step right. */
const turned = (text: string, along: number, line: number, size = 10): PdfFragment => ({ ...run(text, line, along, size), angle: 90 });

/** A results table: header and three rows, at columns 72 / 200 / 260 / 340, rows 20 points apart. */
const TABLE: string[][] = [
  ['Test', 'Result', 'Units', 'Reference'],
  ['Haemoglobin', '128', 'g/L', '115 - 165'],
  ['Platelets', '412 H', '10^9/L', '150 - 400'],
  ['Sodium', '139', 'mmol/L', '135 - 145'],
];
const COLUMNS = [72, 200, 260, 340];
const tableRuns = (order: 'rows' | 'columns'): PdfFragment[] => {
  const cell = (r: number, c: number) => run(TABLE[r][c], COLUMNS[c], 700 - 20 * r);
  const rows = TABLE.map((_, r) => r);
  return order === 'rows'
    ? rows.flatMap((r) => COLUMNS.map((_, c) => cell(r, c)))
    : COLUMNS.flatMap((_, c) => rows.map((r) => cell(r, c)));
};
const TABLE_TEXT = TABLE.map((row) => row.join('\t')).join('\n');

/** A six-column table whose column after Result holds words (adversary review of PR 2577). */
const FLAG_ROWS = [
  ['Test', 'Result', 'Flag', 'Units', 'Reference range', 'Previous'],
  ['Sodium', '140', 'Normal', 'mmol/L', '135-145', '139'],
  ['Potassium', '4.1', 'Normal', 'mmol/L', '3.5-5.2', '4.3'],
  ['Chloride', '111', 'High', 'mmol/L', '95-110', '104'],
  ['Urea', '5.2', 'Normal', 'mmol/L', '2.5-7.8', '5.0'],
  ['Creatinine', '88', 'Normal', 'umol/L', '60-110', '91'],
  ['Glucose', '6.4', 'High', 'mmol/L', '3.0-5.4', '5.9'],
];
const FLAG_COLUMNS = [40, 160, 230, 300, 380, 470];

const panel = (rows: string[][], x: number) => rows.flatMap(([n, v], i) => [run(n, x, 700 - 15 * i), run(v, x + 100, 700 - 15 * i)]);
const LEFT = [['Sodium', '139'], ['Potassium', '4.1'], ['Urea', '5.6'], ['Creatinine', '82']];
const RIGHT = [['Haemoglobin', '141'], ['Platelets', '265'], ['Ferritin', '96'], ['Lymphocytes', '2.1']];

const cases: Array<{ name: string; fragments: PdfFragment[]; text: string }> = [
  { name: 'a row-ordered table: one line per row, a TAB between cells', fragments: tableRuns('rows'), text: TABLE_TEXT },
  { name: 'a table drawn column by column reads as rows', fragments: tableRuns('columns'), text: TABLE_TEXT },
  {
    name: 'a six-column table with words in the Flag column stays one line per row, all six cells',
    fragments: FLAG_ROWS.flatMap((row, i) => row.map((c, k) => run(c, FLAG_COLUMNS[k], 700 - 14 * i))),
    text: FLAG_ROWS.map((row) => row.join('\t')).join('\n'),
  },
  {
    name: 'two panels side by side share lines, each value beside its own name',
    fragments: [...panel(LEFT, 72), ...panel(RIGHT, 320)],
    text: LEFT.map((l, i) => [...l, ...RIGHT[i]].join('\t')).join('\n'),
  },
  {
    name: 'a label column keeps each label beside its value',
    fragments: [['Patient', 'SAMPLE, Alex'], ['Collected', '2026-09-28']].flatMap(([k, v], i) => [run(k, 72, 700 - 15 * i), run(v, 160, 700 - 15 * i)]),
    text: 'Patient\tSAMPLE, Alex\nCollected\t2026-09-28',
  },
  {
    name: 'a line with no gaps (Name: value) stays as printed',
    fragments: [run('Creatinine: 81 umol/L (60-110)', 40, 700)],
    text: 'Creatinine: 81 umol/L (60-110)',
  },
  {
    name: 'a page drawn turned 90° reads as if upright',
    fragments: [
      turned('Haemoglobin', 72, 100), turned('128', 200, 100), turned('g/L', 260, 100),
      turned('Sodium', 72, 120), turned('139', 200, 120), turned('mmol/L', 260, 120),
    ],
    text: 'Haemoglobin\t128\tg/L\nSodium\t139\tmmol/L',
  },
  {
    name: 'a raised run after "10" is a power: 10^9/L',
    fragments: [run('WBC', 72, 700), run('6.2', 200, 700), run('10', 260, 700), run('9', 270, 703.5, 7), run('/L', 273.5, 700)],
    text: 'WBC\t6.2\t10^9/L',
  },
  {
    name: 'a raised run after "x10" is a power too: x10^3',
    fragments: [run('Platelets', 72, 700), run('265', 200, 700), run('x10', 260, 700), run('3', 275, 703.5, 7)],
    text: 'Platelets\t265\tx10^3',
  },
  {
    name: 'any other raised run (a footnote mark) is joined with a space: 5.6 1',
    fragments: [run('Ferritin', 40, 700), { ...run('5.6', 200, 700), width: 15 }, { ...run('1', 215.5, 703.5, 6), width: 3 }, run('ug/L', 260, 700)],
    text: 'Ferritin\t5.6 1\tug/L',
  },
  {
    name: 'a lowered run (a subscript) is joined with a space: HbA 1c',
    fragments: [{ ...run('HbA', 40, 700), width: 18 }, { ...run('1c', 58, 697, 6), width: 6 }, run('48', 200, 700)],
    text: 'HbA 1c\t48',
  },
  {
    name: 'runs a little apart are one cell with a space; runs that touch join',
    fragments: [run('Glucose,', 72, 700), run('fasting', 115, 700), run('104', 200, 700), run('mg', 260, 700), run('/dL', 270, 700)],
    text: 'Glucose, fasting\t104\tmg/dL',
  },
  {
    name: 'whitespace inside a fragment is one space; blank fragments add nothing',
    fragments: [run('Sodium  ,\n fasting', 72, 700), { ...run('   ', 150, 700), width: 0 }, run('139', 200, 700)],
    text: 'Sodium , fasting\t139',
  },
  {
    name: 'a 20pt value beside 8pt rows: the rows stay apart and the columns stay TABs (gaps measured in the page\'s median em)',
    fragments: [
      run('Sodium', 40, 700, 8), run('139', 140, 700, 8), run('mmol/L', 200, 700, 8),
      run('Potassium', 40, 690, 8), run('6.8', 140, 690, 20), run('mmol/L', 200, 690, 8),
      run('Urea', 40, 680, 8), run('5.6', 140, 680, 8), run('mmol/L', 200, 680, 8),
    ],
    text: 'Sodium\t139\tmmol/L\nPotassium\t6.8\tmmol/L\nUrea\t5.6\tmmol/L',
  },
  {
    name: 'a known limit, pinned: a blank cell is one TAB, so later cells shift left of their header',
    fragments: [
      run('Test', 40, 700), run('Result', 160, 700), run('Flag', 230, 700), run('Units', 300, 700),
      run('Sodium', 40, 686), run('140', 160, 686), run('mmol/L', 300, 686),
    ],
    text: 'Test\tResult\tFlag\tUnits\nSodium\t140\tmmol/L',
  },
  { name: 'an empty page gives no text', fragments: [], text: '' },
  { name: 'a single fragment is its own text', fragments: [run('Ferritin 85 ug/L', 72, 700)], text: 'Ferritin 85 ug/L' },
];

/** A table set on a text layer leaning `deg` degrees, as an OCR'd scan's can. */
const skewed = (deg: number) => {
  const r = (deg * Math.PI) / 180;
  return [['Sodium', '140', 'mmol/L'], ['Potassium', '4.1', 'mmol/L'], ['Chloride', '104', 'mmol/L']].flatMap((row, i) =>
    row.map((c, k) => { const x = [40, 340, 400][k]; return { ...run(c, x, 700 - 12 * i + (x - 40) * Math.tan(-r)), angle: -deg }; }));
};
const unclean: Array<{ name: string; fragments: PdfFragment[] }> = [
  { name: 'a text layer leaning 1.5°', fragments: skewed(1.5) },
  { name: 'a text layer leaning 0.5°', fragments: skewed(0.5) },
  {
    name: 'a portrait header above a table turned 90° (two directions)',
    fragments: [run('Collected: 12/03/2026', 40, 766), turned('Haemoglobin', 100, 100), turned('130', 300, 100)],
  },
  { name: 'a run with no width', fragments: [run('Sodium', 40, 700), { ...run('140', 200, 700), width: 0 }, run('mmol/L', 260, 700)] },
  { name: 'a run with no height', fragments: [run('Sodium', 40, 700), { ...run('140', 200, 700), height: 0 }] },
  { name: 'mirrored text (180°) beside upright text', fragments: [run('Sodium', 40, 700), { ...run('140', 200, 700), angle: 180 }] },
  { name: 'a diagonal watermark', fragments: [run('Sodium', 40, 700), run('139', 200, 700), { ...run('SAMPLE', 200, 400, 40), angle: 45 }] },
];

describe('US-12 AC35: layoutPdfPage keeps rows and columns', () => {
  it.each(cases)('$name', ({ fragments, text }) => {
    expect(layoutPdfPage(fragments)).toBe(text);
  });

  it.each(unclean)('not clean, so null and the caller sends the old text: $name', ({ fragments }) => {
    expect(isCleanPage(fragments)).toBe(false);
    expect(layoutPdfPage(fragments)).toBeNull();
  });

  it('a lean within 0.3° is clean', () => {
    expect(layoutPdfPage(skewed(0.2))).toBe('Sodium\t140\tmmol/L\nPotassium\t4.1\tmmol/L\nChloride\t104\tmmol/L');
  });
});

/** A seeded generator (mulberry32), so a failure reproduces. */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const chars = (s: string) => [...s.replace(/[\s^]/g, '')].sort().join('');

describe('US-12 AC35: the layout is lossless on every page', () => {
  it('a clean page\'s text holds exactly the old join\'s characters, each once, over 500 random pages', () => {
    const rand = seeded(35);
    const alphabet = 'ABCabc0123456789.<>/-()% ';
    for (let page = 0; page < 500; page++) {
      const fragments: PdfFragment[] = Array.from({ length: 1 + Math.floor(rand() * 40) }, () => {
        const text = Array.from({ length: 1 + Math.floor(rand() * 8) }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');
        const height = [6, 8, 10, 12][Math.floor(rand() * 4)];
        return { text, x: rand() * 500, y: rand() * 800, width: 1 + rand() * 80, height, angle: [0, 90, 180, 270][page % 4] };
      });
      const text = layoutPdfPage(fragments);
      expect(text, `page ${page}`).not.toBeNull();
      expect(chars(text!), `page ${page}`).toBe(chars(fragments.map((f) => f.text).join(' ')));
    }
  });
  it('any page, clean or not, gives null (the caller sends the old join) or the same characters, over 500 random pages', () => {
    const rand = seeded(36);
    let laidOut = 0;
    for (let page = 0; page < 500; page++) {
      const fragments: PdfFragment[] = Array.from({ length: 1 + Math.floor(rand() * 20) }, () => ({
        text: ['Na', '140', ' ', 'mmol/L', '10', '9', '^x'][Math.floor(rand() * 7)],
        x: rand() * 300, y: rand() * 300,
        width: rand() < 0.05 ? 0 : 1 + rand() * 40,
        height: rand() < 0.05 ? 0 : [6, 10, 20][Math.floor(rand() * 3)],
        angle: rand() < 0.1 ? rand() * 360 : rand() < 0.1 ? rand() - 0.5 : 0,
      }));
      const text = layoutPdfPage(fragments);
      if (text === null) continue;
      laidOut++;
      expect(chars(text), `page ${page}`).toBe(chars(fragments.map((f) => f.text).join(' ')));
    }
    expect(laidOut).toBeGreaterThan(50);
  });
});

describe('US-12 AC35: the lab prompt says how text pages are laid out (the owner\'s words, 2026-12-07)', () => {
  const sentence = "Text pages keep the report's layout: each line is one printed line, and a TAB separates columns; a column's header is the line above its first row.";
  it.each(['full', 'metadata'] as const)('%s: once, in rule 9, after its column-header rule', (mode) => {
    const prompt = unifiedSystemPrompt(mode);
    expect(prompt.split(sentence)).toHaveLength(2);
    const rule9 = prompt.split('\n').find((l) => l.startsWith('  9. UNITS'));
    expect(rule9?.endsWith(`Never guess one. ${sentence}`)).toBe(true);
  });
});
