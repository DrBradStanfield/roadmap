/**
 * US-03 AC13 (the web) and AC14 (the iPhone): what a blood pressure's boxes send, for a new reading and for a correction
 * of a saved day, as one table generated from the web's own rule, never written by hand. Each row's `sent` is what the
 * web saves: each half's text read as its box holds it (`readTypedValue`, ASCII digits), and a half `sameAsSaved` with
 * the half it opened on left at its stored value (matrix-save.ts writes nothing for it); null until both read. The
 * iPhone sends that pair and its engine leaves a half sent at its stored value alone. A row named "difference N (...)" is one where the iPhone's sheet (BloodPressureSheet.pair)
 * answers otherwise; its `phone` holds the iPhone's answer, so neither client is picked here. Every typed text is one the
 * blood pressure boxes take (the shared typing rule, `acceptsTyped`).
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift against each changed row
 * (`git diff` the table); (3) set `tableSHA256` (and the row count) in BloodPressureTableTests.swift to
 * `shasum -a 256` of the new table; (4) run that Swift test class.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readTypedValue, sameAsSaved } from './cell-input';
import { asciiDigits } from './parseNumber';
import { acceptsTyped } from './typed-number';

/** The day's saved pair a correction opened on: each half as printed, and as stored (null: a missing half, or an
 *  older iPhone engine that sends no stored value). */
interface OpenedPair { systolic: string | null; diastolic: string | null; systolicValue: number | null; diastolicValue: number | null }

type Sent = { systolic: number; diastolic: number } | null;
interface Row { name: string; systolic: string; diastolic: string; opened: OpenedPair | null; phone?: Sent }

const saved = (systolic: string | null, diastolic: string | null, systolicValue: number | null, diastolicValue: number | null): OpenedPair =>
  ({ systolic, diastolic, systolicValue, diastolicValue });

const ROWS: Row[] = [
  // A new reading: both numbers as typed, or nothing until both read.
  { name: 'new reading: both typed', systolic: '128', diastolic: '82', opened: null },
  { name: 'new reading: the diastolic still empty', systolic: '128', diastolic: '', opened: null },
  { name: 'new reading: the systolic still empty', systolic: '', diastolic: '82', opened: null },
  { name: 'new reading: both empty', systolic: '', diastolic: '', opened: null },
  { name: 'new reading: a leading zero reads as the number', systolic: '120', diastolic: '080', opened: null },
  { name: 'new reading: Arabic-Indic digits read as ASCII', systolic: '١٢٠', diastolic: '٨٠', opened: null },
  { name: 'new reading: extended Arabic-Indic digits read as ASCII', systolic: '۱۲۰', diastolic: '۸۰', opened: null },
  { name: 'new reading: a number out of range is still sent (the record judges it)', systolic: '400', diastolic: '0', opened: null },
  // A correction: a half left as shown is sent as stored; a number typed over it as typed.
  { name: 'correction: both left as shown, whole numbers', systolic: '128', diastolic: '82', opened: saved('128', '82', 128, 82) },
  { name: 'correction: a decimal systolic left as shown is sent as stored', systolic: '128', diastolic: '82', opened: saved('128', '82', 128.4, 82) },
  { name: 'correction: a decimal systolic left, the diastolic changed', systolic: '128', diastolic: '85', opened: saved('128', '82', 128.4, 82) },
  { name: 'correction: a number typed over a decimal systolic is sent as typed', systolic: '129', diastolic: '82', opened: saved('128', '82', 128.4, 82) },
  { name: 'correction: a decimal half printed rounded up, left as shown', systolic: '128', diastolic: '83', opened: saved('128', '83', 127.6, 82.6) },
  { name: 'correction: both decimal halves changed', systolic: '130', diastolic: '84', opened: saved('128', '83', 127.6, 82.6) },
  { name: 'correction: a half emptied sends nothing', systolic: '', diastolic: '82', opened: saved('128', '82', 128.4, 82) },
  { name: 'correction: no stored values (an older engine) sends the printed half', systolic: '128', diastolic: '85', opened: saved('128', '82', null, null) },
  { name: 'correction: a missing half typed in', systolic: '128', diastolic: '80', opened: saved('128', null, 128.4, null) },
  { name: 'correction: a leading zero over a whole half', systolic: '128', diastolic: '080', opened: saved('128', '80', 128, 80) },
  { name: 'correction: Arabic-Indic digits over a whole half', systolic: '128', diastolic: '٨٠', opened: saved('128', '80', 128, 80) },
  // The iPhone keeps a half as stored only while its box holds the printed text itself.
  { name: 'difference 1 (a leading zero over a decimal half): the web keeps it as stored, the iPhone sends the typed number', systolic: '128', diastolic: '080', opened: saved('128', '80', 128, 80.4), phone: { systolic: 128, diastolic: 80 } },
  { name: 'difference 2 (Arabic-Indic digits over a decimal half): the web keeps it as stored, the iPhone sends the typed number', systolic: '128', diastolic: '٨٠', opened: saved('128', '80', 128, 80.4), phone: { systolic: 128, diastolic: 80 } },
];

