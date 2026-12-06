/**
 * US-12 AC35: a text PDF page goes to the model as its printed lines, a TAB between columns. The rule:
 * the text is today's text (fragments joined by spaces, in stream order) with some spaces turned into
 * line breaks or TABs. A printed line that is not one stream-order run of fragments is split into its
 * runs, each its own line; only a page that is not clean gets null, and the caller sends today's text.
 * Fragments are in PDF user space (y up), listed in stream order; each case checks the text a caller gets.
 */
import { describe, expect, it } from 'vitest';
import { isCleanPage, layoutPdfPage, type PdfFragment } from './pdf-layout';
import { unifiedSystemPrompt } from './lab-extraction-contract';

/** A fragment of `text` at (x, y), `size` points high, about half a point of width per point of size per character. */
const run = (text: string, x: number, y: number, size = 10): PdfFragment => ({ text, x, y, width: text.length * size * 0.5, height: size, angle: 0 });
/** The same fragment drawn turned 90° counter-clockwise: it reads upward, lines step right. */
const turned = (text: string, along: number, line: number, size = 10): PdfFragment => ({ ...run(text, line, along, size), angle: 90 });
/** Rows of cells at the given columns, `pitch` points apart, in stream order row by row. */
const grid = (rows: string[][], columns: number[], pitch = 14, top = 700) =>
  rows.flatMap((row, i) => row.flatMap((c, k) => (c ? [run(c, columns[k], top - pitch * i)] : [])));
const tabbed = (rows: string[][]) => rows.map((row) => row.filter(Boolean).join('\t')).join('\n');

const TABLE = [
  ['Test', 'Result', 'Units', 'Reference'],
  ['Haemoglobin', '128', 'g/L', '115 - 165'],
  ['Platelets', '412 H', '10^9/L', '150 - 400'],
  ['Sodium', '139', 'mmol/L', '135 - 145'],
];
const COLUMNS = [72, 200, 260, 340];
/** A six-column table whose column after Result holds words (adversary review of PR 2577). */
const FLAG_ROWS = [
  ['Test', 'Result', 'Flag', 'Units', 'Reference range', 'Previous'],
  ['Sodium', '140', 'Normal', 'mmol/L', '135-145', '139'],
  ['Chloride', '111', 'High', 'mmol/L', '95-110', '104'],
  ['Glucose', '6.4', 'High', 'mmol/L', '3.0-5.4', '5.9'],
];
const LEFT = [['Sodium', '139'], ['Potassium', '4.1'], ['Urea', '5.6']];
const RIGHT = [['Haemoglobin', '141'], ['Platelets', '265'], ['Ferritin', '96']];

