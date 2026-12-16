import table from './__fixtures__/medication-review-cases.json';
import { expect, it } from 'vitest';
import { importHealthRecordMedications, medicationList } from './health-records-medications';
import { mergeFiles } from './merge';
import { medicationOffers } from './medication-offers';
import { ctx, now, read, sample, version } from './medication-provider.fixtures';
import { reviewSnapshot, saveMedicationReview, transition, type Choice, type Event, type Review } from './medication-review';
import { recordMedicineWrite } from './record-medicine-rows';
import { saveRecordMedication } from './record-writes';
import type { RoadmapFile } from './roadmap-file';
import { upsertMedication } from './state-edits';

const offers = (file: RoadmapFile) => medicationOffers(file, ctx);
const update = (file: RoadmapFile, ...batch: unknown[]) => importHealthRecordMedications(file, batch, ctx).file;
const save = (file: RoadmapFile, ...choices: Choice[]) => saveMedicationReview(file, { ...reviewSnapshot(file, ctx), choices }, ctx);
const dismiss = { kind: 'dismiss' } as const;
const taking = (drug: string, dose: number | null = null): Choice => ({ kind: 'taking', dose, drug });
const earlier = '2026-12-01T00:00:00Z';
const later = '2026-12-02T00:00:00Z';
const typed = (file: RoadmapFile, dose: number | null = null, key = 'statin', drug = 'atorvastatin') =>
  saveRecordMedication(file, recordMedicineWrite({ key, status: 'taking', drug, dose })!, earlier).file;
const escalation = (file: RoadmapFile, key: string) => upsertMedication(file, {
  medicationKey: key + '_escalation', drugName: 'not_tolerated', doseUnit: null, doseValue: null,
}, earlier).file;

