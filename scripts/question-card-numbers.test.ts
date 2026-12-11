// The iPhone question guides' "What numbers to look at" callouts (Brad 2026-12-11) carry no new wording: each line
// is copied word for word from an approved page in health-core's library, or is a line the card already carried,
// moved up; each group label is the name My health already gives that measure. This holds the Swift copy
// (ios/HealthRoadmap/MyData/QuestionCard.swift, each card's `numbers:`) to the table below, so a line or label
// cannot drift from its source without this failing. A new or changed line is a change here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const LIBRARY = 'packages/health-core/src/library/';
/** A line the card carried before it moved into the callout: its approved words are this table's. */
const CARD = 'card';
/** A line shortened or built from approved text (Brad 2026-12-11): not a verbatim copy, so each number in it is held
 *  to its sources in DERIVED_FROM instead. */
const DERIVED = 'derived';

/** Each derived line's numbers: [source, the text there that carries it, the number]. */
const DERIVED_FROM: Record<string, Array<[source: string, snippet: string, number: string]>> = {
  // The three obesity classes cut to their shared start; the cut-point is the engine's.
  '30 or more: obesity range.': [
    [`${LIBRARY}everyday.ts`, '30 to 34.9: obesity range, class I.', '30'],
    ['packages/health-core/src/bmi-thresholds.ts', 'obese: 30,', '30'],
  ],
  // Mirrors the ApoB line: the guideline's LDL goals by risk and Dr Brad's LDL target, in mg/dL and mmol/L.
  'Guideline LDL goals run from below 100 to below 55 mg/dL, by heart risk. Dr Brad aims for below 55 mg/dL (1.4 mmol/L).': [
    [`${LIBRARY}heart.ts`, 'sets LDL below 100 mg/dL at borderline or intermediate risk', '100'],
    [`${LIBRARY}heart.ts`, 'below 55 mg/dL at very high risk, with ApoB goals', '55'],
    [`${LIBRARY}heart.ts`, "Below 1.4 mmol/L (55 mg/dL): optimal, Dr Brad's target.", '55'],
    ['packages/health-core/src/units.ts', 'ldlMmol: 1.4,', '1.4'],
  ],
};

/** A label is a name, not a sentence: it is held to the code that names the My health row or tile. */
type Label = { text: string; source: string; snippet: string };
type Group = { label?: Label; lines: Array<[line: string, source: string]> };

const CALLOUTS: Record<string, Group[]> = {
  'weight-sugar': [
    {
      label: { text: 'BMI', source: 'ios/engine/record-tiles.ts', snippet: "key: 'bmi', label: 'BMI'" },
      lines: [
        ['18.5 to 24.9: normal.', `${LIBRARY}everyday.ts`],
        ['25 to 29.9: normal when the waist is under half the height; overweight range when it is not, or when no waist is on record.', `${LIBRARY}everyday.ts`],
        ['30 or more: obesity range.', DERIVED],
      ],
    },
    {
      label: { text: 'HbA1c', source: 'packages/health-core/src/mappings.ts', snippet: "hba1c: 'HbA1c'," },
      lines: [
        ['Below 5.7% (38.8 mmol/mol): normal.', `${LIBRARY}metabolic.ts`],
        ['5.7% to 6.4% (38.8 to 47.4 mmol/mol): the prediabetes range.', `${LIBRARY}metabolic.ts`],
        ['6.5% (47.5 mmol/mol) or more: the diabetes range.', `${LIBRARY}metabolic.ts`],
      ],
    },
    {
      lines: [
        ['Weight medicines are licensed at a BMI of 30 or more, or 27 or more with a weight-related condition.', `${LIBRARY}everyday.ts`],
      ],
    },
  ],
  apob: [
    {
      label: { text: 'ApoB', source: 'packages/health-core/src/mappings.ts', snippet: "apob: 'ApoB'," },
      lines: [['Guideline ApoB goals run from below 90 to below 55 mg/dL, by heart risk. Dr Brad aims for below 50 mg/dL (0.5 g/L).', CARD]],
    },
    {
      label: { text: 'LDL cholesterol', source: 'packages/health-core/src/mappings.ts', snippet: "ldl: 'LDL cholesterol'," },
      lines: [['Guideline LDL goals run from below 100 to below 55 mg/dL, by heart risk. Dr Brad aims for below 55 mg/dL (1.4 mmol/L).', DERIVED]],
    },
  ],
  'blood-pressure': [
    {
      lines: [
        ['Targets differ by country: the 2025 US guideline sets below 130/80 for all adults and encourages below 120/80, while NICE in the UK sets a clinic target below 140/90 under age 80.', `${LIBRARY}metabolic.ts`],
        ['Dr Brad aims for below 120/80 under 65, and below 130/80 from 65.', CARD],
      ],
    },
  ],
};

