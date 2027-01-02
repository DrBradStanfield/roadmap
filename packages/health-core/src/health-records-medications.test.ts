import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { importHealthRecordMedications as apply, medicationList } from './health-records-medications';
import { medicationDigest } from './medication-digest';
import { medicationOffers } from './medication-offers';
import { ctx, now, read, sample, empty, version } from './medication-provider.fixtures';
import { computePlan } from './plan';
import { baseRecord } from './record-plan.fixtures';
import { stableStringify } from './roadmap-file';

const lines = (...batch: unknown[]) => medicationList(read(...batch), now);
const quantity = { value: 20, unit: 'mg', system: 'fiction', code: 'mg' };
const start = '2026-01-01T00:00:00+12:00';
for (const legacy of [false, true]) {
  for (const type of [legacy ? 'MedicationOrder' : 'MedicationRequest', 'MedicationStatement', 'MedicationDispense']) {
    it('retains labelled dates, dose and repeat for ' + type + (legacy ? ' DSTU2' : ' R4'), () => {
      const statement = type === 'MedicationStatement';
      const path = statement ? 'dosage' : 'dosageInstruction';
      const dose = legacy ? { [statement ? 'quantityQuantity' : 'doseQuantity']: quantity } : { doseAndRate: [{ doseQuantity: quantity }] };
      const repeat = { frequency: 1, period: 1, [legacy ? 'periodUnits' : 'periodUnit']: 'd' };
      const date = statement ? { effectivePeriod: { start }, dateAsserted: start } : type === 'MedicationDispense'
        ? { whenHandedOver: start, whenPrepared: start }
        : { [legacy ? 'dateWritten' : 'authoredOn']: start, dispenseRequest: { validityPeriod: { start } } };
      const input = sample('Fiction', { ...date, quantity: { value: 90 }, [path]: [
        { ...dose, timing: { repeat }, text: 'First', route: { text: 'Oral' }, asNeededBoolean: false }, { text: 'Second' },
      ] }, type, legacy ? '1.0.2' : '4.0.1');
      const line = lines(input).current[0][0];
      expect(line.directions).toContain('20 mg, once daily');
      expect(line.directions).toContain('Second');
      expect(line.date).toContain('1 Jan 2026');
      expect(line.row.dates[0].value).toBe(start);
      expect(line.kind).toBe(statement ? 'Reported' : type === 'MedicationDispense' ? 'Supplied' : 'Prescription');
      expect(line.row.dates).toHaveLength(2);
      expect(line.row.directions).toContainEqual({ path: path + '[1].text', value: 'Second' });
      expect(JSON.stringify(line.row)).not.toMatch(/fictional subject|":90/);
    });
  }
}
it('bounds outside text, ignores unrelated data and counts malformed resources without exposing them', () => {
  const good = sample('fiction\u0000\ntext', { medicationCodeableConcept: { text: 'A\nB', coding: [{ display: 'C', code: 'x' }] } });
  const bad = [null, {}, { ...good, json: '{' }, { ...good, json: 'null' }, { ...good, sourceId: '' },
    { ...good, resourceType: 'MedicationStatement' }, { ...good, fhirVersion: '1.0.2' }, sample('X', {}, 'Observation'),
    sample('X', {}, 'MedicationOrder'), sample('X', { id: 'bad#id' }), sample('X', { dosageInstruction: 1 }),
    sample('X'.repeat(4097)), { ...good, fhirVersion: '5.0.1' }];
  const result = apply(empty(), [...bad, good], ctx);
  expect(result.counts).toEqual({ medicines: 1, added: 1, alreadyInRecord: 0, withdrawn: 0, notRead: bad.length });
  expect(result.incomplete).toBe(true);
  expect(result.file.medicationRecords[0]).toMatchObject({ displayName: 'A B', codes: [{ system: null, code: 'x', display: 'C' }] });
  expect(medicationOffers(read(sample()), { ...ctx, incomplete: result.incomplete })).toHaveLength(1);
});
it('keeps sparse rows and prefers concept text, then coding, resolving only a unique local reference', () => {
  const item = { id: 'local', resourceType: 'Medication', code: { text: 'Inline' },
    ingredient: [{ strength: { numerator: quantity, denominator: { value: 1, unit: 'tablet' } } }] };
  const props = { medicationReference: { reference: '#local', display: 'Fallback' }, contained: [item] };
  const row = (patch: object) => read(sample('', { ...props, ...patch })).medicationRecords[0];
  expect(row({}).displayName).toBe('Inline');
  expect(row({}).directions).toContainEqual({ path: 'contained[0].ingredient[0].strength.numerator.value', value: 20 });
  expect(row({ medicationCodeableConcept: { coding: [{ display: 'Coding' }] } }).displayName).toBe('Coding');
  expect(row({ contained: [item, item] }).displayName).toBe('Fallback');
  expect(row({ medicationReference: { reference: 'Medication/local' } }).displayName).toBeNull();
  expect(lines(sample('')).current[0][0]).toMatchObject({ displayName: 'Not supplied', date: 'Not supplied', directions: 'Not supplied' });
  expect(lines()).toEqual({ current: [], past: [] });
});
it('uses canonical SHA-256 on Unicode, padding boundaries and ordered instruction content', () => {
  for (const n of [0, 50, 51, 52, 55, 56, 60, 4096]) {
    const tuple = [{ z: '🧪é'.repeat(n), a: 'A'.repeat(n) }];
    expect(medicationDigest(tuple)).toBe(createHash('sha256').update(stableStringify(tuple)).digest('hex'));
  }
  const a = sample('x', { dosageInstruction: [{ text: 'a' }, { text: 'b' }] });
  const b = sample('x', { dosageInstruction: [{ text: 'b' }, { text: 'a' }] });
  expect(lines(a, b).past.flat()).toHaveLength(2);
  const changed = apply({ ...empty(), meta: { ...empty().meta, eraseEpoch: 1 } }, [a], ctx).file;
  expect(changed.medicationRecords[0].id).not.toBe(read(a).medicationRecords[0].id);
});
it('counts each history once across four renewals and excludes withdrawals and replays', () => {
  const orders = ['A', 'B', 'C'].flatMap((id) => ['1', '2', '3', '4', '5'].map((v) => version(v, { id }, id)));
  const { file, counts } = apply(empty(), orders, ctx);
  expect(counts).toMatchObject({ medicines: 3, added: 15 });
  const withdrawal = version('6', { id: 'A', status: 'entered-in-error' });
  expect(apply(file, [...orders, withdrawal], ctx).counts).toMatchObject({ medicines: 0, withdrawn: 1 });
  expect(apply(file, [withdrawal, sample('D')], ctx).counts).toMatchObject({ medicines: 1, withdrawn: 1 });
  expect(apply(file, [version('6', { id: 'B' }, 'B')], ctx).counts.medicines).toBe(1);
});
it('counts a medicine once when the provider renewed it as separate orders (US-78 AC17)', () => {
  const renewals = ['Atorvastatin', 'Ezetimibe', 'Metformin'].flatMap((name) => ['1', '2', '3', '4'].map((n) => sample(name, { id: name + n })));
  const { file, counts } = apply(empty(), renewals, ctx);
  expect(counts).toMatchObject({ medicines: 3, added: 12 });
  expect(apply(file, [...renewals, sample('Atorvastatin', { id: 'Atorvastatin5' })], ctx).counts).toMatchObject({ medicines: 1, added: 1 });
});
it('links the proven predecessor in either batch order and preserves sticky withdrawal evidence', () => {
  const first = version('2'), second = version('10'), withdrawal = version('11', { status: 'entered-in-error' }, '');
  const batch = [withdrawal, first, second];
  const { file, counts } = apply(empty(), batch, ctx);
  const [w, a, b] = file.medicationRecords;
  expect(counts).toEqual({ medicines: 1, added: 2, withdrawn: 1, alreadyInRecord: 0, notRead: 0 });
  expect([w.correctsId, b.correctsId, a.correctsId]).toEqual([b.id, a.id, null]);
  expect(file.medicationRecords.every((r) => r.status === 'entered-in-error')).toBe(true);
  expect(apply(file, batch, ctx).file).toBe(file);
  expect(apply(file, batch, ctx).counts.alreadyInRecord).toBe(3);
  const stale = apply(read(withdrawal), [second], ctx).file;
  expect(stale.medicationRecords[0].correctsId).toBeNull();
  expect(medicationList(stale, now).past[0][0]).toMatchObject({ displayName: 'Lipitor', withdrawn: true });
  expect(medicationOffers(stale, ctx)).toEqual([]);
  expect(medicationOffers(apply(stale, [version('12')], ctx).file, ctx)).toHaveLength(1);
});
it('withholds ties, a lone timestamp and opaque ids even after sync, until a proven successor', () => {
  const stamp = (lastUpdated: string, name = 'Lipitor') => sample(name, { meta: { lastUpdated } });
  const a = stamp(start), b = stamp('2025-12-31T12:00:00Z', 'Other');
  const numbered = version('2', { meta: { versionId: '2', lastUpdated: start } });
  for (const pair of [[a, b], [a, version('1')], [numbered, version('1')], [version('x'), version('y')]]) {
    const file = { ...empty(), medicationRecords: pair.flatMap((s) => read(s).medicationRecords) };
    expect(medicationList(file, now).past.flat().map((l) => l.note)).toEqual(['Order unclear', 'Order unclear']);
    expect(medicationOffers(file, ctx)).toEqual([]);
  }
  expect(lines(a, b, stamp('2026-01-02T00:00:00Z')).current.flat()).toHaveLength(1);
});
it('collapses external duplicates without deleting roots and ORs errors even before replay', () => {
  const file = read(sample());
  file.medicationRecords.push({ ...file.medicationRecords[0], id: 'other', status: 'entered-in-error' });
  expect(medicationList(file, now).past.flat()).toHaveLength(1);
  expect(apply(file, [sample()], ctx).file.medicationRecords.map((r) => r.status)).toEqual(['entered-in-error', 'entered-in-error']);
});
it('groups by exact code set before name and preserves different sources and resource types in stable order', () => {
  const coding = [{ system: 'f', code: 'a' }, { system: 'g', code: 'b' }];
  const batch = [sample('X', { medicationCodeableConcept: { text: 'X', coding } }),
    sample('Y', { medicationCodeableConcept: { text: 'Y', coding: [...coding].reverse() } }, 'MedicationRequest', '4.0.1', 'other'),
    sample('X', {}, 'MedicationStatement'), sample('X', {}, 'MedicationDispense')];
  expect(lines(...batch).current.map((g) => g.length)).toEqual([2, 2]);
  expect(lines(...batch)).toEqual(lines(...batch.reverse()));
});
it('leaves all plan inputs, answers and history unchanged on import alone', () => {
  const file = baseRecord();
  const before = computePlan(file, new Date(now)).inputs;
  const after = apply(file, [sample(), sample('Metformin', {}, 'MedicationStatement')], ctx).file;
  expect(after.schemaVersion).toBe(5);
  expect(after.medications).toBe(file.medications);
  expect(after.medicationHistory).toBe(file.medicationHistory);
  expect(computePlan(after, new Date(now)).inputs).toEqual(before);
});

it('shows negations, expiry, unknown status and withdrawals under Past', () => {
  const negated = sample('X', { wasNotTaken: true }, 'MedicationStatement', '1.0.2');
  for (const input of [negated, sample('X', { doNotPerform: true }), sample('X', { status: 'unknown' }),
    sample('X', { status: 'entered-in-error' }), sample('X', { status: undefined }),
    sample('X', { dispenseRequest: { validityPeriod: { end: '2026-01-01' } } })]) {
    expect(lines(input).past.flat()).toHaveLength(1);
  }
});
it('preserves legacy ingredient ratios, conditional ranges and timing bounds without inferring a dose', () => {
  const item = { id: 'local', resourceType: 'Medication', code: { text: 'Lipitor 20 mg' },
    product: { ingredient: [{ amount: { numerator: quantity, denominator: { value: 1, unit: 'tablet' } } }] } };
  const row = sample('', { medicationReference: { reference: '#local' }, contained: [item],
    dosageInstruction: [{ doseRange: { low: quantity, high: quantity }, asNeededCodeableConcept: { text: 'Conditional' },
      timing: { repeat: { boundsPeriod: { start } } } }] }, 'MedicationOrder', '1.0.2');
  const file = read(row);
  const paths = file.medicationRecords[0].directions.map((d) => d.path);
  expect(paths).toContain('contained[0].product.ingredient[0].amount.denominator.unit');
  expect(paths).toContain('dosageInstruction[0].doseRange.high.value');
  expect(paths).toContain('dosageInstruction[0].timing.repeat.boundsPeriod.start');
  expect(medicationOffers(file, ctx)[0].dose).toBeNull();
});

const tablet = 'Atorvastatin 20 mg tablet';
it.each([
  [{ patientInstruction: 'Take 2 tablets\nonce daily' }, 'Take 2 tablets once daily'],
  [{ additionalInstruction: [{ coding: [{ display: 'With food' }] }] }, 'With food'],
  [{ additionalInstructions: { text: 'With food' } }, 'With food'],
  [{ maxDosePerPeriod: { numerator: quantity, denominator: { value: 1, unit: 'day' } } }, 'Maximum 20 mg, per 1 day'],
  [{ method: { text: 'Chew' } }, 'Chew'],
  [{ site: { text: 'Arm' } }, 'Arm'],
] as const)('shows provider instruction %# and withholds the dose', (instruction, label) => {
  const patch = { dosageInstruction: [instruction] };
  const file = read('additionalInstructions' in instruction
    ? sample(tablet, patch, 'MedicationOrder', '1.0.2') : sample(tablet, patch));
  expect(medicationList(file, now).current[0][0].directions).toContain(label);
  expect(medicationOffers(file, ctx)[0].dose).toBeNull();
});
it('accepts affirmative daily free text but refuses coded instructions', () => {
  const dose = (instruction: object) => medicationOffers(read(sample(tablet, { dosageInstruction: [instruction] })), ctx)[0].dose;
  expect(dose({ patientInstruction: 'Take one tablet once daily' })).toBe(20);
  expect(dose({ additionalInstruction: [{ text: 'One daily' }] })).toBe(20);
  expect(dose({ additionalInstruction: [{ coding: [{ display: 'One daily' }] }] })).toBeNull();
});
it('does not treat empty or sanitised away instructions as absent', () => {
  for (const instruction of [{ patientInstruction: '\n' }, { method: {} }, { additionalInstruction: [{}] }]) {
    const file = read(sample(tablet, { dosageInstruction: [instruction] }));
    expect(medicationOffers(file, ctx)[0].dose).toBeNull();
  }
});
it('caps repeated details before validation and counts skipped entries', () => {
  const many = (item: object) => [...Array(64).fill(item), null, null];
  const result = apply(empty(), [sample(tablet, {
    medicationCodeableConcept: { text: tablet, coding: many({ code: 'x' }) }, contained: many({}),
    dosageInstruction: [{ doseAndRate: many({}) }, ...many({}).slice(1)],
  })], ctx);
  expect(result.counts).toMatchObject({ added: 1, skippedDetail: 8 });
  expect(result.file.medicationRecords[0].codes).toHaveLength(64);
  expect(medicationOffers(result.file, ctx)[0].dose).toBeNull();
});

it.each([
  ['active', 'Active'], ['completed', 'Completed'], ['stopped', 'Stopped'], ['cancelled', 'Cancelled'],
  ['on-hold', 'On hold'], ['draft', 'Draft'], ['entered-in-error', 'Withdrawn'], ['not-taken', 'Not taken'],
  ['intended', 'Planned'], ['unknown', 'Status not given'], [undefined, 'Status not given'], ['some-new-code', 'Some new code'],
])('displays status %s without changing the record', (status, expected) => {
  const { current, past } = lines(sample('X', { status }));
  const [line] = [...current, ...past].flat();
  expect(line.providerStatus).toBe(expected);
  expect(line.row.providerStatus).toBe(status ?? null);
});

it('labels dates at their supplied precision, including withdrawal timestamps', () => {
  const day = '2026-12-02';
  const dates = (patch: object, kind = 'MedicationRequest') => {
    const { current, past } = lines(sample('X', { ...patch }, kind, kind === 'MedicationOrder' ? '1.0.2' : '4.0.1'));
    return [...current, ...past].flat()[0].date.split(', ').sort();
  };
  expect(dates({ authoredOn: day, dispenseRequest: { validityPeriod: { start: '2026', end: '2026-12' } } }))
    .toEqual(['Prescribed 2 Dec 2026', 'Valid from 2026', 'Valid until Dec 2026']);
  expect(dates({ dateWritten: day, dateEnded: day }, 'MedicationOrder')).toEqual(['Ended 2 Dec 2026', 'Prescribed 2 Dec 2026']);
  expect(dates({ whenHandedOver: day, whenPrepared: day }, 'MedicationDispense')).toEqual(['Prepared 2 Dec 2026', 'Supplied 2 Dec 2026']);
  expect(dates({ effectivePeriod: { start: day, end: day }, dateAsserted: day }, 'MedicationStatement'))
    .toEqual(['From 2 Dec 2026', 'Recorded 2 Dec 2026', 'Until 2 Dec 2026']);
  expect(dates({ effectiveDateTime: day }, 'MedicationStatement')).toEqual(['From 2 Dec 2026']);
  expect(dates({ status: 'entered-in-error', meta: { lastUpdated: start } })).toEqual(['Withdrawn 1 Jan 2026']);
});

it('US-78 AC7 includes the whole start and end periods', () => {
  for (const validityPeriod of [{ start: '2019' }, { start: '2026-01' }, { end: '2027' }, { end: '2026-12' }]) {
    expect(lines(sample('Lipitor', { dispenseRequest: { validityPeriod } })).current.flat()).toHaveLength(1);
  }
  for (const validityPeriod of [{ start: '2027' }, { end: '2025' }, { end: '2026-13' }]) {
    expect(lines(sample('Lipitor', { dispenseRequest: { validityPeriod } })).past.flat()).toHaveLength(1);
  }
});
