import { it } from 'vitest';
import { newRecord } from '../../../ios/engine/my-data';
import { readUnitChoices, SWITCHABLE, systemFor } from '../../../ios/engine/unit-choices';
import { checkTable } from './case-table.test-helpers';

it('US-25 AC63 selects the system for one metric from the saved preferences', async () => {
  const file = newRecord('2026-01-01T00:00:00Z', 'd', 'en-NZ', 'Pacific/Auckland');
  function row(name: string, saved: unknown, metric = 'weight', record: 'si' | 'conventional' = 'si') {
    file.profile.unitSystem = record;
    const expected = systemFor(file, metric, readUnitChoices(JSON.stringify(saved)));
    return { name, saved, metric, record, expected };
  }
  await checkTable('unit-choices', 'UnitChoices', [
    row('missing', null),
    row('empty', {}, 'weight', 'conventional'),
    row('other metric', { waist: 'conventional' }),
    row('weight override', { weight: 'conventional' }),
    row('blood test override', { ldl: 'si' }, 'ldl', 'conventional'),
    row('array', ['si']),
    row('non-string choice', { weight: 1 }),
    row('unknown system', { weight: 'unknown' }),
    row('one choice not a string', { weight: 'conventional', waist: 1 }),
    row('test with no unit choice', { retired: 'conventional' }, 'retired'),
    row('Lp(a) has its own unit control', { lpa: 'si' }, 'lpa', 'conventional'),
  ], { switchable: [...SWITCHABLE] });
});