/** Each card's closing note (`numbersNote`), small and last in the box. */
const NOTES: Record<string, [line: string, source: string]> = {
  'weight-sugar': ['A range is not a diagnosis. Your doctor confirms one.', `${LIBRARY}everyday.ts`],
};

type SwiftGroup = { label: string | null; lines: string[] };
const unquote = (body: string) => [...body.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, s]) => s.replace(/\\(.)/g, '$1'));

/** Each card's id and its `numbers:` groups, in order, from the Swift source. */
function swiftCallouts(): Record<string, SwiftGroup[]> {
  const swift = readFileSync(join(ROOT, 'ios/HealthRoadmap/MyData/QuestionCard.swift'), 'utf8');
  const out: Record<string, SwiftGroup[]> = {};
  for (const [, id, body] of swift.matchAll(/id: "([^"]+)",(?:(?!id: ")[\s\S])*?\n {8}numbers: \[([\s\S]*?)\n {8}\],/g)) {
    out[id] = [...body.matchAll(/NumbersGroup\((?:label: "([^"]*)", )?lines: \[([\s\S]*?)\]\)/g)].map(([, label, lines]) => ({ label: label ?? null, lines: unquote(lines) }));
  }
  return out;
}

/** Each card's `numbersNote:`, from the Swift source. */
function swiftNotes(): Record<string, string> {
  const swift = readFileSync(join(ROOT, 'ios/HealthRoadmap/MyData/QuestionCard.swift'), 'utf8');
  return Object.fromEntries([...swift.matchAll(/id: "([^"]+)",(?:(?!id: ")[\s\S])*?\n {8}numbersNote: "((?:[^"\\]|\\.)*)",/g)].map(([, id, note]) => [id, note.replace(/\\(.)/g, '$1')]));
}

/** A TypeScript source's text with its escaped quotes undone, as a reader sees the strings. */
const sourceText = (path: string) => readFileSync(join(ROOT, path), 'utf8').replace(/\\'/g, "'");

describe('question guides: the numbers callouts copy approved lines (Brad 2026-12-11)', () => {
  it('the Swift callouts are exactly the table, card by card, group by group, in order', () => {
    const table = Object.fromEntries(Object.entries(CALLOUTS).map(([id, groups]) => [id, groups.map((g) => ({ label: g.label?.text ?? null, lines: g.lines.map(([line]) => line) }))]));
    expect(swiftCallouts()).toEqual(table);
  });

  it('every library line is word for word in its source page', () => {
    for (const groups of Object.values(CALLOUTS)) {
      for (const [line, source] of groups.flatMap((g) => g.lines)) if (source !== CARD && source !== DERIVED) expect(sourceText(source), `${line} not in ${source}`).toContain(line);
    }
  });

  it('every closing note is in the table, word for word in its source page', () => {
    expect(swiftNotes()).toEqual(Object.fromEntries(Object.entries(NOTES).map(([id, [line]]) => [id, line])));
    for (const [line, source] of Object.values(NOTES)) expect(sourceText(source), `${line} not in ${source}`).toContain(line);
  });

  it('every derived line carries only numbers its sources hold', () => {
    const derived = Object.values(CALLOUTS).flat().flatMap((g) => g.lines).filter(([, source]) => source === DERIVED).map(([line]) => line);
    expect(derived.sort()).toEqual(Object.keys(DERIVED_FROM).sort());
    for (const [line, checks] of Object.entries(DERIVED_FROM)) {
      for (const [source, snippet, number] of checks) {
        expect(sourceText(source), `${snippet} not in ${source}`).toContain(snippet);
        expect(snippet).toContain(number);
        expect(line).toContain(number);
      }
      // No number in the line that its checks do not hold.
      expect([...line.matchAll(/\d+(?:\.\d+)?/g)].map(([n]) => n).filter((n) => !checks.some(([, , held]) => held === n)), line).toEqual([]);
    }
  });

  it('every group label is the name My health gives that measure', () => {
    for (const label of Object.values(CALLOUTS).flat().flatMap((g) => (g.label ? [g.label] : []))) {
      expect(label.snippet).toContain(`'${label.text}'`);
      expect(sourceText(label.source), `${label.snippet} not in ${label.source}`).toContain(label.snippet);
    }
  });

  it('the extraction reads a card with no callout as none (protein)', () => {
    expect(swiftCallouts().protein).toBeUndefined();
    expect(Object.keys(swiftCallouts())).toEqual(['weight-sugar', 'apob', 'blood-pressure']);
  });
});