const laidOut: Array<{ name: string; fragments: PdfFragment[]; text: string }> = [
  { name: 'a table stored row by row: one line per row, a TAB between cells', fragments: grid(TABLE, COLUMNS), text: tabbed(TABLE) },
  { name: 'a six-column table with words in its Flag column: one TAB line per row, all six cells', fragments: grid(FLAG_ROWS, [40, 160, 230, 300, 380, 470]), text: tabbed(FLAG_ROWS) },
  {
    name: 'two panels stored line by line across both share lines, each value beside its own name',
    fragments: grid(LEFT.map((l, i) => [...l, ...RIGHT[i]]), [72, 172, 320, 420]),
    text: tabbed(LEFT.map((l, i) => [...l, ...RIGHT[i]])),
  },
  { name: 'a label column keeps each label beside its value', fragments: grid([['Patient', 'SAMPLE, Alex'], ['Collected', '2026-09-28']], [72, 160]), text: 'Patient\tSAMPLE, Alex\nCollected\t2026-09-28' },
  { name: 'a line with no gaps (Name: value) stays as printed', fragments: [run('Creatinine: 81 umol/L (60-110)', 40, 700)], text: 'Creatinine: 81 umol/L (60-110)' },
  {
    name: 'a page drawn turned 90° reads as if upright',
    fragments: [turned('Haemoglobin', 72, 100), turned('128', 200, 100), turned('Sodium', 72, 120), turned('139', 200, 120)],
    text: 'Haemoglobin\t128\nSodium\t139',
  },
  {
    name: 'a raised 9 after x10 is a run like any other: a space, as today',
    fragments: [run('WBC', 72, 700), run('6.2', 200, 700), run('x10', 260, 700), { ...run('9', 275, 703.5, 6), width: 3 }, run('/L', 278, 700)],
    text: 'WBC\t6.2\tx10 9 /L',
  },
  {
    name: '110 with a raised 2 gives "110 2", never a caret',
    fragments: [run('Ferritin', 40, 700), { ...run('110', 160, 700), width: 15 }, { ...run('2', 175, 703.5, 6), width: 3 }, run('ug/L', 230, 700)],
    text: 'Ferritin\t110 2\tug/L',
  },
  {
    name: 'runs that touch or sit a little apart get one space, as today',
    fragments: [run('Glucose,', 72, 700), run('fasting', 115, 700), run('104', 200, 700), run('mg', 260, 700), run('/dL', 270, 700)],
    text: 'Glucose, fasting\t104\tmg /dL',
  },
  {
    name: 'a 20pt value beside 8pt rows: the rows stay apart and the columns stay TABs (the page\'s median em)',
    fragments: [
      run('Sodium', 40, 700, 8), run('139', 140, 700, 8), run('mmol/L', 200, 700, 8),
      run('Potassium', 40, 690, 8), run('6.8', 140, 690, 20), run('mmol/L', 200, 690, 8),
      run('Urea', 40, 680, 8), run('5.6', 140, 680, 8), run('mmol/L', 200, 680, 8),
    ],
    text: 'Sodium\t139\tmmol/L\nPotassium\t6.8\tmmol/L\nUrea\t5.6\tmmol/L',
  },
  {
    name: 'a known limit, pinned: a blank cell is one TAB, so later cells shift left of their header',
    fragments: grid([['Test', 'Result', 'Flag', 'Units'], ['Sodium', '140', '', 'mmol/L']], [40, 160, 230, 300]),
    text: 'Test\tResult\tFlag\tUnits\nSodium\t140\tmmol/L',
  },
  {
    name: 'whitespace inside a fragment is one space; blank fragments add nothing',
    fragments: [run('Sodium  ,\n fasting', 72, 700), { ...run('   ', 150, 700), width: 0 }, run('139', 200, 700)],
    text: 'Sodium , fasting\t139',
  },
  { name: 'an empty page gives no text', fragments: [], text: '' },
  { name: 'a single fragment is its own text', fragments: [run('Ferritin 85 ug/L', 72, 700)], text: 'Ferritin 85 ug/L' },
];

/** A table set on a text layer leaning `deg` degrees, as an OCR'd scan's can. */
const skewed = (deg: number) => [['Sodium', '140', 'mmol/L'], ['Potassium', '4.1', 'mmol/L']].flatMap((row, i) =>
  row.map((c, k) => { const x = [40, 340, 400][k]; return { ...run(c, x, 700 - 12 * i - (x - 40) * Math.tan((deg * Math.PI) / 180)), angle: -deg }; }));
/** A three-column grid of "name : value unit" cells, drawn column by column. */
const CELLS = [['Sodium : 139 mmol/L', 'Potassium : 4.1 mmol/L'], ['Urea : 5.6 mmol/L', 'Creatinine : 81 umol/L'], ['Haemoglobin : 141 g/L', 'Ferritin : 96 ug/L']];
/**
 * Clean pages where a printed line is not one stream-order run: the line splits into its runs, each its
 * own line, and the lines come out in stream order, so the text is the old join with breaks.
 */