const cases: [string, string, string, number | null][] = [
  ['statin', 'Lipitor', 'atorvastatin', 20], ['glp1', 'Ozempic', 'semaglutide_injection', 1],
  ['ezetimibe', 'Zetia', 'ezetimibe', 10], ['bempedoic_acid', 'Nexlizet', 'bempedoic_acid_ezetimibe', 180],
  ['pcsk9i', 'Repatha', 'yes', null], ['sglt2i', 'Jardiance', 'empagliflozin', 10],
];
it.each(cases)('writes the same answer, resets and history as the typed path for class %#', (key, name, drug, dose) => {
  const base = read(sample(name));
  const file = ['statin', 'glp1'].includes(key) ? escalation(base, key) : base;
  const manual = saveRecordMedication(file, recordMedicineWrite({ key, status: 'taking', drug, dose })!, now).file;
  const result = save(file, taking(drug, dose));
  expect(result.ok).toBe(true);
  const withoutGeneratedIds = (f: RoadmapFile) => ({
    answers: f.medications.map(({ id, ...rest }) => rest),
    history: f.medicationHistory.map(({ id, ...rest }) => rest),
  });
  expect(withoutGeneratedIds(result.file)).toEqual(withoutGeneratedIds(manual));
  expect(result.file.medicationDecisions[0]).toMatchObject({ medicationKey: key, action: 'confirmed' });
  expect(offers(result.file)).toEqual([]);
});
it('skips matching typed answers including unknown doses and class-only answers across sources', () => {
  const a = read(sample('Lipitor 20 mg'));
  expect(offers(typed(a, 20))).toEqual([]);
  expect(offers(typed(a))).toEqual([]);
  expect(offers(typed(read(sample()), 20))).toEqual([]);
  expect(offers(typed(a, 40))).toHaveLength(1);
  expect(offers(typed(read(sample('Leqvio')), null, 'pcsk9i', 'yes'))).toEqual([]);
});
it('decides each combination target independently and leaves untouched targets pending after sync', () => {
  const file = read(sample('Vytorin'));
  const result = save(file, taking('ezetimibe'), { kind: 'untouched' }).file;
  expect(result.medicationDecisions).toHaveLength(1);
  const merged = mergeFiles(file, result, { now, deviceId: 'other' });
  expect(offers(merged).map((o) => o.key)).toEqual(['statin']);
  expect(save(merged, dismiss).file.medicationDecisions.map((d) => d.action)).toContain('dismissed');
});
it('groups duplicate evidence and remembers dismissed or removed versions across refill ids', () => {
  for (const choice of [dismiss, { kind: 'remove' } as const]) {
    const a = read(version('1'), sample('Lipitor', { id: 'different' }));
    expect(offers(a)).toHaveLength(1);
    const result = save(a, choice).file;
    expect(result.medicationDecisions).toHaveLength(2);
    expect(result.medications).toBe(a.medications);
    const refill = sample('atorvastatin', { id: 'refill', authoredOn: later }, 'MedicationRequest', '4.0.1', 'other');
    const merged = mergeFiles(result, read(refill), { now, deviceId: 'other' });
    expect(offers(merged)).toEqual([]);
    expect(offers(update(result, version('2', { dosageInstruction: [{ text: 'One daily' }] })))).toEqual([]);
  }
});
it('reopens drug, form, known or blank dose changes and reversals after a stop', () => {
  for (const [before, after] of [['Lipitor', 'Crestor'], ['Lipitor', 'Lipitor 20 mg'], ['Lipitor 20 mg', 'Lipitor'],
    ['Lipitor 20 mg', 'Lipitor 40 mg'], ['Ozempic', 'Rybelsus']]) {
    const decided = save(read(version('1', {}, before)), dismiss).file;
    expect(offers(update(decided, version('2', {}, after)))).toHaveLength(1);
    expect(offers(update(decided, version('2', {}, after), version('3', {}, before)))).toHaveLength(1);
  }
  const decided = save(read(version('1')), dismiss).file;
  expect(offers(update(decided, version('2', { status: 'stopped' }), version('3')))).toHaveLength(1);
});
it('requires an explicit later stop, ignoring expiry, silence, completed supplies and active siblings', () => {
  const stop = (dateEnded?: string) => sample('Lipitor', { dateEnded, status: 'stopped' }, 'MedicationOrder', '1.0.2');
  for (const date of [undefined, '2026-11-01', earlier, '2027-01-01', 'invalid']) expect(offers(typed(read(stop(date))))).toEqual([]);
  const r4Stop = sample('Lipitor', { status: 'stopped', dateEnded: later, meta: { lastUpdated: later } });
  expect(offers(typed(read(r4Stop)))).toEqual([]);
  const expired = sample('Lipitor', { dispenseRequest: { validityPeriod: { end: earlier } } });
  expect(medicationList(read(expired), now).current).toEqual([]);
  for (const file of [read(), read(expired), read(sample('Lipitor', { status: 'completed', whenHandedOver: later }, 'MedicationDispense')),
    read(stop(later), sample('atorvastatin', {}, 'MedicationStatement', '4.0.1', 'other'))]) expect(offers(typed(file))).toEqual([]);
  const file = typed(read(stop(later)));
  expect(offers(file)[0].kind).toBe('stop');
  const keep = save(file, { kind: 'keep' }).file;
  expect(keep.medications).toBe(file.medications);
  expect(keep.medicationDecisions[0].action).toBe('kept');
  expect(offers(keep)).toEqual([]);
  const stopped = save(file, { kind: 'stop' }).file;
  expect(stopped.medications[0].drugName).toBe('none');
  expect(stopped.medicationDecisions[0].action).toBe('stopped');
});
it('uses only the same identity for sparse withdrawal context and blocks class stops across drug names', () => {
  const prior = sample('Repatha', { meta: { lastUpdated: earlier } });
  const withdrawal = sample('', { meta: { lastUpdated: later }, status: 'entered-in-error' });
  const pc = (...batch: unknown[]) => typed(read(...batch), null, 'pcsk9i', 'yes');
  expect(offers(pc(withdrawal))).toEqual([]);
  expect(offers(pc(prior, withdrawal))[0].kind).toBe('stop');
  expect(offers(pc(prior, withdrawal, sample('Leqvio', { id: 'other' })))).toEqual([]);
  const listed = read(sample('metformin', { status: 'entered-in-error', meta: { lastUpdated: later } }));
  const existing = upsertMedication(listed, { medicationKey: 'metformin', drugName: 'ir_500', doseValue: 500, doseUnit: 'mg' }, earlier);
  expect(offers(existing.file)).toEqual([]);
});
it('validates every answer, live version, affected reset, session and epoch before writing anything', () => {
  const file = read(version('1'), sample('Zetia', { id: 'second' }));
  const draft = { ...reviewSnapshot(file, ctx), choices: [taking('atorvastatin'), taking('ezetimibe')] };
  expect(saveMedicationReview(file, draft, ctx).ok).toBe(true);
  for (const live of [typed(file), escalation(file, 'statin'), update(file, version('2')), save(file, dismiss, dismiss).file,
    { ...file, meta: { ...file.meta, eraseEpoch: 2 } }]) {
    const result = saveMedicationReview(live, draft, ctx);
    expect(result).toMatchObject({ ok: false, reason: 'stale' });
    expect(result.file).toBe(live);
  }
  expect(saveMedicationReview(file, draft, { ...ctx, recordId: 'changed' }).ok).toBe(false);
  for (const choice of [taking('ezetimibe', 9), taking('yes'), { kind: 'taking', drug: 'ezetimibe', dose: 'unconfirmed' } as const]) {
    expect(save(file, taking('atorvastatin'), choice).file).toBe(file);
  }
  const competing = read(sample(), sample('Crestor', { id: 'other' }));
  expect(save(competing, taking('rosuvastatin'), taking('atorvastatin')))
    .toMatchObject({ ok: false, reason: 'invalid', problem: { code: 'duplicate', index: 1 } });
});
it('requires explicit form choice and allows either answer or Back', () => {
  const file = read(sample('semaglutide'));
  expect(save(file, { kind: 'chooseForm' })).toMatchObject({ ok: false, problem: { code: 'form', index: 0 } });
  for (const drug of ['semaglutide_injection', 'semaglutide_oral']) expect(save(file, taking(drug)).file.medications[0].drugName).toBe(drug);
  const snapshot = reviewSnapshot(file, ctx);
  const pending = { kind: 'pending', snapshot } as const;
  const open = transition(pending, { kind: 'open' });
  expect(open).toMatchObject({ draft: { choices: [{ kind: 'untouched' }] } });
  expect(transition(transition(open, { kind: 'edit', index: 0, choice: { kind: 'chooseForm' } }), { kind: 'back' })).toEqual(pending);
});

