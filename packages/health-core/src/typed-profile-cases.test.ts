/**
 * US-54 AC6 (the iPhone's onboarding) and US-02 AC11 (the web's height boxes): a typed height or weight, read in the units
 * it was typed in and saved in the record's, as one table generated from health-core, never written by hand. Each row's
 * `answer`: a US height's feet and inches (typedFeetInches, as the web's boxes read them), the box's number in its own
 * units (a US height in inches; else parseLocalisedNumber), and that number in `recordUnits` by health-core's factors
 * (toCanonicalValue, fromCanonicalValue: the engine's convertJson). A row named "difference N (...)" is one where the iPhone's box (TypedAnswer:
 * feetInches, value, saved) answers otherwise; its `phone` holds the iPhone's answer, so neither client is picked here.
 * Synthetic values.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift against each changed row
 * (`git diff` the table); (3) set `tableSHA256` (and the row count) in TypedAnswerTableTests.swift to
 * `shasum -a 256` of the new table; (4) run that Swift test class.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseLocalisedNumber } from './parseNumber';
import { typedFeetInches } from './typed-profile';
import { fromCanonicalValue, toCanonicalValue, type UnitSystem } from './units';

/** What a height or weight box holds: the units it was typed in (`us`), the cm or weight text, a US height's two boxes. */
interface TypedProfileEntry { metric: 'height' | 'weight'; us: boolean; text: string; feet: string; inches: string }
interface TypedProfileValue { feetInches: { feet: number; inches: number } | null; value: number | null; saved: number | null }

/** A typed height or weight, read and saved in `recordUnits`. */
function typedProfileValue(entry: TypedProfileEntry, recordUnits: UnitSystem): TypedProfileValue {
  const from: UnitSystem = entry.us ? 'conventional' : 'si';
  const feetInches = entry.metric === 'height' && entry.us ? typedFeetInches(entry.feet, entry.inches) : null;
  const value = entry.metric === 'height' && entry.us ? feetInches && feetInches.feet * 12 + feetInches.inches : parseLocalisedNumber(entry.text) ?? null;
  const saved = value === null ? null : from === recordUnits ? value : fromCanonicalValue(entry.metric, toCanonicalValue(entry.metric, value, from), recordUnits);
  return { feetInches, value, saved };
}

interface Row { name: string; entry: TypedProfileEntry; recordUnits: UnitSystem; phone?: TypedProfileValue }

const weight = (us: boolean, text: string): TypedProfileEntry => ({ metric: 'weight', us, text, feet: '', inches: '' });
const cm = (text: string): TypedProfileEntry => ({ metric: 'height', us: false, text, feet: '', inches: '' });
const feet = (f: string, i: string): TypedProfileEntry => ({ metric: 'height', us: true, text: '', feet: f, inches: i });

const ROWS: Row[] = [
  { name: 'kg on a metric record', entry: weight(false, '70'), recordUnits: 'si' },
  { name: 'kg on a US record', entry: weight(false, '70'), recordUnits: 'conventional' },
  { name: 'lb on a metric record', entry: weight(true, '220'), recordUnits: 'si' },
  { name: 'lb on a US record', entry: weight(true, '220'), recordUnits: 'conventional' },
  { name: 'a decimal comma', entry: weight(false, '70,5'), recordUnits: 'si' },
  { name: 'a decimal point in lb', entry: weight(true, '154.5'), recordUnits: 'si' },
  { name: 'Arabic-Indic digits read as ASCII', entry: weight(false, '٧٠'), recordUnits: 'si' },
  { name: 'an empty weight box reads as nothing', entry: weight(false, ''), recordUnits: 'si' },
  { name: 'a comma before three digits reads as nothing (asked about)', entry: weight(false, '1,000'), recordUnits: 'si' },
  { name: 'text that is no number reads as nothing', entry: weight(false, 'abc'), recordUnits: 'si' },
  { name: 'cm on a metric record', entry: cm('175'), recordUnits: 'si' },
  { name: 'cm on a US record', entry: cm('175'), recordUnits: 'conventional' },
  { name: 'an empty cm box reads as nothing', entry: cm(''), recordUnits: 'si' },
  { name: 'feet and inches on a metric record', entry: feet('5', '11'), recordUnits: 'si' },
  { name: 'feet and inches on a US record', entry: feet('5', '11'), recordUnits: 'conventional' },
  { name: 'empty inches are 0', entry: feet('5', ''), recordUnits: 'si' },
  { name: 'zero inches typed', entry: feet('6', '0'), recordUnits: 'si' },
  { name: 'both boxes empty read as nothing', entry: feet('', ''), recordUnits: 'si' },
  { name: 'feet and inches in Arabic-Indic digits', entry: feet('٥', '١١'), recordUnits: 'si' },
  { name: 'feet and inches in extended Arabic-Indic digits', entry: feet('۵', '۱۱'), recordUnits: 'conventional' },
  { name: 'inches that are no whole number read as nothing', entry: feet('5', '1.5'), recordUnits: 'si' },
  // The iPhone waits for the feet box; the web's boxes read an empty one as 0 feet.
  { name: 'difference 1 (inches typed, feet empty): the web reads 0 feet, the iPhone reads nothing', entry: feet('', '11'), recordUnits: 'si', phone: { feetInches: null, value: null, saved: null } },
];

function generate() {
  return {
    reference: 'packages/health-core/src/typed-profile.ts typedFeetInches, parseNumber.ts parseLocalisedNumber, units.ts toCanonicalValue and fromCanonicalValue: a typed height or weight (the iPhone\'s onboarding TypedAnswer: feetInches, value, saved) in the units it was typed in (`us`) and saved in `recordUnits`. `phone`: on a row named "difference N", the iPhone\'s answer where it differs.',
    cases: ROWS.map(({ phone, ...row }) => ({ ...row, answer: typedProfileValue(row.entry, row.recordUnits), ...(phone !== undefined && { phone }) })),
  };
}

/** JSON with every character past ASCII escaped, so the table diffs and hashes the same everywhere. */
const asciiJson = (value: unknown) =>
  `${JSON.stringify(value, null, 2).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;

describe('the typed height and weight table (US-54 AC6, US-02 AC11)', () => {
  it('equals the committed table', async () => {
    expect(new Set(ROWS.map((r) => r.name)).size, 'each row named once').toBe(ROWS.length);
    await expect(asciiJson(generate())).toMatchFileSnapshot('./__fixtures__/typed-profile-cases.json');
  });

  it('names each client difference, and only those differ', () => {
    const { cases } = generate();
    const differing = cases.filter((c) => 'phone' in c && JSON.stringify(c.phone) !== JSON.stringify(c.answer)).map((c) => c.name);
    expect(differing).toEqual(cases.filter((c) => /^difference \d+ \(/.test(c.name)).map((c) => c.name));
    expect(cases.filter((c) => 'phone' in c).length).toBe(differing.length);
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (TypedAnswerTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/typed-profile-cases.json'))).digest('hex');
    const swift = readFileSync(join(__dirname, '../../../ios/HealthRoadmapTests/TypedAnswerTableTests.swift'), 'utf8');
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check the Swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
