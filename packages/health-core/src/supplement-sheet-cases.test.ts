/**
 * US-06 AC26, AC27 (a supplement's dose box) and AC1a, AC29, AC31, AC36 (a typed supplement's name and the add search):
 * the rules as one table, generated from supplement-sheet.ts, never written by hand. `doses`: what Save does with the dose
 * box's text over the stored dose (supplementDoseSave; `shown`, where a row gives it, the text the box was filled with).
 * `names`: the name a typed search adds (typedSupplementName), where it stands (`state`) and the search's rows in order
 * (`options`: a choice's name, or "+ " and the typed name for the custom row), both from supplementSearchOptions,
 * comparing by supplementNameKey. A row named "difference N (...)" is one where the iPhone's sheet (through the engine's
 * supplementDoseSaveJson and supplementSearchJson) answers otherwise; its `phone` holds the iPhone's answer, so neither
 * client is picked here. Synthetic names and doses.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift against each changed row
 * (`git diff` the table); (3) set `tableSHA256` (and the row counts) in SupplementSheetTableTests.swift to
 * `shasum -a 256` of the new table; (4) run that Swift test class.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { supplementDoseSave, supplementSearchOptions, typedSupplementName, type DoseSave } from './supplement-sheet';

interface DoseRow { name: string; text: string; stored: number | null; shown?: string; phone?: DoseSave }
interface NameRow { name: string; search: string; choices: string[]; taken: string[]; phone?: { typed: string; state: string; options: string[] } }

const DOSES: DoseRow[] = [
  { name: 'an empty box with no dose stored is no dose', text: '', stored: null },
  { name: 'a box emptied over a stored dose is no dose', text: '', stored: 5 },
  { name: 'a box still showing a whole stored dose sends it', text: '5', stored: 5 },
  { name: 'a box still showing a decimal stored dose sends it', text: '2.5', stored: 2.5 },
  { name: 'a stored dose above the limit, left as shown, is sent as stored', text: '100000', stored: 100000 },
  { name: 'a stored dose with three decimals, left as shown, is sent as stored', text: '1.234', stored: 1.234 },
  { name: 'the smallest dose the box shows as JavaScript does, left as shown', text: '0.0001', stored: 0.0001 },
  { name: 'the stored dose typed another way is read', text: '5.0', stored: 5 },
  { name: 'a new dose typed over the stored one', text: '10', stored: 5 },
  { name: 'a dose typed with a decimal comma', text: '3,5', stored: null },
  { name: 'a dose typed with spaces around it', text: ' 5 ', stored: null },
  { name: 'Arabic-Indic digits read as ASCII', text: '٥', stored: null },
  { name: 'the limit is allowed', text: '99999', stored: null },
  { name: 'two decimals are allowed', text: '12.34', stored: null },
  { name: 'a fraction above the limit is refused', text: '99999.99', stored: null },
  { name: 'above the limit is refused', text: '100000', stored: null },
  { name: 'three decimals typed are refused', text: '1.234', stored: null },
  { name: 'zero is refused', text: '0', stored: null },
  { name: 'a negative dose is refused', text: '-5', stored: null },
  { name: 'a comma before three digits is refused (1,000 or 1.000)', text: '1,000', stored: null },
  // US-06 AC35: `shown`, the text the box was filled with, as the iPhone prints the stored dose (its own, in exponent form).
  { name: 'a tiny stored dose, left as the box showed it, is sent as stored', text: '1e-05', stored: 0.00001, shown: '1e-05' },
  { name: 'a huge stored dose, left as the box showed it, is sent as stored', text: '1e+16', stored: 1e16, shown: '1e+16' },
  { name: 'a tiny stored dose shown in exponent form, its plain form typed, is refused', text: '0.00001', stored: 0.00001, shown: '1e-05' },
];

const LIST = ['Fish oil', 'Magnesium', 'Caféine'];
const NAMES: NameRow[] = [
  { name: 'an empty search adds nothing', search: '', choices: LIST, taken: [] },
  { name: 'spaces alone add nothing', search: '   ', choices: LIST, taken: [] },
  { name: 'a new name, trimmed', search: '  Glycine  ', choices: LIST, taken: [] },
  { name: 'tabs and no-break and ideographic spaces are trimmed', search: '\t Zinc　', choices: LIST, taken: [] },
  { name: 'a listed choice in another case is not added', search: 'fish OIL', choices: LIST, taken: [] },
  { name: 'a supplement taken now, in another case, is not added', search: 'TAURINE', choices: LIST, taken: ['Taurine'] },
  { name: 'a supplement not taken now can be added', search: 'Taurine', choices: LIST, taken: [] },
  { name: 'a name longer than 100 characters is cut to 100', search: 'a'.repeat(120), choices: LIST, taken: [] },
  // US-06 AC31: one rule on both clients. Names compare by supplementNameKey (NFD, lower, upper, NFD) and are cut at 100
  // code points.
  { name: 'a name taken with sharp s is not added again as SS', search: 'STRASSE TONIC', choices: LIST, taken: ['Straße Tonic'] },
  { name: 'a capital sharp s matches ss', search: 'STRAẞE TONIC', choices: LIST, taken: ['Strasse Tonic'] },
  { name: 'an accent typed as two characters matches the listed one typed as one', search: 'Cafe\u0301ine', choices: LIST, taken: [] },
  { name: 'an accent typed as one character matches a taken one typed as two', search: 'CRÈME', choices: LIST, taken: ['Cre\u0300me'] },
  { name: 'a ligature fi matches the listed name spelled with f and i', search: '\uFB01sh oil', choices: LIST, taken: [] },
  { name: 'the Kelvin sign matches the letter K', search: '\u212Aelp', choices: LIST, taken: ['Kelp'] },
  { name: 'the micro sign matches the Greek letter mu', search: '\u00B5-Biotic', choices: LIST, taken: ['\u03BC-Biotic'] },
  { name: 'accents are kept: a name without the accent can be added', search: 'Cafeine', choices: LIST, taken: [] },
  { name: 'two emoji at the cap: 100 code points are kept whole', search: `${'a'.repeat(98)}\u{1F44D}\u{1F44D}`, choices: LIST, taken: [] },
  { name: 'an emoji past the cap is left out, never cut in half', search: `${'a'.repeat(99)}\u{1F44D}\u{1F44D}`, choices: LIST, taken: [] },
  { name: 'a letter and its combining accent across the cap are left out together', search: `${'a'.repeat(99)}e\u0301x`, choices: LIST, taken: [] },
  { name: 'a composed accented letter at the cap is kept', search: `${'a'.repeat(99)}\u00e9x`, choices: LIST, taken: [] },
  { name: 'a line break after the name is trimmed', search: 'Taurine\n', choices: LIST, taken: ['Taurine'] },
  { name: 'a byte order mark before the name is trimmed', search: '\uFEFFTaurine', choices: LIST, taken: ['Taurine'] },
  { name: 'a line break alone adds nothing', search: '\n', choices: LIST, taken: [] },
  { name: 'a next-line character (U+0085) is not trimmed, as JavaScript trim() keeps it', search: 'Taurine\u0085', choices: LIST, taken: ['Taurine'] },
  { name: 'an emoji joined from several code points is cut by code point at the cap', search: `${'a'.repeat(99)}\u{1F468}\u200D\u{1F469}`, choices: LIST, taken: [] },
  { name: 'a space at the cap is trimmed after the cut', search: `${'a'.repeat(99)} b`, choices: LIST, taken: [] },
  { name: 'a space at the cap, the name trimmed after the cut taken: no Add', search: `${'a'.repeat(99)} b`, choices: LIST, taken: ['a'.repeat(99)] },
  // US-06 AC36: the matches first, in list order, then the typed name last.
  { name: 'a part of a listed name lists its matches, then the typed name last', search: 'm', choices: LIST, taken: [] },
  { name: 'a part of a listed name already taken lists its matches and no typed name', search: 'oil', choices: LIST, taken: ['Oil'] },
];

function generate() {
  return {
    reference: 'packages/health-core/src/supplement-sheet.ts: `doses` is supplementDoseSave over the stored dose (the iPhone asks it through supplementDoseSaveJson); `names` is typedSupplementName and supplementSearchOptions (the iPhone asks it through supplementSearchJson). `phone`: on a row named "difference N", the iPhone\'s answer where it differs.',
    doses: DOSES.map(({ phone, ...row }) => ({ ...row, save: supplementDoseSave(row.text, row.stored, row.shown), ...(phone !== undefined && { phone }) })),
    names: NAMES.map(({ phone, ...row }) => {
      const { state, options } = supplementSearchOptions(row.search, row.choices.map((name) => ({ name })), row.taken);
      const drawn = options.map((o) => (o.kind === 'choice' ? o.choice.name : `+ ${o.name}`));
      return { ...row, typed: typedSupplementName(row.search), state, options: drawn, ...(phone !== undefined && { phone }) };
    }),
  };
}

/** JSON with every character past ASCII escaped, so the table diffs and hashes the same everywhere. */
const asciiJson = (value: unknown) =>
  `${JSON.stringify(value, null, 2).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;

describe('the supplement sheet table (US-06 AC26, AC27, AC1a, AC29, AC31, AC36)', () => {
  it('equals the committed table', async () => {
    expect(new Set([...DOSES, ...NAMES].map((r) => r.name)).size, 'each row named once').toBe(DOSES.length + NAMES.length);
    await expect(asciiJson(generate())).toMatchFileSnapshot('./__fixtures__/supplement-sheet-cases.json');
  });

  it('names each client difference, and only those differ', () => {
    const { doses, names } = generate();
    const rows = [...doses.map((d) => ({ name: d.name, ours: d.save, phone: d.phone })),
      ...names.map((n) => ({ name: n.name, ours: { typed: n.typed, state: n.state, options: n.options }, phone: n.phone }))];
    const differing = rows.filter((r) => r.phone !== undefined && JSON.stringify(r.phone) !== JSON.stringify(r.ours)).map((r) => r.name);
    expect(differing).toEqual(rows.filter((r) => /^difference \d+ \(/.test(r.name)).map((r) => r.name));
    expect(rows.filter((r) => r.phone !== undefined).length).toBe(differing.length);
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (SupplementSheetTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/supplement-sheet-cases.json'))).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/SupplementSheetTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check the Swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