const snapshot = reviewSnapshot(read(sample()), ctx);
const draft = { ...snapshot, choices: [dismiss] };
const requestId = 'claim';
const states: Record<string, Review> = {
  empty: { kind: 'empty' }, pending: { kind: 'pending', snapshot }, reviewing: { kind: 'reviewing', draft },
  saving: { kind: 'saving', draft, requestId }, failed: { kind: 'failed', reason: 'save', draft },
  stale: { kind: 'failed', reason: 'stale', draft }, saved: { kind: 'saved', remaining: snapshot },
  untouched: { kind: 'reviewing', draft: { ...snapshot, choices: [{ kind: 'untouched' }] } },
  correction: { kind: 'reviewing', draft, problem: 'invalid', detail: { code: 'empty' } },
  reloading: { kind: 'reloading', draft, requestId },
};
const events: Record<string, Event> = {
  refresh: { kind: 'refresh', snapshot }, open: { kind: 'open' },
  edit: { kind: 'edit', index: 0, choice: taking('atorvastatin') }, back: { kind: 'back' },
  save: { kind: 'save', requestId }, failure: { kind: 'failure', requestId, reason: 'save' },
  stale: { kind: 'failure', requestId, reason: 'stale' }, success: { kind: 'success', requestId, remaining: snapshot },
  invalid: { kind: 'invalid', requestId, detail: { code: 'empty' } },
  lateSuccess: { kind: 'success', requestId: 'late', remaining: snapshot },
  lateFailure: { kind: 'failure', requestId: 'late', reason: 'save' },
  lateInvalid: { kind: 'invalid', requestId: 'late', detail: { code: 'empty' } },
  finish: { kind: 'finish' }, erase: { kind: 'erase' },
  reload: { kind: 'reload', requestId }, reloaded: { kind: 'reloaded', requestId, snapshot },
  reloadFailed: { kind: 'reloadFailed', requestId },
  lateReload: { kind: 'reloaded', requestId: 'late', snapshot },
  lateReloadFailure: { kind: 'reloadFailed', requestId: 'late' },
};
it('shares every state and event with the phone', () => {
  expect(table.states).toEqual(Object.keys(states));
  expect(Object.keys(table.events)).toEqual(Object.keys(events));
});
it.each(Object.entries(table.events))('handles %s from every state', (name, row) => {
  const cells = row.trim().split(/\s+/);
  expect(cells).toHaveLength(table.states.length);
  table.states.forEach((key, i) => {
    const state = states[key];
    const result = transition(state, events[name]);
    const expected = cells[i];
    if (expected === '-') expect(result).toBe(state);
    else if (expected === 'edited') expect(result).toEqual({ kind: 'reviewing', draft: { ...draft, choices: [taking('atorvastatin')] } });
    else if (expected === 'saving') expect(result).toEqual({ kind: 'saving', requestId, draft: 'draft' in state && state.draft });
    else expect(result).toEqual(states[expected]);
  });
});
it('finishes empty when the last choice is saved', () => {
  expect(transition({ kind: 'saved', remaining: { ...snapshot, offers: [] } }, { kind: 'finish' })).toEqual({ kind: 'empty' });
});

