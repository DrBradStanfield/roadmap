import { expect, it } from 'vitest';
import { phonePlanRows } from '../src/record-plan-rows';

it('uses caller ids for tile pages and both eGFR links', () => {
  const rows = phonePlanRows({ labTests: [{ series: 'lab', metric: 'egfr' }], egfr: { source: 'lab' } }, [],
    subject => subject.kind === 'core' ? 'page-' + subject.metric : 'test-' + subject.kind);
  expect(rows.tilePages).toHaveProperty('page-waist', ['whtr']);
  expect(rows.tilePages).not.toHaveProperty('waist');
  expect(rows.egfrOpens).toBe('test-lab');
  expect(rows.egfrHides).toBe('test-lab');
});
