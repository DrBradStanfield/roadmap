// US-79 AC29a: the iPhone's medicine sheet asks health-core what Save does, over the table the web replays too.
import { expect, it } from 'vitest';
import { engine } from './bundle';
import { bridgeId } from './contract-swift';
import { OPTIONAL_DOORS } from './contract-optional-doors';
import { recordMedicineRows } from '../../packages/health-core/src/record-medicine-rows';
import table from '../../packages/health-core/src/__fixtures__/medicine-sheet-save-cases.json';

const door = engine.medicineSheetSaveJson as (ask: string) => { ok: boolean; value?: string; kind?: string };
const rowOf = (key: string) => recordMedicineRows([]).find((r) => r.key === key)!;
/** As Swift's encoder writes it: a nil field is left out. */
const sent = (row: object, held: object) => JSON.stringify({ row, held }, (_, v) => v ?? undefined);

it.each(table.cases)('US-79 AC29a the door: $name', ({ key, record, held, kind, answer }) => {
  const answered = door(sent({ ...rowOf(key), ...record }, held));
  expect(answered.ok).toBe(true);
  expect(JSON.parse(answered.value!)).toEqual({ kind, ...(answer && { answer }) });
});

it('US-79 AC29a the door is optional and leaves the bridge id as it was', () => {
  expect(OPTIONAL_DOORS.medicineSheetSaveJson.optionalDoor).toBe(true);
  expect(bridgeId()).toBe('7f19eeb6cad4bb11');
});

it('US-79 AC29a refuses an ask that does not read', () => {
  const row = rowOf('statin');
  for (const bad of ['', '{}', sent(row, {}), sent({}, { status: 'taking' }), sent(row, { status: 'stopped' }),
    sent(row, { status: 'taking', dose: { kind: 'typed', mg: 5 } }), sent(row, { status: 'taking', typed: '5' })]) {
    expect(door(bad), bad).toMatchObject({ ok: false, kind: 'failed' });
  }
});
