// The iPhone question guides' "What numbers to look at" callouts (Brad 2026-12-11) carry no new wording: each line
// is copied word for word from an approved page in health-core's library, or is a line the card already carried,
// moved up. This holds the Swift copy (ios/HealthRoadmap/MyData/QuestionCard.swift, each card's `numbers:`) to that
// table, so a line cannot drift from its source without this failing. A new or changed line is a change here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const LIBRARY = 'packages/health-core/src/library/';
/** A line the card carried before it moved into the callout: its approved words are this table's. */
const CARD = 'card';

const CALLOUTS: Record<string, Array<[line: string, source: string]>> = {
  'weight-sugar': [
    ['BMI, the body mass index, is weight in kilograms divided by height in metres squared.', `${LIBRARY}everyday.ts`],
    ['Below 18.5: underweight range.', `${LIBRARY}everyday.ts`],
    ['18.5 to 24.9: normal.', `${LIBRARY}everyday.ts`],
    ['25 to 29.9: normal when the waist is under half the height; overweight range when it is not, or when no waist is on record.', `${LIBRARY}everyday.ts`],
    ['30 to 34.9: obesity range, class I. 35 to 39.9: class II. 40 or more: class III.', `${LIBRARY}everyday.ts`],
    ['A ratio of 0.5 or more, a waist of half your height or more, means more risk, whatever your sex, age or ethnicity.', `${LIBRARY}everyday.ts`],
    ['HbA1c (glycated haemoglobin) reflects average blood sugar over the past 2 to 3 months.', `${LIBRARY}metabolic.ts`],
    ['Below 5.7% (38.8 mmol/mol): normal.', `${LIBRARY}metabolic.ts`],
    ['5.7% to 6.4% (38.8 to 47.4 mmol/mol): the prediabetes range.', `${LIBRARY}metabolic.ts`],
    ['6.5% (47.5 mmol/mol) or more: the diabetes range.', `${LIBRARY}metabolic.ts`],
    ['Weight medicines are licensed at a BMI of 30 or more, or 27 or more with a weight-related condition.', `${LIBRARY}everyday.ts`],
    ['A range is not a diagnosis. Your doctor confirms one.', `${LIBRARY}everyday.ts`],
  ],
  apob: [
    ['Guideline ApoB goals run from below 90 to below 55 mg/dL, by heart risk. Dr Brad aims for below 50 mg/dL (0.5 g/L).', CARD],
  ],
  'blood-pressure': [
    ['Targets differ by country: the 2025 US guideline sets below 130/80 for all adults and encourages below 120/80, while NICE in the UK sets a clinic target below 140/90 under age 80.', `${LIBRARY}metabolic.ts`],
    ['Dr Brad aims for below 120/80 under 65, and below 130/80 from 65.', CARD],
  ],
};

/** Each card's id and its `numbers:` strings, in order, from the Swift source. */
function swiftCallouts(): Record<string, string[]> {
  const swift = readFileSync(join(ROOT, 'ios/HealthRoadmap/MyData/QuestionCard.swift'), 'utf8');
  const out: Record<string, string[]> = {};
  for (const [, id, body] of swift.matchAll(/id: "([^"]+)",(?:(?!id: ")[\s\S])*?\n {8}numbers: \[([\s\S]*?)\n {8}\],/g)) {
    out[id] = [...body.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, s]) => s.replace(/\\(.)/g, '$1'));
  }
  return out;
}

/** A TypeScript source's text with its escaped quotes undone, as a reader sees the strings. */
const sourceText = (path: string) => readFileSync(join(ROOT, path), 'utf8').replace(/\\'/g, "'");

describe('question guides: the numbers callouts copy approved lines (Brad 2026-12-11)', () => {
  it('the Swift callouts are exactly the table, card by card, in order', () => {
    expect(swiftCallouts()).toEqual(Object.fromEntries(Object.entries(CALLOUTS).map(([id, rows]) => [id, rows.map(([line]) => line)])));
  });

  it('every library line is word for word in its source page', () => {
    for (const rows of Object.values(CALLOUTS)) {
      for (const [line, source] of rows) if (source !== CARD) expect(sourceText(source), `${line} not in ${source}`).toContain(line);
    }
  });

  it('the extraction reads a card with no callout as none (protein)', () => {
    expect(swiftCallouts().protein).toBeUndefined();
    expect(Object.keys(swiftCallouts())).toEqual(['weight-sugar', 'apob', 'blood-pressure']);
  });
});
