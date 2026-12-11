/**
 * US-03 AC13 (the web) and AC14 (the iPhone): what a blood pressure's boxes save, for a new reading and for a correction
 * of a saved day, as one table generated from the web's own code, never written by hand. Each row's `sent` is what the
 * web saves, run through its real functions: each box's text as the box holds it (`pressureBoxText`, useBpPair.ts); the
 * pair as a commit reads it (`vitalsCellsOf`, whose `bpPairOf` checks each half's range with validateTypedValue, reads it
 * with readTypedValue and refuses a pair the wrong way up; ValuePage.tsx's `parse` composes the same three checks); then
 * the save's routing against the saved rows (`routeTasksToSaves`, matrix-save.ts), which writes nothing for a half
 * `sameAsSaved` with the saved one. A half not written is given at its stored value; null: nothing is saved.
 * A row named "difference N (...)" is one where the iPhone's sheet (BloodPressureSheet.pair) answers otherwise; its
 * `phone` holds the number pair the iPhone's sheet sends, so neither client is picked here. Synthetic values.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift against each changed row
 * (`git diff` the table); (3) set `tableSHA256` (and the row count) in BloodPressureTableTests.swift to
 * `shasum -a 256` of the new table; (4) run that Swift test class.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { acceptsTyped, pressureBoxText } from '@roadmap/health-core/typed-number';
import { cellText } from './blood-test-cell';
import { routeTasksToSaves } from './matrix-save';
import { vitalsCellsOf } from './vitals-cells';

const TABLE = join(__dirname, '../../../packages/health-core/src/__fixtures__/pressure-correction-cases.json');

/** The day's saved pair a correction opened on: each half as printed, and as stored (null: a missing half). */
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
  // A correction: a half left as shown is saved as stored; a number typed over it as typed.
  { name: 'correction: both left as shown, whole numbers', systolic: '128', diastolic: '82', opened: saved('128', '82', 128, 82) },
  { name: 'correction: a decimal systolic left as shown is kept as stored', systolic: '128', diastolic: '82', opened: saved('128', '82', 128.4, 82) },
  { name: 'correction: a decimal systolic left, the diastolic changed', systolic: '128', diastolic: '85', opened: saved('128', '82', 128.4, 82) },
  { name: 'correction: a number typed over a decimal systolic is saved as typed', systolic: '129', diastolic: '82', opened: saved('128', '82', 128.4, 82) },
  { name: 'correction: a decimal half printed rounded up, left as shown', systolic: '128', diastolic: '83', opened: saved('128', '83', 127.6, 82.6) },
  { name: 'correction: both decimal halves changed', systolic: '130', diastolic: '84', opened: saved('128', '83', 127.6, 82.6) },
  { name: 'correction: a half emptied saves nothing', systolic: '', diastolic: '82', opened: saved('128', '82', 128.4, 82) },
  { name: 'correction: a missing half typed in', systolic: '128', diastolic: '80', opened: saved('128', null, 128.4, null) },
  { name: 'correction: a leading zero over a whole half', systolic: '128', diastolic: '080', opened: saved('128', '80', 128, 80) },
  { name: 'correction: Arabic-Indic digits over a whole half', systolic: '128', diastolic: '٨٠', opened: saved('128', '80', 128, 80) },
  // The iPhone keeps a half as stored only while its box holds the printed text itself.
  { name: 'difference 1 (a leading zero over a decimal half): the web keeps it as stored, the iPhone sends the typed number', systolic: '128', diastolic: '080', opened: saved('128', '80', 128, 80.4), phone: { systolic: 128, diastolic: 80 } },
  { name: 'difference 2 (Arabic-Indic digits over a decimal half): the web keeps it as stored, the iPhone sends the typed number', systolic: '128', diastolic: '٨٠', opened: saved('128', '80', 128, 80.4), phone: { systolic: 128, diastolic: 80 } },
  // The web's boxes refuse a half out of range and a pair the wrong way up before saving; the iPhone's sheet sends both
  // numbers and leaves them to the record's write.
  { name: 'difference 3 (both halves out of range): the web saves nothing, the iPhone sends the pair', systolic: '400', diastolic: '0', opened: null, phone: { systolic: 400, diastolic: 0 } },
  { name: 'difference 4 (one half out of range): the web saves nothing, the iPhone sends the pair', systolic: '400', diastolic: '80', opened: null, phone: { systolic: 400, diastolic: 80 } },
  { name: 'difference 5 (a pair the wrong way up): the web saves nothing, the iPhone sends the pair', systolic: '80', diastolic: '120', opened: null, phone: { systolic: 80, diastolic: 120 } },
  { name: 'difference 6 (a correction the wrong way up): the web saves nothing, the iPhone sends the pair', systolic: '80', diastolic: '120', opened: saved('128', '82', 128, 82), phone: { systolic: 80, diastolic: 120 } },
];

