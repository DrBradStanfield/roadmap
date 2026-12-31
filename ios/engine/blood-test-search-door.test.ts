import { expect, it } from 'vitest';
import table from '../../packages/health-core/src/__fixtures__/blood-test-search-cases.json';
import { engine } from './bundle';
import { OPTIONAL_DOORS } from './contract-optional-doors';

const door = engine.bloodTestSearchJson as (ask: string) => { ok: boolean; value?: string; kind?: string };

it.each(table.cases)('US-83 AC5: $name', ({ typed, offersPsa, tests, add }) => {
  const answered = door(JSON.stringify({ search: typed, held: table.rows, offersPsa }));
  expect(JSON.parse(answered.value as string)).toEqual({ tests, add });
});

it('US-83 AC5: an ask that does not read is refused, and an older app never meets the door', () => {
  for (const bad of ['', '{}', JSON.stringify({ search: 'a', held: [] }), JSON.stringify({ search: 'a', held: [{ id: 'ldl' }], offersPsa: true })]) expect(door(bad), bad).toMatchObject({ ok: false, kind: 'failed' });
  expect(OPTIONAL_DOORS.bloodTestSearchJson.optionalDoor).toBe(true);
});