const split: Array<{ name: string; fragments: PdfFragment[]; text: string }> = [
  {
    name: 'a footer drawn number first ("3", then "Page") below clean rows: the rows keep their TABs, the footer is two lines',
    fragments: [...grid(TABLE, COLUMNS), run('3', 300, 40), run('Page', 260, 40)],
    text: `${tabbed(TABLE)}\n3\nPage`,
  },
  {
    name: 'a details block drawn value first beside clean rows: the rows keep their TABs, each detail its own line',
    fragments: [...grid(LEFT, [72, 172]), run('2026-09-28', 420, 700), run('Collected', 320, 700), run('SAMPLE, Alex', 420, 686), run('Patient', 320, 686)],
    text: 'Sodium\t139\nPotassium\t4.1\nUrea\t5.6\n2026-09-28\nCollected\nSAMPLE, Alex\nPatient',
  },
  {
    name: 'a grid of "name : value unit" cells drawn column by column: one cell per line',
    fragments: CELLS.flatMap((column, k) => column.map((c, i) => run(c, [40, 220, 400][k], 700 - 14 * i))),
    text: 'Sodium : 139 mmol/L\nPotassium : 4.1 mmol/L\nUrea : 5.6 mmol/L\nCreatinine : 81 umol/L\nHaemoglobin : 141 g/L\nFerritin : 96 ug/L',
  },
  {
    name: 'overprinted text, each run drawn twice at once at the same spot: both copies kept, in stream order',
    fragments: [['Sodium', '139'], ['Potassium', '4.1']].flatMap(([n, v], i) => [n, n, v, v].map((t, k) => run(t, k < 2 ? 72 : 172, 700 - 14 * i))),
    text: 'Sodium Sodium\t139 139\nPotassium Potassium\t4.1 4.1',
  },
  {
    name: 'overprinted text, the whole page drawn twice: every copy its own line, in stream order',
    fragments: [...grid(LEFT.slice(0, 2), [72, 172]), ...grid(LEFT.slice(0, 2), [72, 172])],
    text: 'Sodium\n139\nPotassium\n4.1\nSodium\n139\nPotassium\n4.1',
  },
  {
    name: 'a table stored column by column: one cell per line, column by column',
    fragments: TABLE[0].flatMap((_, k) => TABLE.map((row, i) => run(row[k], COLUMNS[k], 700 - 14 * i))),
    text: 'Test\nHaemoglobin\nPlatelets\nSodium\nResult\n128\n412 H\n139\nUnits\ng/L\n10^9/L\nmmol/L\nReference\n115 - 165\n150 - 400\n135 - 145',
  },
  {
    name: 'two panels stored one after the other: the left panel\'s rows, then the right panel\'s',
    fragments: [...grid(LEFT, [72, 172]), ...grid(RIGHT, [320, 420])],
    text: 'Sodium\t139\nPotassium\t4.1\nUrea\t5.6\nHaemoglobin\t141\nPlatelets\t265\nFerritin\t96',
  },
  {
    name: 'a value set 0.7 em below its name: each value on its own line after its own name, never beside the next row\'s',
    fragments: [['Sodium', '140'], ['Potassium', '4.1'], ['Chloride', '104']].flatMap(([n, v], i) => [run(n, 40, 700 - 12 * i), run(v, 160, 700 - 12 * i - 7)]),
    text: 'Sodium\n140\nPotassium\n4.1\nChloride\n104',
  },
  {
    name: 'a page of small footnotes, where a raised 9 leaves its line: "x10", "9" and "/L" stay in stream order',
    fragments: [
      run('WBC', 40, 700), run('6.0', 160, 700), { ...run('x10', 230, 700), width: 15 }, { ...run('9', 245, 703.5, 6), width: 3 }, { ...run('/L', 248, 700), width: 8 },
      ...Array.from({ length: 20 }, (_, i) => run(`fn${i}`, 40, 200 - 7 * i, 6)),
    ],
    text: ['WBC\t6.0\tx10', '9', '/L', ...Array.from({ length: 20 }, (_, i) => `fn${i}`)].join('\n'),
  },
  {
    name: 'rows closer than half an em: every run its own line, in stream order',
    fragments: [['Sodium', '140'], ['Potassium', '4.1']].flatMap(([n, v], i) => [run(n, 40, 600 - 6 * i, 5), run(v, 160, 600 - 6 * i, 5)]).concat(Array.from({ length: 9 }, (_, i) => run(`Header ${i}`, 40, 700 - 20 * i, 14))),
    text: ['Sodium', '140', 'Potassium', '4.1', ...Array.from({ length: 9 }, (_, i) => `Header ${i}`)].join('\n'),
  },
];
const unclean: Array<{ name: string; fragments: PdfFragment[] }> = [
  { name: 'a text layer leaning 1.5°', fragments: skewed(1.5) },
  { name: 'a text layer leaning 0.5°', fragments: skewed(0.5) },
  { name: 'a portrait header above a table turned 90°', fragments: [run('Collected: 12/03/2026', 40, 766), turned('Haemoglobin', 100, 100), turned('130', 300, 100)] },
  { name: 'a run with no width', fragments: [run('Sodium', 40, 700), { ...run('140', 200, 700), width: 0 }] },
  { name: 'a run with no height', fragments: [run('Sodium', 40, 700), { ...run('140', 200, 700), height: 0 }] },
  { name: 'a run with no position', fragments: [run('Sodium', 40, 700), { ...run('140', 200, 700), x: NaN }] },
  { name: 'mirrored text (180°) beside upright text', fragments: [run('Sodium', 40, 700), { ...run('140', 200, 700), angle: 180 }] },
  { name: 'a diagonal watermark', fragments: [run('Sodium', 40, 700), { ...run('SAMPLE', 200, 400, 40), angle: 45 }] },
];