it('rechecks newly competing choices before accepting an earlier draft', () => {
  const file = read(sample());
  const draft = { ...reviewSnapshot(file, ctx), choices: [taking('atorvastatin')] };
  const conflict = update(file, sample('Crestor', { id: 'other' }));
  expect(saveMedicationReview(conflict, draft, ctx)).toMatchObject({ ok: false, reason: 'stale' });
});
it('reopens a renewed order after an intervening dated stop across identities', () => {
  const order = (id: string, authoredOn: string) => sample('Lipitor', { id, authoredOn });
  const first = save(read(order('first', earlier)), dismiss).file;
  const stop = sample('Lipitor', { id: 'stop', status: 'stopped', dateEnded: later }, 'MedicationOrder', '1.0.2');
  const next = order('next', '2026-12-03T00:00:00Z');
  expect(offers(update(first, next))).toHaveLength(0);
  expect(offers(update(first, next, stop))).toHaveLength(1);
});

it('distinguishes a change of ingredient after dismissal from an existing class answer', () => {
  const first = save(read(version('1', {}, 'Repatha')), dismiss).file;
  expect(offers(update(first, version('2', {}, 'evolocumab')))).toHaveLength(0);
  const changed = update(first, version('2', {}, 'Leqvio'));
  expect(offers(changed)).toHaveLength(1);
  expect(offers(typed(changed, null, 'pcsk9i', 'yes'))).toHaveLength(0);
});