const DAY = '2026-10-20';
const halves = [['systolic_bp', 's'], ['diastolic_bp', 'd']] as const;

/** What the web saves for a row, through its real reading and save routing. */
async function webSent({ systolic, diastolic, opened }: Row): Promise<Sent> {
  const cell = vitalsCellsOf({ sys: pressureBoxText('', systolic), dia: pressureBoxText('', diastolic) }, () => 'si').find((c) => c.keys.includes('sys'));
  if (!cell?.values) return null;
  const stored = { systolic_bp: opened?.systolicValue ?? null, diastolic_bp: opened?.diastolicValue ?? null };
  const history: ApiMeasurement[] = halves.flatMap(([metric, id]) => stored[metric] === null ? [] : [{
    id, metricType: metric, value: stored[metric]!, recordedAt: `${DAY}T00:00:00.000Z`, createdAt: `${DAY}T00:00:00.000Z`, status: 'active' as const,
  }]);
  const expected = Object.fromEntries(halves.map(([metric, id]) => [metric, stored[metric] === null ? null : id]));
  const written: Record<string, number> = {};
  const refused = await routeTasksToSaves([{ date: DAY, values: cell.values, expected, unit: 'si' }], history,
    async (_date, metric, value) => { written[metric] = value; return 'ok'; },
    async (id, value) => { written[id === 's' ? 'systolic_bp' : 'diastolic_bp'] = value; return 'ok'; },
    async (_date, s, d) => { Object.assign(written, { systolic_bp: s, diastolic_bp: d }); return 'ok'; });
  if (refused.size) return null;
  const at = (metric: 'systolic_bp' | 'diastolic_bp') => written[metric] ?? stored[metric]!;
  return { systolic: at('systolic_bp'), diastolic: at('diastolic_bp') };
}

async function generate() {
  return {
    reference: 'widget-src/src/lib/pressure-correction-cases.test.ts: what the web saves for a blood pressure\'s boxes (pressureBoxText, vitalsCellsOf, routeTasksToSaves), and the iPhone\'s BloodPressureSheet.pair. `opened`: the saved pair a correction opened on, each half as printed and as stored; null for a new reading. `sent`: the web\'s pair, a half not written at its stored value; null when nothing is saved. `phone`: on a row named "difference N", the iPhone\'s sheet\'s pair where it differs.',
    cases: await Promise.all(ROWS.map(async ({ phone, ...row }) => ({ ...row, sent: await webSent(row), ...(phone !== undefined && { phone }) }))),
  };
}

/** JSON with every character past ASCII escaped, so the table diffs and hashes the same everywhere. */
const asciiJson = (value: unknown) =>
  `${JSON.stringify(value, null, 2).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;

describe('the blood pressure correction table (US-03 AC13, AC14)', () => {
  it('equals the committed table', async () => {
    expect(new Set(ROWS.map((r) => r.name)).size, 'each row named once').toBe(ROWS.length);
    await expect(asciiJson(await generate())).toMatchFileSnapshot(TABLE);
  });

  it('types only what the blood pressure boxes take, and shows each saved half as the web prints it', () => {
    expect(ROWS.flatMap((r) => [r.systolic, r.diastolic]).filter((text) => !acceptsTyped(text, 'pressure'))).toEqual([]);
    const printed = ROWS.flatMap(({ opened }) => opened ? halves.map(([metric]) => {
      const [shown, stored] = metric === 'systolic_bp' ? [opened.systolic, opened.systolicValue] : [opened.diastolic, opened.diastolicValue];
      return stored === null ? shown === null : shown === cellText(metric, stored, 'si');
    }) : []);
    expect(printed.every(Boolean)).toBe(true);
  });

  it('names each client difference, and only those differ', async () => {
    const { cases } = await generate();
    const differing = cases.filter((c) => 'phone' in c && JSON.stringify(c.phone) !== JSON.stringify(c.sent)).map((c) => c.name);
    expect(differing).toEqual(cases.filter((c) => /^difference \d+ \(/.test(c.name)).map((c) => c.name));
    expect(cases.filter((c) => 'phone' in c).length).toBe(differing.length);
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (BloodPressureTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(TABLE)).digest('hex');
    const swift = readFileSync(join(__dirname, '../../../ios/HealthRoadmapTests/BloodPressureTableTests.swift'), 'utf8');
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check the Swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