describe('US-12 AC35: layoutPdfPage keeps rows and columns', () => {
  it.each(laidOut)('$name', ({ fragments, text }) => {
    expect(layoutPdfPage(fragments)).toBe(text);
  });
  it.each(split)('a line that is not one stream-order run splits into its runs: $name', ({ fragments, text }) => {
    expect(isCleanPage(fragments)).toBe(true);
    expect(layoutPdfPage(fragments)).toBe(text);
    expect(text.replace(/[\t\n]/g, ' ')).toBe(fragments.map((f) => f.text).join(' '));
  });
  it.each(unclean)('not clean, so null (today\'s text): $name', ({ fragments }) => {
    expect(isCleanPage(fragments)).toBe(false);
    expect(layoutPdfPage(fragments)).toBeNull();
  });
  it('the separator, pinned: a copy drawn at the same x, nudged up, stays beside its original', () => {
    expect(layoutPdfPage([run('Na', 0, 700), run('Na', 0, 700.3), run('140', 50, 700)])).toBe('Na Na\t140');
  });
  it('the separator, pinned: overlapping runs (a negative gap) get a space', () => {
    expect(layoutPdfPage([run('Sodium', 40, 700), run('140', 60, 700)])).toBe('Sodium 140');
  });
  it('the separator, pinned: a stream predecessor to the right on the same printed line gets a break', () => {
    expect(layoutPdfPage([run('140', 160, 700), run('Sodium', 40, 700)])).toBe('140\nSodium');
  });
  it('a lean within 0.3° is clean', () => {
    expect(layoutPdfPage(skewed(0.2))).toBe('Sodium\t140\tmmol/L\nPotassium\t4.1\tmmol/L');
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

describe('US-12 AC35: every clean page is today\'s text with breaks and TABs; an unclean page is null', () => {
  /**
   * Random pages of uniquely named fragments ("t0", "t1", … in stream order): half laid out as rows with
   * jitter, half scattered; on every tenth page one fragment leans 2°, so that page is not clean.
   */
  const pages = (seed: number) => {
    const rand = seeded(seed);
    return Array.from({ length: 600 }, (_, page) => {
      const n = 1 + Math.floor(rand() * 30);
      const perRow = 1 + Math.floor(rand() * 6);
      return Array.from({ length: n }, (_, i): PdfFragment => {
        const height = [6, 8, 10, 12][Math.floor(rand() * 4)];
        const text = `t${i}`;
        const [x, y] = page % 2
          ? [rand() * 500, rand() * 800]
          : [40 + (i % perRow) * 70 + rand() * 4, 700 - Math.floor(i / perRow) * 14 - rand() * 2];
        const lean = page % 10 === 5 && i === n - 1 ? 2 : 0;
        return { text, x, y, width: text.length * height * 0.5, height, angle: [0, 90, 180, 270][page % 4] + lean };
      });
    });
  };

  it('with TABs and breaks read as spaces, every clean page is exactly today\'s text; unclean pages are null', () => {
    let clean = 0;
    for (const fragments of pages(35)) {
      const text = layoutPdfPage(fragments);
      if (!isCleanPage(fragments)) { expect(text).toBeNull(); continue; }
      clean++;
      expect(text).not.toBeNull();
      expect(text?.replace(/[\t\n]/g, ' ')).toBe(fragments.map((f) => f.text).join(' '));
    }
    expect(clean).toBeGreaterThanOrEqual(500);
    expect(clean).toBeLessThan(600);
  });
});

describe('US-12 AC35: lines come out in stream order, so the text is today\'s with some spaces made TABs or breaks', () => {
  it('A: a value set 0.7 em above its name keeps stream order, never the value first', () => {
    const fragments = [['Sodium', '140'], ['Potassium', '4.1'], ['Chloride', '104']].flatMap(([n, v], i) => [run(n, 40, 700 - 14 * i), run(v, 160, 700 - 14 * i + 7)]);
    expect(layoutPdfPage(fragments)).toBe('Sodium\n140\nPotassium\n4.1\nChloride\n104');
  });
  it('B: side panels with unaligned baselines, stored one after the other: the left rows, the heading, then the right rows', () => {
    const left = [['Sodium', '139'], ['Potassium', '4.1'], ['Urea', '5.6']].flatMap(([n, v], i) => [run(n, 40, 700 - 16 * i), run(v, 140, 700 - 16 * i)]);
    const right = [['Sodium', '131'], ['Potassium', '5.9'], ['Urea', '9.9']].flatMap(([n, v], i) => [run(n, 320, 692 - 16 * i), run(v, 420, 692 - 16 * i)]);
    expect(layoutPdfPage([...left, run('Collected 01/02/2019', 320, 708), ...right]))
      .toBe('Sodium\t139\nPotassium\t4.1\nUrea\t5.6\nCollected 01/02/2019\nSodium\t131\nPotassium\t5.9\nUrea\t9.9');
  });
  it('C: a trailing raised mark (1.73 m with a raised 2) stays after its row', () => {
    const fragments = [run('eGFR', 40, 700), run('>90', 160, 700), { ...run('mL/min/1.73 m', 230, 700), width: 65 }, { ...run('2', 295, 703.5, 6), width: 3 }, run('Creatinine', 40, 686), run('74', 160, 686)];
    expect(layoutPdfPage(fragments)).toBe('eGFR\t>90\tmL/min/1.73 m 2\nCreatinine\t74');
  });
  it('C: a two-line test name with its value centred between the lines keeps stream order', () => {
    const fragments = [run('Vitamin D', 40, 700), run('(25-OH)', 40, 688), run('72', 160, 694), run('Ferritin', 40, 670), run('140', 160, 670)];
    expect(layoutPdfPage(fragments)).toBe('Vitamin D\n(25-OH)\n72\nFerritin\t140');
  });
  it('D: every page (all clean), TABs and breaks read as spaces, is exactly today\'s text, whitespace collapsed', () => {
    const rand = seeded(37);
    for (let page = 0; page < 600; page++) {
      const perRow = 1 + Math.floor(rand() * 6);
      const fragments = Array.from({ length: 1 + Math.floor(rand() * 30) }, (_, i): PdfFragment => {
        const height = [6, 8, 10, 12][Math.floor(rand() * 4)];
        const text = ['Na', '140', 'mmol/L', '10', '9', 'x  y'][Math.floor(rand() * 6)];
        const [x, y] = page % 2
          ? [rand() * 500, rand() * 800]
          : [40 + (i % perRow) * 70 + rand() * 4, 700 - Math.floor(i / perRow) * 14 + (rand() - 0.5) * 12];
        return { text, x, y, width: text.length * height * 0.5, height, angle: [0, 90, 180, 270][page % 4] };
      });
      const text = layoutPdfPage(fragments);
      expect(text, `page ${page}`).not.toBeNull();
      expect(text?.replace(/[\t\n]/g, ' '), `page ${page}`).toBe(fragments.map((f) => f.text.replace(/\s+/g, ' ').trim()).join(' '));
    }
  });
});

describe('US-12 AC35: the lab prompt says how TAB lines read (the owner\'s words, 2026-12-07)', () => {
  const sentence = "Where a text page holds TABs, each line is one printed row and a TAB separates columns; a column's header may be printed above the first row or on an earlier page.";
  it.each(['full', 'metadata'] as const)('%s: once, its own unnumbered line right after the last rule, the earlier sentence gone', (mode) => {
    const prompt = unifiedSystemPrompt(mode);
    expect(prompt.split(sentence)).toHaveLength(2);
    expect(prompt).not.toContain("Text pages keep the report's layout");
    const lines = prompt.split('\n');
    const at = lines.indexOf(`  ${sentence}`);
    expect(lines[at - 1]).toMatch(mode === 'full' ? /^  12\. / : /^  11\. /);
    expect(lines.slice(at + 1, at + 3)).toEqual(['', expect.stringMatching(/^  ADDITIONAL VALUES/)]);
  });
});