/** One half as the web saves it: the typed number, or the stored half when the typed one is `sameAsSaved` with it. */
function halfSent(metric: 'systolic_bp' | 'diastolic_bp', text: string, shown: string | null, stored: number | null): number | null {
  const typed = readTypedValue(metric, asciiDigits(text), 'si');
  if (typed === undefined) return null;
  return shown !== null && stored !== null && sameAsSaved(typed, shown, typed, stored) ? stored : typed;
}

function sent({ systolic, diastolic, opened }: Row): Sent {
  const s = halfSent('systolic_bp', systolic, opened?.systolic ?? null, opened?.systolicValue ?? null);
  const d = halfSent('diastolic_bp', diastolic, opened?.diastolic ?? null, opened?.diastolicValue ?? null);
  return s === null || d === null ? null : { systolic: s, diastolic: d };
}

function generate() {
  return {
    reference: 'packages/health-core/src/cell-input.ts readTypedValue and sameAsSaved, as widget-src/src/lib/matrix-save.ts applies them: the numbers a blood pressure\'s boxes send (the iPhone\'s BloodPressureSheet.pair). `opened`: the saved pair a correction opened on, each half as printed and as stored; null for a new reading. `sent`: what the web saves, a half sameAsSaved with the one opened on at its stored value; null while Save waits. `phone`: on a row named "difference N", the iPhone\'s answer where it differs.',
    cases: ROWS.map(({ phone, ...row }) => ({ ...row, sent: sent(row), ...(phone !== undefined && { phone }) })),
  };
}

/** JSON with every character past ASCII escaped, so the table diffs and hashes the same everywhere. */
const asciiJson = (value: unknown) =>
  `${JSON.stringify(value, null, 2).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;

describe('the blood pressure correction table (US-03 AC13, AC14)', () => {
  it('equals the committed table', async () => {
    expect(new Set(ROWS.map((r) => r.name)).size, 'each row named once').toBe(ROWS.length);
    await expect(asciiJson(generate())).toMatchFileSnapshot('./__fixtures__/pressure-correction-cases.json');
  });

  it('types only what the blood pressure boxes take', () => {
    expect(ROWS.flatMap((r) => [r.systolic, r.diastolic]).filter((text) => !acceptsTyped(text, 'pressure'))).toEqual([]);
  });

  it('names each client difference, and only those differ', () => {
    const { cases } = generate();
    const differing = cases.filter((c) => 'phone' in c && JSON.stringify(c.phone) !== JSON.stringify(c.sent)).map((c) => c.name);
    expect(differing).toEqual(cases.filter((c) => /^difference \d+ \(/.test(c.name)).map((c) => c.name));
    expect(cases.filter((c) => 'phone' in c).length).toBe(differing.length);
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (BloodPressureTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/pressure-correction-cases.json'))).digest('hex');
    const swift = readFileSync(join(__dirname, '../../../ios/HealthRoadmapTests/BloodPressureTableTests.swift'), 'utf8');
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check the Swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
