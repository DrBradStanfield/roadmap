import { expect, it } from 'vitest';
import { screeningForm } from './input-form';
import { screeningNumberError, screeningsToInputs } from './screening-inputs';

const key = 'lung_pack_years';
const stored = (value: string) => screeningsToInputs([
  { screeningKey: 'lung_smoking_history', value: 'former_smoker' },
  { screeningKey: key, value },
]);

it('US-25 AC8 accepts blank, or pack-years with up to one decimal place in the offered range', async () => {
  const field = screeningForm(60, 'male', stored('25')).flatMap(s => s.groups).flatMap(g => g.fields)
    .find(f => f.kind === 'number' && f.key === key);
  if (field?.kind !== 'number') throw new Error('Expected the pack-years question');
  const { min, max } = field;
  expect([min, max]).toEqual([0, 200]);
  const cases = ['', '0', '025', '200', '-1', '201', '250', '12.5', '2.0', '1e2', ' ', 'abc']
    .map(value => ({ value, error: screeningNumberError(field, value) }));
  expect(cases.filter(c => !c.error).map(c => c.value)).toEqual(['', '0', '025', '200', '12.5', '2.0']);
  expect(['7.5', '7,5', '.5', '7.', '7.50', '7.55', '200.5', '1,234'].filter(value => !screeningNumberError(field, value))).toEqual(['7.5', '7,5', '.5', '7.', '7.50']);
  for (let tenths = 0; tenths <= 2000; tenths++) expect(screeningNumberError(field, String(tenths / 10)), String(tenths / 10)).toBeNull();
  await expect(JSON.stringify({ key, min, max, cases }, null, 2) + '\n')
    .toMatchFileSnapshot('./__fixtures__/screening-number-cases.json');
});

it('US-15 AC90 reads 250 stored pack-years for the plan and chat', () => {
  expect(stored('250').lungPackYears).toBe(250);
});
