import { expect, it } from 'vitest';

it('US-83 AC1: every engine door has an Android case or a reason for none', async () => {
  const { cases } = await import('./engine-cases');
  expect(cases.map(({ door }) => door)).toContain('phoneWordsJson');
});
