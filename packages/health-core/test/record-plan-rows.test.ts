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

// US-77 AC46: a calculated eGFR opens creatinine's page, which shows it; a lab eGFR opens its own history, so no page
// shows it as an extra.
it('names the page that shows the eGFR value when the row opens creatinine', () => {
  const idOf = (subject: { kind: string; metric?: string }) => subject.kind === 'core' ? 'page-' + subject.metric : 'test-' + subject.kind;
  const calculated = phonePlanRows({ labTests: [], egfr: { source: 'calculated' } }, [], idOf);
  expect(calculated.egfrOpens).toBe('page-creatinine');
  expect(calculated.egfrOnPage).toBe('page-creatinine');
  const lab = phonePlanRows({ labTests: [{ series: 'lab', metric: 'egfr' }], egfr: { source: 'lab' } }, [], idOf);
  expect(lab.egfrOnPage).toBeNull();
  // A lab eGFR the record holds no lab row for opens creatinine, which then shows it.
  expect(phonePlanRows({ labTests: [], egfr: { source: 'lab' } }, [], idOf).egfrOnPage).toBe('page-creatinine');
  expect(phonePlanRows({ labTests: [], egfr: null }, [], idOf).egfrOnPage).toBeNull();
});
