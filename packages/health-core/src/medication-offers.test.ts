import { beforeEach, describe, expect, it } from 'vitest';
import { reviewSnapshot, saveMedicationReview } from './medication-review';
import { importHealthRecordMedications, medicationList } from './health-records-medications';
import { medicationOffers } from './medication-offers';
import { ctx, read, sample } from './medication-provider.fixtures';
import { recordMedicineWrite } from './record-medicine-rows';
import { saveRecordMedication } from './record-writes';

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

  it('a stopped unapproved combination never initiates a stop question', () => {
    const combination = 'amlodipine & atorvastatin';
    expect(offers(combination, sample('Lipitor'))).toEqual([]);
    expect(offers(combination)).toEqual([]);
  });
});
