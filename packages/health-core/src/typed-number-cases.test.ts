/**
 * US-25 AC33: the table the iPhone's number boxes are held to
 * (ios/HealthRoadmapTests/TypedNumberTableTests.swift). Generated from health-core, never
 * written by hand: `fields` is TYPED_NUMBER_FIELDS (the typing guard's widths, which the
 * phone holds as native constants), and each case is what the web's reader answers for a
 * typed text: parseLocalisedNumber under each of `ranges` (null: no range) and, where it
 * reads nothing, commaQuestion. `dose` is whether isTypedSupplementDoseAllowed lets a dose box
 * save the text, and `doseRefused` the sentence it shows when not (US-06 AC27; on the phone the engine's, AC35). The Swift test's `tableSHA256` must equal the committed
 * table's hash, so a table regenerated without checking the phone fails here, in CI, which
 * runs no Swift. `accepts` is acceptsTyped per field, the keystroke rule
 * (TypedNumber.accepts on the phone replays it). Arabic-Indic texts read as their ASCII twins
 * in the shared reader (US-25 AC39). `stillFits` is mayStillFit under each range (null: no
 * range), whether a range error waits while more digits could fix it (US-02 AC9, AC19).
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift
 * port against each changed case (`git diff` the table), fix it or report the disagreement;
 * (3) set `tableSHA256` (and `portedCases` if the list grew) in TypedNumberTableTests.swift
 * to `shasum -a 256` of the new table; (4) run that Swift test class.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commaQuestion, parseLocalisedNumber } from './parseNumber';
import { SUPPLEMENT_DOSE_REFUSED, isTypedSupplementDoseAllowed } from './supplement-dose';
import { acceptsTyped, mayStillFit, TYPED_NUMBER_FIELDS, type TypedNumberField } from './typed-number';

const TEXTS = [
  // Plain decimals, either mark, and signs.
  '3.4', '3,4', '0.1', '007', '5.', '.5', '5,', ',5', '+5', '-5', '+.5', '-.5', '-0', '0', '70', '+3,4', '-3,4',
  '0.30000000000000004', '123456', '99999.999', '123456789012345678901234567890', '9'.repeat(400),
  // Not plain decimals.
  '', ' ', '.', ',', '-', '+', '3.4.5', '3,4,5', '1,234.5', '1.234,5', '1e3', '0x10', 'Infinity', 'NaN', '1_000',
  '12 3', '1 234', '--5', '+-5', '5-', '5+',
  // JavaScript's trim: spaces, tabs, line ends, no-break and other Unicode spaces; and what it leaves.
  ' 3.4 ', '\t42\n', ' 5 ', '﻿7', ' 8　', ' 4 ', '\u000B6\u000C', '\u00859', '᠎1', '​2',
  // US-02 AC7: one comma before exactly three digits reads two ways; two or more groups are thousands.
  '1,234', '1,050', '1,000', '1,500', '2,500', '100,500', '999,999', '-1,234', '+1,234', '+1,000', ' 12,500 ',
  ' 1,234 ', '0,123', '1234,567', '1,2345', '1,2', '1,23,456', '1234,567,890',
  '1,234,567', '12,345,678', '-1,234,567', '+1,234,567',
  // US-06 AC27: a dose's edges, zero, the limit and the decimals.
  '0.00', '0,00', '0.001', '-1', '1.23', '1,23', '1.234', '2.50', '99999', '99999.99', '100000',
  // US-25 AC39: each field's widths and limit as typed.
  '120', '1000', '1234', '5.123', '5,1234', '99999.995', '99999.9951',
  // US-25 AC39: Arabic-Indic and extended digits and the Arabic decimal mark read as ASCII; other scripts' digits do not.
  '\u0661\u0662\u066B\u0665', '\u06F1\u06F2\u066B\u06F5', '\u0661,\u0665', '\u0663.\u0664', ' \u0667 ', '-\u0661\u0662',
  '\u0661,\u0662\u0663\u0664', '\u0661,\u0662\u0663\u0664,\u0665\u0666\u0667', '\u06F8\u06F0', '\uFF15', '\u0967\u0968',
  // US-02 AC9, AC19: a whole number on its way into a range waits; one no digit can bring in does not.
  '1', '3', '4', '19', '300', '19.',
];

const FIELDS = Object.keys(TYPED_NUMBER_FIELDS) as TypedNumberField[];
const RANGES = [null, { min: 0, max: 22.6 }, { min: 0, max: 2000 }, { min: 10, max: 2650 }, { min: 20, max: 300 }, { min: 0.1, max: 30 }, { min: 0, max: 3000 }, { min: 40, max: 200 }];

function generate() {
  const cases = TEXTS.map((text) => ({
    text,
    reads: RANGES.map((range) => parseLocalisedNumber(text, range ?? undefined) ?? null),
    questions: RANGES.map((range) => (parseLocalisedNumber(text, range ?? undefined) === undefined ? commaQuestion(text) : null)),
    dose: isTypedSupplementDoseAllowed(text),
    accepts: Object.fromEntries(FIELDS.map((field) => [field, acceptsTyped(text, field)])),
    stillFits: RANGES.map((range) => (range ? mayStillFit(text, range.min, range.max) : null)),
  }));
  return {
    reference: 'packages/health-core/src/typed-number.ts, parseNumber.ts, supplement-dose.ts',
    fields: TYPED_NUMBER_FIELDS, doseRefused: SUPPLEMENT_DOSE_REFUSED, ranges: RANGES, cases,
  };
}

/** JSON with every character past ASCII escaped, so the table diffs and hashes the same everywhere. */
const asciiJson = (value: unknown) =>
  `${JSON.stringify(value, null, 2).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;

describe('US-25 AC33: the number box table, generated from health-core', () => {
  it('equals the committed table', async () => {
    const table = generate();
    expect(new Set(TEXTS).size, 'each text once').toBe(TEXTS.length);
    await expect(asciiJson(table)).toMatchFileSnapshot('./__fixtures__/typed-number-cases.json');
  });

  it('matches the hash the Swift port was checked against', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/typed-number-cases.json'))).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/TypedNumberTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check the Swift port against each changed case, then update tableSHA256').toBe(hash);
  });

  // CI runs no Swift, so a width changed only in Swift is caught here too: each declaration
  // must be one whole line of plain numbers, or the match fails.
  it('the Swift widths equal TYPED_NUMBER_FIELDS', () => {
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmap/MyData/TypedNumber.swift'));
    const field = (name: string, limit = '') => {
      const m = new RegExp(`^[ \\t]*static let ${name} = TypedNumber\\(whole: (\\d+), decimals: (\\d+)${limit}\\)[ \\t]*$`, 'm').exec(swift);
      expect(m, `TypedNumber.${name} is declared on one line`).not.toBeNull();
      return { whole: Number(m?.[1]), decimals: Number(m?.[2]) };
    };
    expect(field('pressure')).toEqual(TYPED_NUMBER_FIELDS.pressure);
    expect(field('value')).toEqual(TYPED_NUMBER_FIELDS.value);
    const { limit, ...dose } = TYPED_NUMBER_FIELDS.dose;
    expect(field('dose', ', limit: doseMax')).toEqual(dose);
    const doseMax = /^[ \t]*static let doseMax: Double = (\d+(?:\.\d+)?)[ \t]*$/m.exec(swift)?.[1];
    expect(doseMax, 'TypedNumber.doseMax is a plain number').toBeDefined();
    expect(Number(doseMax)).toBe(limit);
  });

  // US-06 AC27, AC35: the phone's dose sheet shows the engine's refusal, health-core's sentence; the Swift replay
  // (SupplementSheetTableTests) checks the engine's words against this one, byte for byte.
  it('the Swift replay checks the engine against SUPPLEMENT_DOSE_REFUSED', () => {
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/SupplementSheetTableTests.swift'));
    const sentence = /^[ \t]*static let doseRefused = "([^"\\]*)"[ \t]*$/m.exec(swift)?.[1];
    expect(sentence, 'SupplementSheetTableTests.doseRefused is one plain string on one line').toBe(SUPPLEMENT_DOSE_REFUSED);
    const app = join(__dirname, '../../../ios/HealthRoadmap');
    const copies = readdirSync(app, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.swift'))
      .filter((path) => readCode(join(app, path)).includes('This dose was not saved'));
    expect(copies, 'the app keeps no copy of the sentence').toEqual([]);
  });
});
