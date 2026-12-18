import { expect, it } from 'vitest';
import { newRecord } from '../../../ios/engine/my-data';
import { myData } from '../../../packages/health-core/src/record-rows';
import { readTypedValue, validateTypedValue } from './blood-test-cell';
import { checkTable } from './case-table.test-helpers';

it('US-02 AC24 reads a typed number and gives the settled message in its display unit', async () => {
  const now = '2026-01-01T00:00:00Z';
  const { inputRanges } = myData(newRecord(now, 'd', 'en-NZ', 'Pacific/Auckland'), now);
  function row(name: string, text: string, metric: 'weight' | 'ldl' | 'triglycerides' = 'weight',
    unit: 'si' | 'conventional' = 'si', phone?: { number: number | null; error: string | null }) {
    const { error, range } = validateTypedValue(metric, text, unit);
    const served = inputRanges[metric][unit];
    expect(served).toMatchObject(range);
    const number = readTypedValue(metric, text, unit) ?? null;
    return { name, text, metric, unit, range: served, expected: { number, error }, phone };
  }
  await checkTable('typed-value', 'TypedValue', [
    row('empty', ''),
    row('plain digits', '72'),
    row('difference 1 (Arabic-Indic digits)', '٧٢', 'weight', 'si', { number: 72, error: null }),
    row('difference 2 (exponent)', '7e2', 'weight', 'si', { number: null, error: null }),
    row('difference 3 (two marks)', '7.2.1', 'weight', 'si', { number: null, error: null }),
    row('below', '19'),
    row('inclusive floor', '20'),
    row('ceiling', '300'),
    row('above', '301'),
    row('exclusive floor', '0', 'ldl'),
    row('above exclusive floor', '0.1', 'ldl'),
    row('decimal comma', '72,5'),
    row('neither reading fits', '1,234'),
    row('both readings fit', '1,200', 'triglycerides', 'conventional'),
    row('only decimal fits', '1,234', 'ldl'),
    row('grouped thousands above range', '1,234,567'),
  ]);
});
