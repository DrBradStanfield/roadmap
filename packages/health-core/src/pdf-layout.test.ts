/**
 * US-12 AC35: a text PDF page goes to the model as its printed lines, a TAB between columns, so each
 * row reads test name, value, unit and reference range. Fragments are in PDF user space (y up); each
 * case checks the text a caller gets.
 */
import { describe, expect, it } from 'vitest';
import { dropRepeatedLines, layoutPdfPage, type PdfFragment } from './pdf-layout';
import { unifiedSystemPrompt } from './lab-extraction-contract';

/** A fragment of `text` at (x, y), `size` points high, about half a point of width per point of size per character. */
const run = (text: string, x: number, y: number, size = 10): PdfFragment => ({ text, x, y, width: text.length * size * 0.5, height: size, angle: 0 });
/** The same fragment drawn turned 90° counter-clockwise: it reads upward, lines step right. */
const turned = (text: string, along: number, line: number, size = 10): PdfFragment => ({ ...run(text, line, along, size), angle: 90 });
/** Pages as a caller lays them out: each page, then the repeated lines across pages. */
const layoutPdfPages = (pages: PdfFragment[][]) => dropRepeatedLines(pages.map(layoutPdfPage));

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

const panelRows = [['Sodium', '139'], ['Potassium', '4.1'], ['Urea', '5.6'], ['Creatinine', '82']];
const rightRows = [['Haemoglobin', '141'], ['Platelets', '265'], ['Ferritin', '96'], ['Lymphocytes', '2.1']];

const cases: Array<{ name: string; pages: PdfFragment[][]; text: string[] }> = [
  { name: 'a row-ordered table: one line per row, a TAB between cells', pages: [tableRuns('rows')], text: [TABLE_TEXT] },
  {
    name: 'a table drawn column by column (the report engines that place text by position) reads as rows',
    pages: [tableRuns('columns')],
    text: [TABLE_TEXT],
  },
  {
    name: 'two panels side by side: the left panel, a blank line, then the right panel',
    pages: [[
      ...panelRows.flatMap(([n, v], i) => [run(n, 72, 700 - 15 * i), run(v, 160, 700 - 15 * i)]),
      ...rightRows.flatMap(([n, v], i) => [run(n, 320, 700 - 15 * i), run(v, 420, 700 - 15 * i)]),
    ]],
    text: [[...panelRows.map((r) => r.join('\t')), '', ...rightRows.map((r) => r.join('\t'))].join('\n')],
  },
  {
    name: 'a label column beside its values is not a panel: each label keeps its value',
    pages: [[
      ...[['Patient', 'SAMPLE, Alex'], ['Sex', 'Male'], ['Specimen', 'Serum, fasting'], ['Collected', '2026-09-28']]
        .flatMap(([k, v], i) => [run(k, 72, 700 - 15 * i), run(v, 160, 700 - 15 * i)]),
    ]],
    text: ['Patient\tSAMPLE, Alex\nSex\tMale\nSpecimen\tSerum, fasting\nCollected\t2026-09-28'],
  },
  {
    name: 'a page drawn turned 90° reads as if upright; a run in another direction (margin text) is dropped',
    pages: [[
      turned('Haemoglobin', 72, 100), turned('128', 200, 100), turned('g/L', 260, 100),
      turned('Sodium', 72, 120), turned('139', 200, 120), turned('mmol/L', 260, 120),
      run('vertical margin note', 20, 20),
    ]],
    text: ['Haemoglobin\t128\tg/L\nSodium\t139\tmmol/L'],
  },
  {
    name: 'a smaller, raised run is a superscript: 10^9/L',
    pages: [[run('WBC', 72, 700), run('6.2', 200, 700), run('10', 260, 700), run('9', 270, 703.5, 7), run('/L', 273.5, 700)]],
    text: ['WBC\t6.2\t10^9/L'],
  },
  {
    name: 'runs a little apart are one cell with a space; runs that touch join',
    pages: [[run('Glucose,', 72, 700), run('fasting', 115, 700), run('104', 200, 700), run('mg', 260, 700), run('/dL', 270, 700)]],
    text: ['Glucose, fasting\t104\tmg/dL'],
  },
  {
    name: 'a header and footer repeated word for word on every page are kept on the first page only',
    pages: [1, 2, 3].map((p) => [
      run('Example Pathology', 72, 780), run('Cumulative report', 400, 780),
      run(`Page ${p} of 3`, 72, 760),
      run('Printed 07/12/2026', 72, 40),
    ]),
    text: [
      'Example Pathology\tCumulative report\nPage 1 of 3\nPrinted 07/12/2026',
      'Page 2 of 3',
      'Page 3 of 3',
    ],
  },
  {
    name: 'a result row at the edge of several pages is never dropped, the same or not',
    pages: [130, 139, 139].map((v) => [run('Example Pathology', 72, 780), run('Sodium', 72, 700), run(`${v}`, 200, 700), run('<3.0', 260, 700)]),
    text: ['Example Pathology\nSodium\t130\t<3.0', 'Sodium\t139\t<3.0', 'Sodium\t139\t<3.0'],
  },
  { name: 'an empty page gives no text', pages: [[]], text: [''] },
  { name: 'a page of blank fragments gives no text', pages: [[run('   ', 72, 700), run('', 200, 700)]], text: [''] },
  { name: 'a single run is its own text', pages: [[run('Ferritin 85 ug/L', 72, 700)]], text: ['Ferritin 85 ug/L'] },
  {
    name: 'whitespace inside a fragment is one space; a fragment with no height is dropped',
    pages: [[run('Sodium  ,\n fasting', 72, 700), run('139', 200, 700), { ...run('ghost', 300, 700), height: 0 }]],
    text: ['Sodium , fasting\t139'],
  },
];

describe('US-12 AC35: layoutPdfPages keeps rows and columns', () => {
  it.each(cases)('$name', ({ pages, text }) => {
    expect(layoutPdfPages(pages)).toEqual(text);
  });

  it('a results column is never cut off as a panel, however long the table', () => {
    const rows = Array.from({ length: 12 }, (_, i) => [run(`Analyte number ${i}`, 72, 700 - 15 * i), run(`${i + 1}.5`, 300, 700 - 15 * i), run('mmol/L', 360, 700 - 15 * i)]);
    expect(layoutPdfPages([rows.flat()])[0].split('\n')).toEqual(Array.from({ length: 12 }, (_, i) => `Analyte number ${i}\t${i + 1}.5\tmmol/L`));
  });

  it('a page is laid out on its own: no pages, no text', () => {
    expect(layoutPdfPages([])).toEqual([]);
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