const renewedDrug = 'Lipitor 20 mg';
const refill = sample(renewedDrug, { id: 'rx2', authoredOn: '2026-12-03' });
const decidedOrder = (choice: Choice) => save(read(version('1', { authoredOn: earlier }, renewedDrug)), choice).file;
for (const choice of [dismiss, { kind: 'remove' } as const]) {
  it.each(['completed', 'stopped'])('keeps ' + choice.kind + ' when a %s order has a current replacement', (status) => {
    const first = decidedOrder(choice);
    for (const name of [renewedDrug, '']) {
      expect(offers(update(first, version('2', { status }, name), refill))).toEqual([]);
    }
  });
  it('keeps ' + choice.kind + ' across a completed supply before refill', () => {
    const supply = sample(renewedDrug, { status: 'completed', meta: { lastUpdated: later } }, 'MedicationDispense');
    expect(offers(update(update(decidedOrder(choice), supply), refill))).toEqual([]);
  });
  it('keeps ' + choice.kind + ' across an expired validity period', () => {
    const expired = sample(renewedDrug, { id: 'old', authoredOn: later, dispenseRequest: { validityPeriod: { end: later } } });
    expect(offers(update(decidedOrder(choice), expired, refill))).toEqual([]);
  });
}
it('reopens a changed dose on replacement and on return to the original strength', () => {
  const retired = version('2', { status: 'completed' }, renewedDrug);
  const changed = sample('Lipitor 40 mg', { id: 'other', authoredOn: later });
  const file = update(decidedOrder(dismiss), retired, changed);
  expect(offers(file)).toMatchObject([{ dose: 40 }]);
  expect(offers(update(file, refill)).map((o) => o.dose)).toContain(20);
});
it('defers a class stop until the replacement is dismissed', () => {
  const stop = sample('Lipitor', { status: 'stopped', dateEnded: later }, 'MedicationOrder', '1.0.2');
  const file = typed(read(stop, sample('Crestor')), 20);
  expect(offers(file)).toMatchObject([{ kind: 'taking', drugs: ['rosuvastatin'] }]);
  expect(save(file, taking('rosuvastatin')).file.medications[0].drugName).toBe('rosuvastatin');
  expect(offers(save(file, dismiss).file)).toMatchObject([{ kind: 'stop' }]);
});
it('withholds only stop questions on an incomplete read', () => {
  const stop = sample('Lipitor', { status: 'stopped', dateEnded: later }, 'MedicationOrder', '1.0.2');
  const result = importHealthRecordMedications(typed(read()), [stop, sample('Zetia'), null], ctx);
  expect(offers(result.file)).toHaveLength(2);
  expect(medicationOffers(result.file, { ...ctx, incomplete: result.incomplete })).toMatchObject([{ kind: 'taking' }]);
});
it('reports invalid Save and retains the draft for correction', () => {
  const invalid = { ...draft, choices: [taking('atorvastatin', 9)] };
  const saving = transition({ kind: 'reviewing', draft: invalid }, { kind: 'save', requestId });
  const result = saveMedicationReview(read(sample()), invalid, ctx);
  if (result.ok || result.reason !== 'invalid') throw new Error('Expected dose refusal');
  const refused = transition(saving, { kind: 'invalid', requestId, detail: result.problem });
  expect(refused).toEqual({ kind: 'reviewing', draft: invalid, problem: 'invalid', detail: { code: 'dose', index: 0 } });
  expect(transition(refused, { kind: 'edit', index: 0, choice: dismiss })).toEqual({ kind: 'reviewing', draft });
});
it('reopens a dismissed medicine that was stopped on a date and later started again under a new order', () => {
  const order = (patch: Record<string, unknown>) => sample(renewedDrug, { meta: { versionId: String(patch.v) }, ...patch }, 'MedicationOrder', '1.0.2');
  const first = save(read(order({ v: 1, dateWritten: earlier })), dismiss).file;
  const stopped = order({ v: 2, status: 'stopped', dateWritten: earlier, dateEnded: later });
  const restart = sample(renewedDrug, { id: 'rx2', dateWritten: '2026-12-05T00:00:00Z' }, 'MedicationOrder', '1.0.2');
  expect(offers(update(first, stopped, restart))).toHaveLength(1);
});
it('reopens when a version with another dose expired between the decision and a return to the first dose', () => {
  const other = version('2', { authoredOn: later, dispenseRequest: { validityPeriod: { end: later } } }, 'Lipitor 40 mg');
  const back = version('3', { authoredOn: '2026-12-04T00:00:00Z' }, renewedDrug);
  expect(offers(update(decidedOrder(dismiss), other, back))).toHaveLength(1);
});
