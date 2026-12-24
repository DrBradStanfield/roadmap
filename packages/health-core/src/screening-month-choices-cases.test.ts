/**
 * US-06 AC34 (with AC16 and US-07 AC1j): a screening date's choices as one table generated from health-core's
 * `screeningMonthChoices`, never written by hand. The web's select builds on it (widget-src month-options.ts, whose
 * test replays this table with the labels below); the iPhone's month wheel replays every row
 * (MonthPickerSheetTableTests.swift). `all` is the engine's month list the phone is given (screeningMonths), `months`
 * the ones offered from `min` on, `extra` the stored value they do not hold, kept exactly as stored, and `label` the
 * words the web shows for it. Synthetic dates.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift against each changed row
 * (`git diff` the table); (3) set `tableSHA256` (and the row count) in MonthPickerSheetTableTests.swift to
 * `shasum -a 256` of the new table; (4) run that Swift test class.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { screeningMonthChoices, screeningMonths } from './input-form';

const TABLE = join(__dirname, '__fixtures__/screening-month-choices-cases.json');
const TODAY = '2026-11-12';

interface Row { name: string; when: 'past' | 'future'; stored: string; min: string; label: string | null }
const ROWS: Row[] = [
  { name: 'a full day stored for a booked follow-up', when: 'future', stored: '2027-03-15', min: '', label: '15 March 2027' },
  { name: 'a full day stored for a past screening', when: 'past', stored: '2024-03-05', min: '', label: '5 March 2024' },
  { name: 'a month older than the past window', when: 'past', stored: '2003-03', min: '', label: 'March 2003' },
  { name: 'a month before the follow-up window', when: 'future', stored: '2025-01', min: '', label: 'January 2025' },
  { name: 'a month inside the window', when: 'past', stored: '2026-05', min: '', label: null },
  { name: 'a month inside the window but before min', when: 'past', stored: '2025-06', min: '2025-11', label: 'June 2025' },
  { name: 'nothing stored, a past screening', when: 'past', stored: '', min: '', label: null },
  { name: 'nothing stored, a booked follow-up', when: 'future', stored: '', min: '', label: null },
];

function generate() {
  return {
    reference: 'packages/health-core/src/screening-month-choices-cases.test.ts: a screening date\'s choices on `today` (screeningMonthChoices): `all` the months the engine gives the phone (screeningMonths, oldest first), `months` those from `min` on, `extra` the stored value none of them is (null: none), exactly as stored, and `label` the web\'s words for it. The iPhone\'s MonthPickerSheet.choices offers the same, extra first, and starts on the stored value.',
    today: TODAY,
    cases: ROWS.map((row) => {
      const { months, extra } = screeningMonthChoices(row.when, TODAY, row.stored, row.min);
      return { ...row, all: screeningMonths(row.when, TODAY), months, extra: extra ?? null };
    }),
  };
}

/** One line per month list, so a longer window is a short diff. */
const text = () => `${JSON.stringify(generate(), null, 2)}\n`.replace(/\[\s+("\d{4}-\d{2}"[^\]]*)\]/g, (_, months: string) => `[${months.trim().replace(/\s+/g, ' ')}]`);

describe('the screening month choices table (US-06 AC34)', () => {
  it('equals the committed table', async () => {
    expect(new Set(ROWS.map((r) => r.name)).size, 'each row named once').toBe(ROWS.length);
    await expect(text()).toMatchFileSnapshot(TABLE);
  });

  it('keeps a stored value it does not offer, exactly as stored, and labels exactly those', () => {
    for (const c of generate().cases) {
      expect(c.extra, c.name).toBe(c.stored && !c.months.includes(c.stored) ? c.stored : null);
      expect(c.label === null, c.name).toBe(c.extra === null);
      expect(c.months.every((m) => c.all.includes(m) && (!c.min || m >= c.min)), c.name).toBe(true);
    }
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (MonthPickerSheetTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(TABLE)).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/MonthPickerSheetTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check the Swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
