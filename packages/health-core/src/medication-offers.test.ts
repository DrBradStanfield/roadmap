import { beforeEach, describe, expect, it } from 'vitest';
import { reviewSnapshot, saveMedicationReview } from './medication-review';
import { importHealthRecordMedications, medicationList } from './health-records-medications';
import { medicationOffers } from './medication-offers';
import { ctx, read, sample } from './medication-provider.fixtures';
import { recordMedicineWrite } from './record-medicine-rows';
import { saveRecordMedication } from './record-writes';
import { upsertMedication } from './state-edits';

describe.each([
  ['America/Los_Angeles', '2026-12-15T08:00:00Z'],
  ['Pacific/Auckland', '2026-12-14T11:00:00Z'],
])('%s', (zone, midnight) => {
  beforeEach(() => {
    const previous = process.env.TZ;
    process.env.TZ = zone;
    return () => {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    };
  });
  const evening = new Date(Date.parse(midnight) - 3600000).toISOString();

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

  const day = '2026-12-15';
  const later = { ...ctx, now: '2026-12-17T00:00:00Z' };
  const order = (id: string, dateWritten: string, dateEnded?: string) =>
    sample('Lipitor', { id, dateWritten, meta: { versionId: dateEnded ? '2' : '1' },
      ...(dateEnded && { status: 'stopped', dateEnded }) }, 'MedicationOrder', '1.0.2');
  function afterDismissal(first: string, ...batch: unknown[]) {
    const file = read(order('first', first));
    const saved = saveMedicationReview(file, { ...reviewSnapshot(file, later), choices: [{ kind: 'dismiss' }] }, later);
    return medicationOffers(importHealthRecordMedications(saved.file, batch, later).file, later);
  }

  it('US-78 AC14 keeps a dismissal when a sibling is authored on the stop day', () => {
    expect(afterDismissal('2026-12-01', order('first', '2026-12-01', day), sample('Lipitor', { authoredOn: day }))).toEqual([]);
  });

  it.each(['2026-12-01', day])('US-78 AC14 a stop tied with either order is not intervening (first %s)', first => {
    const renewal = first === day ? '2026-12-16' : day;
    expect(afterDismissal(first, order('other', '2026-11-01', day), order('renewal', renewal))).toEqual([]);
  });
});

describe('US-78 AC13', () => {
  const stopped = (name: string) => sample(name, {
    id: 'old', status: 'stopped', dateEnded: '2026-12-12',
  }, 'MedicationOrder', '1.0.2');
  function offers(name: string, ...siblings: unknown[]) {
    const write = recordMedicineWrite({ key: 'statin', status: 'taking', drug: 'atorvastatin', dose: null })!;
    const file = saveRecordMedication(read(stopped(name), ...siblings), write, '2026-12-10T00:00:00Z').file;
    return medicationOffers(file, ctx);
  }

  it.each([' & ', '-', '\u2011', ' and ', '/', ' + '])('active amlodipine%satorvastatin blocks a stop and gives no taking offer (AC22)', separator => {
    const active = sample(`amlodipine${separator}atorvastatin 20 mg`);
    expect(medicationOffers(read(active), ctx)).toEqual([]);
    expect(offers('Lipitor', active)).toEqual([]);
  });

  it('asks about stopped Lipitor only without an active sibling', () => {
    expect(offers('Lipitor').map(o => o.kind)).toEqual(['stop']);
    expect(offers('Lipitor', sample('atorvastatin'))).toEqual([]);
  });

  it('withholds the Lipitor stop while a combination has conflicting statuses', () => {
    const combo = 'amlodipine & atorvastatin';
    const siblings = [sample(combo), sample(combo, { status: 'stopped' })];
    expect(medicationList(read(...siblings), ctx.now).past.flat().map(l => l.unclear)).toEqual([true, true]);
    expect(offers('Lipitor', ...siblings)).toEqual([]);
    expect(offers('Lipitor').map(o => o.kind)).toEqual(['stop']);
  });

  const oral = 'Rybelsus 7 mg tablet';
  const injection = 'Ozempic 1 mg pen';
  function semaglutidePlan(name: string, sibling: unknown) {
    const drug = name === oral ? 'semaglutide_oral' : 'semaglutide_injection';
    const write = recordMedicineWrite({ key: 'glp1', status: 'taking', drug, dose: null })!;
    return saveRecordMedication(read(stopped(name), sibling), write, '2026-12-10T00:00:00Z').file;
  }

  it.each([
    [oral, injection], [injection, oral], [oral, 'semaglutide'], [oral, 'semaglutide & atorvastatin'],
  ])('asks about stopped %s with an active %s statement', (name, active) => {
    const file = semaglutidePlan(name, sample(active, {}, 'MedicationStatement'));
    expect(medicationOffers(file, ctx).map(o => o.kind)).toEqual(['stop']);
  });

  it('asks about stopped Rybelsus after dismissing the Ozempic taking offer', () => {
    const file = semaglutidePlan(oral, sample(injection));
    expect(medicationOffers(file, ctx).map(o => o.kind)).toEqual(['taking']);
    const saved = saveMedicationReview(file, { ...reviewSnapshot(file, ctx), choices: [{ kind: 'dismiss' }] }, ctx);
    expect(medicationOffers(saved.file, ctx).map(o => o.kind)).toEqual(['stop']);
  });

  it('withholds the Rybelsus stop with a second active Rybelsus statement', () => {
    expect(medicationOffers(semaglutidePlan(oral, sample(oral, {}, 'MedicationStatement')), ctx)).toEqual([]);
  });

  it('a stopped unapproved combination never initiates a stop question', () => {
    const combination = 'amlodipine & atorvastatin';
    expect(offers(combination, sample('Lipitor'))).toEqual([]);
    expect(offers(combination)).toEqual([]);
  });
});

// US-67 AC9: the taking offer is skipped only when no dose is saved; a saved microgram dose that reads as none
// still gets the record's dose offered, since accepting it is how the person sets the dose.
describe('US-67 AC9: a Health Records taking offer over a saved dose', () => {
  const saved = (doseValue: number | null, doseUnit: string | null) => upsertMedication(read(sample('Lipitor 20 mg')),
    { medicationKey: 'statin', drugName: 'atorvastatin', doseValue, doseUnit }, ctx.now).file;
  it('a saved atorvastatin 20 mcg row with an active 20 mg order gives the taking offer', () => {
    expect(medicationOffers(saved(20, 'mcg'), ctx)).toMatchObject([{ kind: 'taking', key: 'statin', dose: 20 }]);
  });
  it('a saved row with no dose gives none', () => {
    expect(medicationOffers(saved(null, null), ctx)).toEqual([]);
  });
  it('a saved 20 mg row matching the record gives none', () => {
    expect(medicationOffers(saved(20, 'mg'), ctx)).toEqual([]);
  });
  it('a plausible microgram row (atorvastatin 20000 mcg, read as 20 mg) still gets the offer: its saved unit is not mg', () => {
    expect(medicationOffers(saved(20000, 'mcg'), ctx)).toMatchObject([{ kind: 'taking', key: 'statin', dose: 20 }]);
  });
});
