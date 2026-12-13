// US-54 AC12 (lead I-5): onboarding confirms Apple Health's stale weight with the row's stored
// kilograms, read by the engine through this optional door, never by Swift from the record's JSON.
import { describe, expect, it } from 'vitest';
import { applyEditJson, measurementValueJson, newRecordJson } from './entry';

const NOW = '2026-10-21T08:00:00.000Z';

function withWeight(): { record: string; rowId: string } {
  let record = newRecordJson(NOW, 'phone', 'en-US', 'America/New_York');
  for (const edit of [{ kind: 'units', unitSystem: 'conventional' }, { kind: 'add', metric: 'weight', value: 160, day: '2026-10-20' }]) {
    const outcome = JSON.parse(applyEditJson(record, JSON.stringify(edit), NOW, 'phone', '{}'));
    if (!outcome.ok) throw new Error(outcome.message);
    record = outcome.record;
  }
  const row = (JSON.parse(record).measurements as Array<{ id: string; metricType: string }>).find((m) => m.metricType === 'weight');
  if (!row) throw new Error('no weight row');
  return { record, rowId: row.id };
}

describe('measurementValueJson door (US-54 AC12, lead I-5)', () => {
  it("answers a weight typed in pounds as its stored kilograms, unrounded, not the screen's 160 lb", () => {
    const { record, rowId } = withWeight();
    const { value } = JSON.parse(measurementValueJson(record, rowId, NOW, 'phone')) as { value: number };
    expect(value).toBeCloseTo(72.5749, 4);
  });

  it('answers {} for a row the record does not hold', () => {
    const { record } = withWeight();
    expect(measurementValueJson(record, 'no-such-row', NOW, 'phone')).toBe('{}');
  });

  it('refuses a call that is not four texts', () => {
    expect(() => (measurementValueJson as unknown as (...a: unknown[]) => string)('{}', 'row')).toThrow('nowIso is not the contract');
  });
});
