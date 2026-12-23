/**
 * US-03 AC16 (the web) and AC14 (the iPhone): when a blood pressure box being typed in holds back its words, as one
 * table generated from health-core's `pressureStillSaves`, never written by hand. The web's boxes call it
 * (useBpPair.ts); the iPhone's `BloodPressureSheet.stillSaves` replays every row (BloodPressureBoxTableTests.swift).
 * Ranges: systolic 60 to 250 mmHg, diastolic 40 to 150; null: none served. Synthetic values.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift against each changed row
 * (`git diff` the table); (3) set `tableSHA256` (and the row count) in BloodPressureBoxTableTests.swift to
 * `shasum -a 256` of the new table; (4) run that Swift test class.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pressureStillSaves, type PressureRange } from './pressure-box-wait';

const TABLE = join(__dirname, '__fixtures__/pressure-box-cases.json');
const SYSTOLIC: PressureRange = { min: 60, max: 250 };
const DIASTOLIC: PressureRange = { min: 40, max: 150 };

interface Row { name: string; text: string; range: PressureRange | null; other: number | null; top: boolean }
const top = (name: string, text: string, other: number | null, range: PressureRange | null = SYSTOLIC): Row => ({ name, text, range, other, top: true });
const bottom = (name: string, text: string, other: number | null, range: PressureRange | null = DIASTOLIC): Row => ({ name, text, range, other, top: false });

const ROWS: Row[] = [
  // The other box empty: a half waits while more digits could bring it into its range.
  top('top "1", the bottom empty: 100 to 199 fit', '1', null),
  top('top "6", the bottom empty: 60 to 69 fit', '6', null),
  top('top "25", the bottom empty: 250 fits', '25', null),
  top('top "26", the bottom empty: 260 is past 250', '26', null),
  top('top "250", the bottom empty: a fourth digit is past 250', '250', null),
  bottom('bottom "5", the top empty: 50 to 59 fit', '5', null),
  bottom('bottom "4", the top empty: 40 to 49 fit', '4', null),
  top('nothing typed waits for nothing', '', null),
  // The other half read: more digits must give a half that saves beside it.
  top('top "1" over 80: 100 to 199 are above it', '1', 80),
  top('top "12" over 80', '12', 80),
  top('top "13" over 80', '13', 80),
  top('top "9" over 80: 90 to 99 are above it', '9', 80),
  top('top "2" over 150: 200 to 250 are above it', '2', 150),
  top('top "100" over 120: no fourth digit stays in range', '100', 120),
  top('top "1" over 200: 100 to 199 are not above it', '1', 200),
  bottom('bottom "15" under 120: only 150 fits, and it is not below 120', '15', 120),
  bottom('bottom "15" under 200: 150 is below it', '15', 200),
  bottom('bottom "4" under 120: 40 to 49 are below it', '4', 120),
  bottom('bottom "13" under 120: 130 to 139 are not below it', '13', 120),
  bottom('bottom "130" under 120: a longer bottom number only grows', '130', 120),
  // A zero ends the wait, in any spelling.
  top('top "0" over 80', '0', 80),
  top('top "00" over 80', '00', 80),
  top('top "000" over 80', '000', 80),
  bottom('bottom "0" under 120', '0', 120),
  bottom('bottom "000" under 120', '000', 120),
  // A box holds three digits, leading zeros counted (US-03 AC17): the wait walks only the slots left.
  top('top "01" over 80: one slot left, 010 to 019 are not above it', '01', 80),
  top('top "012" over 80: the box is full', '012', 80),
  top('top "001" over 80: the box is full', '001', 80),
  top('top "025" over 80: the box is full', '025', 80),
  bottom('bottom "015" under 200: the box is full, 15 is out of range', '015', 200),
  top('top "01", the bottom empty: 010 to 019 are below 60', '01', null),
  top('no range: top "01" over 8: 010 to 019 are above it', '01', 8, null),
  // Arabic-Indic digits wait as ASCII ones.
  top('top Arabic-Indic "1" over 80', '١', 80),
  top('top Arabic-Indic "12" over 80', '١٢', 80),
  top('top Arabic-Indic "100" over 120', '١٠٠', 120),
  bottom('bottom Arabic-Indic "8" under 120', '٨', 120),
  bottom('bottom extended Arabic-Indic "8" under 120', '۸', 120),
  top('top Arabic-Indic "0" over 80', '٠', 80),
  // No range served: the box's three digits.
  top('no range: top "1" over 80', '1', 80, null),
  top('no range: top "100" over 120', '100', 120, null),
  top('no range: top "99" over 120: 990 to 999 are above it', '99', 120, null),
  bottom('no range: bottom "0" under 120', '0', 120, null),
  bottom('no range: bottom "13" under 120: 130 to 139 are not below it', '13', 120, null),
];

function generate() {
  return {
    reference: 'packages/health-core/src/pressure-box-cases.test.ts: whether a blood pressure box being typed in holds back its words (pressureStillSaves): `text` typed in the box, `range` its input range in mmHg (null: none served), `other` the other half as it reads (null: that box empty), `top` the systolic. The iPhone\'s BloodPressureSheet.stillSaves answers the same.',
    cases: ROWS.map((row) => ({ ...row, stillSaves: pressureStillSaves(row.text, row.range, row.other ?? undefined, row.top) })),
  };
}

/** JSON with every character past ASCII escaped, so the table diffs and hashes the same everywhere. */
const asciiJson = (value: unknown) =>
  `${JSON.stringify(value, null, 2).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;

describe('the blood pressure box wait table (US-03 AC14, AC16)', () => {
  it('equals the committed table', async () => {
    expect(new Set(ROWS.map((r) => r.name)).size, 'each row named once').toBe(ROWS.length);
    await expect(asciiJson(generate())).toMatchFileSnapshot(TABLE);
  });

  it('answers both ways on both halves', () => {
    const answers = generate().cases.map((c) => `${c.top}:${c.stillSaves}`);
    expect(new Set(answers)).toEqual(new Set(['true:true', 'true:false', 'false:true', 'false:false']));
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (BloodPressureBoxTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(TABLE)).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/BloodPressureBoxTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check the Swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
