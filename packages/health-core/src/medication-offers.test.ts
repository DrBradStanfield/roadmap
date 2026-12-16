import { expect, it } from 'vitest';
import { medicationList } from './health-records-medications';
import { medicationOffers } from './medication-offers';
import { ctx, read, sample } from './medication-provider.fixtures';
import { recordMedicineWrite } from './record-medicine-rows';
import { saveRecordMedication } from './record-writes';

// In Los Angeles the UTC date has already advanced by dinner time.
process.env.TZ = 'America/Los_Angeles';
const evening = '2026-12-15T03:00:00Z';
const midnight = '2026-12-15T08:00:00Z';

it('US-78 AC7 starts and ends on local calendar days', () => {
  const list = (validityPeriod: object, now: string) =>
    medicationList(read(sample('Lipitor', { dispenseRequest: { validityPeriod } })), now);
  expect(list({ start: '2026-12-15' }, evening).past.flat()).toHaveLength(1);
  expect(list({ start: '2026-12-15' }, midnight).current.flat()).toHaveLength(1);
  expect(list({ end: '2026-12-14' }, evening).current.flat()).toHaveLength(1);
  expect(list({ end: '2026-12-14' }, midnight).past.flat()).toHaveLength(1);
});

it('US-78 AC13 asks from the stop day for answers through that local day', () => {
  const write = recordMedicineWrite({ key: 'statin', status: 'taking', drug: 'atorvastatin', dose: null })!;
  const stops = (dateEnded: string, answered: string, now: string) => {
    const file = read(sample('Lipitor', { status: 'stopped', dateEnded }, 'MedicationOrder', '1.0.2'));
    return medicationOffers(saveRecordMedication(file, write, answered).file, { ...ctx, now }).map(o => o.kind);
  };
  expect(stops('2026-12-15', ctx.now, evening)).toEqual([]);
  expect(stops('2026-12-15', evening, midnight)).toEqual(['stop']);
  expect(stops('2026-12-14', evening, midnight)).toEqual(['stop']);
  expect(stops('2026-12-14', midnight, midnight)).toEqual([]);
});
