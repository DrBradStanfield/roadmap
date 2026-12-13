// US-54 AC12 (lead I-5): onboarding confirms Apple Health's stale weight with the row's stored
// kilograms. The phone reads them from the required door historyJson with the weight shown in SI,
// whose cell is the stored value, never by Swift from the record's JSON.
import { describe, expect, it } from 'vitest';
import { applyEditJson, historyJson, newRecordJson } from './entry';

const NOW = '2026-10-21T08:00:00.000Z';
type Row = { id: string; value: string; status: string; current: boolean; number?: number };

function edit(record: string, change: object): string {
  const outcome = JSON.parse(applyEditJson(record, JSON.stringify(change), NOW, 'phone', '{}'));
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.record;
}
const weightRows = (record: string, units: string): Row[] => JSON.parse(historyJson(record, 'weight', NOW, 'phone', units)).rows;

describe('the stored kilograms through historyJson (US-54 AC12, lead I-5)', () => {
  const lb = edit(edit(newRecordJson(NOW, 'phone', 'en-US', 'America/New_York'), { kind: 'units', unitSystem: 'conventional' }),
    { kind: 'add', metric: 'weight', value: 160, day: '2026-10-20' });

  it('answers a weight typed as 160 lb as its kilograms, unrounded, with the weight shown in SI', () => {
    const [row] = weightRows(lb, '{"weight":"si"}');
    expect(row.number).toBeCloseTo(72.5749, 4);
    expect(row.number).toBe((JSON.parse(lb).measurements as Array<{ id: string; value: number }>).find((m) => m.id === row.id)?.value);
    expect(row.number).not.toBe(Number(row.value));
    expect(weightRows(lb, '{}')[0].number).toBeCloseTo(160, 6);
  });

  it('a withdrawn row is not the latest: its correction is', () => {
    const [first] = weightRows(lb, '{"weight":"si"}');
    const corrected = edit(lb, { kind: 'correct', id: first.id, value: 150 });
    const rows = weightRows(corrected, '{"weight":"si"}');
    const latest = rows.find((r) => r.current);
    expect(latest?.id).not.toBe(first.id);
    expect(latest?.number).toBeCloseTo(68.0389, 4);
    expect(rows.find((r) => r.id === first.id)).toMatchObject({ current: false, status: 'entered-in-error' });
  });
});
