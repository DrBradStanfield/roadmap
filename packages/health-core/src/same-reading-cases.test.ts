import { describe, expect, it } from 'vitest';
import { createCoreRow } from './blood-tests';
import { formatValue, type Comparator } from './lab-limits';
import { prepareImport } from './mcp-import-extract';
import { placeReadings } from './review-slots';
import { createEmptyFile } from './roadmap-file';
import { reportedToCanonical } from './units-reported';

const now = '2026-12-17T09:00:00Z';
const day = '2026-12-16';
const metric = 'lpa';
type Reading = { value: number; comparator?: Comparator };
const inputs: { name: string; held: Reading | null; offered: Reading & { unit: string } }[] = [
  { name: 'empty day', held: null, offered: { value: 125, unit: 'nmol/L' } },
  { name: 'same number', held: { value: 125 }, offered: { value: 125, unit: 'nmol/L' } },
  { name: 'different numbers', held: { value: 124 }, offered: { value: 125, unit: 'nmol/L' } },
  { name: 'same display', held: { value: 124.5 }, offered: { value: 125, unit: 'nmol/L' } },
  { name: 'equivalent units', held: { value: 125 }, offered: { value: 50, unit: 'mg/dL' } },
  { name: 'float noise at a rounding boundary', held: { value: 124.49999999999999 }, offered: { value: 124.5, unit: 'nmol/L' } },
  { name: 'different limits', held: { value: 125, comparator: '<' }, offered: { value: 125, unit: 'nmol/L', comparator: '>' } },
  { name: 'same limit', held: { value: 125, comparator: '<' }, offered: { value: 125, unit: 'nmol/L', comparator: '<' } },
];

function generate() {
  return inputs.map(({ name, held, offered }) => {
    const { valueSI } = reportedToCanonical(metric, offered.value, offered.unit)!;
    const [expected] = placeReadings([{
      slot: metric, rank: 0, sent: true, quantity: { valueSI, comparator: offered.comparator },
    }], () => held ? { valueSI: held.value, comparator: held.comparator } : undefined);
    return { name, metric, held, offered, valueSI, expected: expected.place };
  });
}

describe('US-35 AC6: the connector and upload use the same reading', () => {
  it('pins the shared cases', async () => {
    const table = { cases: generate() };
    await expect(`${JSON.stringify(table, null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/same-reading-cases.json');
  });

  it.each(generate())('$name', ({ held, offered, valueSI, expected }) => {
    const file = createEmptyFile({ deviceId: 'test', now });
    if (held) file.labValues.push(createCoreRow({ id: 'held', metric, ...held, recordedAt: day, createdAt: now }));
    const { payload } = prepareImport(file, {
      route: 'dropbox', remaining: [], files: [{
        name: 'lab.pdf', mimeType: 'application/pdf', contentHash: 'sha256-lab', status: 'extracted',
        result: {
          classification: 'lab_report', reportDate: day, values: [], unrecognized: [], document: null,
          additionalValues: [{ name: 'Lp(a)', ...offered, referenceLow: null, referenceHigh: null }],
        },
      }],
    }, { now, maxCorrectionAgeDays: 90, payloadId: 'p1' });
    const [candidate] = payload.candidates;
    expect(candidate).toMatchObject({ kind: 'measurement', metric, value: valueSI });
    if (held?.value === 124.5) {
      expect(formatValue(metric, held.value, 'si')).toBe('125');
      expect(candidate.displayValue).toBe('125');
    }
    expect(candidate.slot).toEqual(expected === 'free' ? { state: 'free' } : {
      existingRowId: 'held', existingValue: held?.value,
      ...(expected === 'saved' ? { state: 'held_equal' } : { state: 'held_different', replaceable: true }),
    });
  });
});
